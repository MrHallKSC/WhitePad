using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;
using WhitePad.Server.Services;

namespace WhitePad.Server.Auth;

// Sign-in for the iPad app. The app can't use the web pages' sign-in cookie,
// so it signs in through the same pages in Apple's sign-in sheet
// (ASWebAuthenticationSession) and swaps the result for an app token:
//
//   1. The app opens /auth/app/start?redirect_uri=whitepad://signin
//      &code_challenge=...&code_challenge_method=S256&state=...
//   2. That sends the student through the usual sign-in (/auth/signin), then
//      back to whitepad://signin?code=...&state=... (the sheet hands this to
//      the app that opened it, not to the system).
//   3. The app posts the code and its code_verifier (PKCE) to /auth/app/token
//      and gets a token, which it keeps in the keychain and sends as
//      "Authorization: Bearer ..." when it connects to the hub.
//
// The token is encrypted with the server's data-protection keys (the same ones
// as the sign-in cookie) and holds who signed in; it lasts Auth:AppTokenDays
// (30 days by default). Its session can be revoked without changing keys.
// The app is always a student client, even when the account belongs to staff.
public static class AppSignIn
{
    public const string Scheme = "WhitePadApp";
    // The only place a sign-in code is ever sent.
    public const string RedirectUri = "whitepad://signin";
    public const int DefaultTokenDays = 30;
    // How long the app has to swap a code for a token.
    internal static readonly TimeSpan CodeLifetime = TimeSpan.FromMinutes(2);

    public static void AddServices(IServiceCollection services, AuthenticationBuilder authentication)
    {
        services.AddSingleton<AppTokenService>();
        services.AddSingleton<AppSignInCodes>();
        services.AddSingleton<AppSignInGuard>();
        authentication.AddScheme<AuthenticationSchemeOptions, AppTokenHandler>(Scheme, _ => { });
    }

    // Bearer tokens go to the app scheme; everything else to the sign-in cookie.
    public static string? SelectScheme(HttpContext http, string cookieScheme) =>
        BearerToken(http.Request) != null ? Scheme : cookieScheme;

    internal static string? BearerToken(HttpRequest request)
    {
        var header = request.Headers.Authorization.ToString();
        const string prefix = "Bearer ";
        return header.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) && header.Length > prefix.Length
            ? header[prefix.Length..].Trim()
            : null;
    }

    public static void MapEndpoints(WebApplication app, AuthSettings settings)
    {
        app.MapGet("/auth/app/start", (HttpContext http, AppSignInCodes codes, AppSignInGuard guard) =>
        {
            // An existing app token must never be enough to mint another.
            if (BearerToken(http.Request) != null) return Results.Unauthorized();
            var query = http.Request.Query;
            var redirectUri = query["redirect_uri"].ToString();
            var challenge = query["code_challenge"].ToString();
            var method = query["code_challenge_method"].ToString();
            var state = query["state"].ToString();

            // Checked before anything else, so a bad request never signs anyone in or redirects.
            if (redirectUri != RedirectUri)
                return Results.BadRequest("redirect_uri must be " + RedirectUri);
            if (method != "S256" || !IsBase64Url(challenge, 43, 128))
                return Results.BadRequest("A code_challenge (S256) is required.");
            if (state.Length > 200 || (state.Length > 0 && !IsBase64Url(state, 1, 200)))
                return Results.BadRequest("state is not valid.");

            var user = SignedInUser.From(http.User, settings);
            if (user == null)
            {
                // Sign in as for the web pages, then come back here.
                var self = http.Request.Path + http.Request.QueryString;
                return Results.Redirect(QueryHelpers.AddQueryString("/auth/signin", "returnUrl", self));
            }

            if (!guard.AllowStart(user.Id) || !codes.TryAdd(user, challenge, out var code))
                return Results.StatusCode(StatusCodes.Status429TooManyRequests);

            var target = QueryHelpers.AddQueryString(RedirectUri, "code", code!);
            if (state.Length > 0)
                target = QueryHelpers.AddQueryString(target, "state", state);
            return Results.Redirect(target);
        });

        app.MapPost("/auth/app/token", async (HttpContext http, AppSignInCodes codes, AppTokenService tokens, AppSignInGuard guard) =>
        {
            var ip = http.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            if (!guard.AllowToken(ip))
                return Results.StatusCode(StatusCodes.Status429TooManyRequests);

            if (!http.Request.HasFormContentType)
                return Results.BadRequest(new AppTokenError("Send the code as a form."));
            var form = await http.Request.ReadFormAsync();
            var code = form["code"].ToString();
            var verifier = form["code_verifier"].ToString();

            // A code works once, and only with the verifier its challenge came from.
            var pending = codes.Take(code);
            if (pending == null || !Pkce.Matches(verifier, pending.Challenge))
                return Results.BadRequest(new AppTokenError("Sign-in didn't finish. Try signing in again."));

            var (token, expiresAt) = tokens.Issue(pending.User);
            return Results.Ok(new AppTokenResponse(token, expiresAt, pending.User.Name, pending.User.Username, false));
        });

        app.MapPost("/auth/app/signout", (HttpContext http, SignInSessions sessions) =>
        {
            if (http.User.Identity?.AuthenticationType != Scheme) return Results.Unauthorized();
            sessions.Revoke(http.User.FindFirst(SignInSessions.Claim)?.Value);
            return Results.NoContent();
        });
    }

    private static bool IsBase64Url(string value, int min, int max) =>
        value.Length >= min && value.Length <= max
        && value.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.' or '~');
}

public sealed record AppTokenResponse(string Token, DateTimeOffset ExpiresAt, string Name, string? Username, bool IsTeacher);

public sealed record AppTokenError(string Error);

// PKCE (RFC 7636): the code is only any use to whoever started the sign-in.
internal static class Pkce
{
    public static string Challenge(string verifier) =>
        WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    public static bool Matches(string verifier, string challenge)
    {
        if (verifier.Length is < 43 or > 128)
            return false;
        var expected = Encoding.ASCII.GetBytes(Challenge(verifier));
        return CryptographicOperations.FixedTimeEquals(expected, Encoding.ASCII.GetBytes(challenge));
    }
}

// Bounds /auth/app/start (per account) and /auth/app/token (per IP) to prevent
// sign-in code floods and session-file exhaustion. TokenLimitPerMinute is high
// enough for multiple classes signing in simultaneously behind one school NAT.
public sealed class AppSignInGuard
{
    internal const int StartLimitPerMinute = 20;
    internal const int TokenLimitPerMinute = 300;
    private const int MaxTrackedKeys = 4096;
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);

    private sealed class TrackedCounter
    {
        public SlidingWindowCounter Counter { get; } = new();
        public long LastSeenTicks;
    }

    private readonly ConcurrentDictionary<string, TrackedCounter> _counters = new(StringComparer.Ordinal);
    private readonly TimeProvider _time;

    public AppSignInGuard(TimeProvider? time = null) => _time = time ?? TimeProvider.System;

    public bool AllowStart(string accountId) => Allow($"start:{accountId}", StartLimitPerMinute);

    public bool AllowToken(string ip) => Allow($"token:{ip}", TokenLimitPerMinute);

    private bool Allow(string key, int limit)
    {
        var now = _time.GetUtcNow().UtcDateTime;
        if (_counters.Count > MaxTrackedKeys && !_counters.ContainsKey(key))
        {
            // Evict only idle entries outside the active window so attackers with
            // many IPs cannot reset active counters for other accounts/IPs.
            var cutoffTicks = (now - Window).Ticks;
            foreach (var (existingKey, existing) in _counters)
            {
                if (Interlocked.Read(ref existing.LastSeenTicks) < cutoffTicks)
                    _counters.TryRemove(existingKey, out _);
            }
        }
        var entry = _counters.GetOrAdd(key, static _ => new TrackedCounter());
        Interlocked.Exchange(ref entry.LastSeenTicks, now.Ticks);
        return entry.Counter.TryAcquire(limit, Window, now);
    }
}

// Sign-in codes waiting to be swapped for a token: in memory, a couple of
// minutes each, used once. Bounded globally and per account, pruned periodically.
public sealed class AppSignInCodes
{
    public sealed record Pending(SignedInUser User, string Challenge, DateTimeOffset ExpiresAt);

    internal const int MaxPendingCodes = 1000;
    internal const int MaxPerAccount = 10;
    private static readonly TimeSpan PruneInterval = TimeSpan.FromSeconds(30);

    private readonly ConcurrentDictionary<string, Pending> _codes = new();
    private readonly TimeProvider _time;
    private readonly object _gate = new();
    private DateTimeOffset _nextPrune = DateTimeOffset.MinValue;

    public AppSignInCodes(TimeProvider? time = null) => _time = time ?? TimeProvider.System;

    public string Add(SignedInUser user, string challenge)
    {
        if (!TryAdd(user, challenge, out var code))
            throw new InvalidOperationException("Too many pending sign-in codes.");
        return code!;
    }

    public bool TryAdd(SignedInUser user, string challenge, out string? code)
    {
        var now = _time.GetUtcNow();
        lock (_gate)
        {
            if (now >= _nextPrune || _codes.Count >= MaxPendingCodes)
            {
                PruneExpiredLocked(now);
                _nextPrune = now + PruneInterval;
            }

            var accountCount = 0;
            foreach (var (_, pending) in _codes)
            {
                if (pending.User.Id == user.Id && pending.ExpiresAt > now)
                    accountCount++;
            }

            if (accountCount >= MaxPerAccount)
            {
                code = null;
                return false;
            }

            if (_codes.Count >= MaxPendingCodes)
            {
                PruneExpiredLocked(now);
                if (_codes.Count >= MaxPendingCodes)
                {
                    code = null;
                    return false;
                }
            }

            code = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
            _codes[code] = new Pending(user, challenge, now + AppSignIn.CodeLifetime);
            return true;
        }
    }

    private void PruneExpiredLocked(DateTimeOffset now)
    {
        foreach (var (key, value) in _codes)
        {
            if (value.ExpiresAt <= now)
                _codes.TryRemove(key, out _);
        }
    }

    public Pending? Take(string code)
    {
        if (string.IsNullOrEmpty(code) || !_codes.TryRemove(code, out var pending))
            return null;
        return pending.ExpiresAt > _time.GetUtcNow() ? pending : null;
    }
}

// Makes and reads app tokens.
public sealed class AppTokenService
{
    private readonly ITimeLimitedDataProtector _protector;
    private readonly TimeSpan _lifetime;

    private readonly SignInSessions _sessions;

    public AppTokenService(IDataProtectionProvider dataProtection, IConfiguration config, SignInSessions sessions)
    {
        _sessions = sessions;
        _protector = dataProtection.CreateProtector("WhitePad.AppToken.v2").ToTimeLimitedDataProtector();
        var days = config.GetValue("Auth:AppTokenDays", AppSignIn.DefaultTokenDays);
        _lifetime = TimeSpan.FromDays(Math.Clamp(days, 1, 365));
    }

    public (string Token, DateTimeOffset ExpiresAt) Issue(SignedInUser user)
    {
        var expiresAt = DateTimeOffset.UtcNow + _lifetime;
        var session = _sessions.Create("iPad", user, expiresAt);
        var payload = JsonSerializer.Serialize(new TokenPayload(user.Id, user.Name, user.Username, session));
        return (_protector.Protect(payload, expiresAt), expiresAt);
    }

    // Null for a token that is expired, damaged or from another server.
    internal TokenPayload? Read(string token, out DateTimeOffset expires)
    {
        expires = default;
        try
        {
            var payload = JsonSerializer.Deserialize<TokenPayload>(_protector.Unprotect(token, out expires));
            return payload != null && _sessions.Active(payload.Session) ? payload : null;
        }
        catch (Exception e) when (e is CryptographicException or FormatException or JsonException)
        {
            return null;
        }
    }

    internal sealed record TokenPayload(string Id, string Name, string? Username, string Session);
}

// A rejected token gives /api/me a signed-out result. The hub returns
// 401 so the app can ask for a fresh sign-in instead of replaying anonymously.
public sealed class AppTokenHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    AppTokenService tokens)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = AppSignIn.BearerToken(Request);
        if (token == null)
            return Task.FromResult(AuthenticateResult.NoResult());

        var user = tokens.Read(token, out var expires);
        if (user == null)
            return Task.FromResult(AuthenticateResult.Fail("The app token is expired or not valid."));

        var claims = new List<Claim> { new("oid", user.Id), new("name", user.Name) };
        if (user.Username != null)
            claims.Add(new Claim("preferred_username", user.Username));
        claims.Add(new Claim(SignInSessions.Claim, user.Session));

        var identity = new ClaimsIdentity(claims, AppSignIn.Scheme, "name", "roles");
        var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity),
            new AuthenticationProperties { ExpiresUtc = expires }, AppSignIn.Scheme);
        return Task.FromResult(AuthenticateResult.Success(ticket));
    }

    // The app reads 401 as "sign in again", rather than being sent to a sign-in page.
    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status401Unauthorized;
        return Task.CompletedTask;
    }
}
