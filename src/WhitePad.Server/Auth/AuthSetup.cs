using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Identity.Web;

namespace WhitePad.Server.Auth;

// Sign-in setup. With Auth:Mode unset (None) this adds nothing but /api/me,
// which then always answers "not signed in".
public static class AuthSetup
{
    private const string CookieScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    private const string OidcScheme = OpenIdConnectDefaults.AuthenticationScheme;
    // Marks a sign-in attempt that must not show Microsoft's sign-in page.
    private const string SilentItem = "whitepad.silent";
    private const string Placeholder = "FILL-IN";
    // Picks the sign-in cookie or the iPad app's token for each request.
    private const string SelectorScheme = "WhitePad";

    public static AuthSettings AddWhitePadAuth(this WebApplicationBuilder builder)
    {
        var settings = AuthSettings.From(builder.Configuration);
        AddDataProtectionKeys(builder);

        AuthenticationBuilder? authentication = null;
        switch (settings.Mode)
        {
            case AuthMode.Entra:
                authentication = AddEntra(builder);
                break;
            case AuthMode.Dev:
                if (!builder.Environment.IsDevelopment())
                    throw new InvalidOperationException(
                        "Auth:Mode Dev lets anyone sign in as anyone, so it only runs in Development. Use Entra or None.");
                authentication = builder.Services.AddAuthentication(CookieScheme).AddCookie(options =>
                {
                    options.Cookie.Name = "WhitePad.Dev";
                    options.Cookie.SameSite = SameSiteMode.Lax;
                    options.LoginPath = "/auth/dev";
                    options.ExpireTimeSpan = TimeSpan.FromHours(12);
                });
                break;
        }

        if (authentication != null)
        {
            // The iPad app signs in with a token (AppSignIn.cs); web pages with the cookie.
            AppSignIn.AddServices(builder.Services, authentication);
            authentication.AddPolicyScheme(SelectorScheme, "Cookie or app token", options =>
                options.ForwardDefaultSelector = http => AppSignIn.SelectScheme(http, CookieScheme));
            builder.Services.Configure<AuthenticationOptions>(options => options.DefaultAuthenticateScheme = SelectorScheme);
            builder.Services.AddAuthorization();
            builder.Services.PostConfigure<CookieAuthenticationOptions>(CookieScheme, options =>
            {
                options.SlidingExpiration = false;
                var signingIn = options.Events.OnSigningIn;
                var signingOut = options.Events.OnSigningOut;
                var validate = options.Events.OnValidatePrincipal;
                options.Events.OnSigningIn = async context =>
                {
                    await signingIn(context);
                    var sessions = context.HttpContext.RequestServices.GetRequiredService<SignInSessions>();
                    var user = SignedInUser.From(context.Principal, settings)
                        ?? throw new InvalidOperationException("Missing account identity.");
                    sessions.Revoke(context.HttpContext.User.FindFirst(SignInSessions.Claim)?.Value);
                    var expires = context.Properties.ExpiresUtc ?? DateTimeOffset.UtcNow.Add(options.ExpireTimeSpan);
                    var id = sessions.Create("Browser", user, expires);
                    ((ClaimsIdentity)context.Principal!.Identity!).AddClaim(new Claim(SignInSessions.Claim, id));
                };
                options.Events.OnSigningOut = async context =>
                {
                    await signingOut(context);
                    var sessions = context.HttpContext.RequestServices.GetRequiredService<SignInSessions>();
                    var sessionId = context.HttpContext.User.FindFirst(SignInSessions.Claim)?.Value;
                    if (sessionId == null)
                    {
                        var cookie = await context.HttpContext.AuthenticateAsync(CookieScheme);
                        sessionId = cookie.Principal?.FindFirst(SignInSessions.Claim)?.Value;
                    }
                    sessions.Revoke(sessionId);
                };
                options.Events.OnValidatePrincipal = async context =>
                {
                    await validate(context);
                    var sessions = context.HttpContext.RequestServices.GetRequiredService<SignInSessions>();
                    if (!sessions.Active(context.Principal?.FindFirst(SignInSessions.Claim)?.Value))
                        context.RejectPrincipal();
                };
            });
        }
        return settings;
    }

    // Sign-in cookies are encrypted with data-protection keys. Without a fixed
    // folder (DataProtection:KeysPath) the keys may not survive a restart or an
    // IIS app pool recycle, which signs everyone out. On Windows the keys are
    // also encrypted with DPAPI (machine key).
    private static void AddDataProtectionKeys(WebApplicationBuilder builder)
    {
        var keysPath = builder.Configuration["DataProtection:KeysPath"];
        if (string.IsNullOrWhiteSpace(keysPath))
            return;

        var folder = new DirectoryInfo(Path.Combine(builder.Environment.ContentRootPath, keysPath));
        var dataProtection = builder.Services.AddDataProtection()
            .SetApplicationName("WhitePad")
            .PersistKeysToFileSystem(folder);
        if (OperatingSystem.IsWindows())
            dataProtection.ProtectKeysWithDpapi(protectToLocalMachine: true);
    }

    private static AuthenticationBuilder AddEntra(WebApplicationBuilder builder)
    {
        var azureAd = builder.Configuration.GetSection("AzureAd");
        foreach (var key in new[] { "TenantId", "ClientId" })
        {
            var value = azureAd[key];
            if (string.IsNullOrWhiteSpace(value) || value == Placeholder)
                throw new InvalidOperationException(
                    $"Auth:Mode is Entra but AzureAd:{key} isn't set. See docs/DEPLOY-IIS.md (Entra app registration).");
        }

        // OpenID Connect with an ID token only: no client secret, nothing to rotate.
        var authentication = builder.Services.AddAuthentication(OidcScheme);
        authentication.AddMicrosoftIdentityWebApp(azureAd);

        builder.Services.Configure<CookieAuthenticationOptions>(CookieScheme, options =>
        {
            options.Cookie.Name = "WhitePad.Auth";
            // Not sent with requests other sites start (including a WebSocket to
            // the hub), so another page can't act as a signed-in teacher.
            options.Cookie.SameSite = SameSiteMode.Lax;
            options.Cookie.HttpOnly = true;
            options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
            // A school day; signing in again is silent on school devices anyway.
            options.ExpireTimeSpan = TimeSpan.FromHours(12);
            options.SlidingExpiration = false;
        });

        builder.Services.Configure<OpenIdConnectOptions>(OidcScheme, options =>
        {
            // Sign-in failed or was cancelled. A silent attempt goes back to the
            // page with ?signin=none, so it can offer the typed-name form instead.
            options.Events.OnRemoteFailure = context =>
            {
                var properties = context.Properties;
                var silent = properties?.Items.TryGetValue(SilentItem, out var flag) == true && flag == "1";
                if (silent)
                {
                    context.Response.Redirect(QueryHelpers.AddQueryString(SafeReturnUrl(properties?.RedirectUri), "signin", "none"));
                }
                else
                {
                    context.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>()
                        .CreateLogger("WhitePad.Auth")
                        .LogWarning("Microsoft sign-in failed ({FailureType})", context.Failure?.GetType().Name);
                    context.Response.Redirect("/auth/failed");
                }
                context.HandleResponse();
                return Task.CompletedTask;
            };
        });
        return authentication;
    }

    public static void UseWhitePadAuth(this WebApplication app, AuthSettings settings)
    {
        if (!settings.Enabled)
            return;
        app.UseAuthentication();
        // Never silently downgrade a revoked app connection to an anonymous pupil.
        app.Use(async (http, next) =>
        {
            if (http.Request.Path.StartsWithSegments("/hub") && AppSignIn.BearerToken(http.Request) != null &&
                http.User.Identity?.AuthenticationType != AppSignIn.Scheme)
            {
                http.Response.StatusCode = StatusCodes.Status401Unauthorized;
                return;
            }
            await next();
        });
        app.UseAuthorization();
    }

    public static void MapWhitePadAuth(this WebApplication app, AuthSettings settings)
    {
        // Who is signed in (always "nobody" when sign-in is off).
        app.MapGet("/api/me", (HttpContext http) => AccountResponse.From(SignedInUser.From(http.User, settings)));

        if (!settings.Enabled)
            return;

        // /auth/signin?returnUrl=/join?...&silent=1
        // silent=1 tries without showing a sign-in page (already signed in to
        // Microsoft on a school device) and comes back with ?signin=none if that
        // isn't possible.
        app.MapGet("/auth/signin", (string? returnUrl, string? silent) =>
        {
            var target = SafeReturnUrl(returnUrl);
            var isSilent = silent is "1" or "true";

            if (settings.Mode == AuthMode.Dev)
            {
                return isSilent
                    ? Results.Redirect(QueryHelpers.AddQueryString(target, "signin", "none"))
                    : Results.Redirect(QueryHelpers.AddQueryString("/auth/dev", "returnUrl", target));
            }

            var properties = new OpenIdConnectChallengeProperties { RedirectUri = target };
            if (isSilent)
            {
                properties.Prompt = "none";
                properties.Items[SilentItem] = "1";
            }
            return Results.Challenge(properties, [OidcScheme]);
        });

        // A form post (not a link) so nothing signs people out by prefetching it.
        // Entra also signs out of Microsoft, so a shared computer is left signed out.
        app.MapPost("/auth/signout", async (HttpContext http, string? returnUrl, SignInSessions sessions) =>
        {
            var cookie = await http.AuthenticateAsync(CookieScheme);
            sessions.Revoke(cookie.Principal?.FindFirst(SignInSessions.Claim)?.Value);
            var target = SafeReturnUrl(returnUrl);
            if (settings.Mode == AuthMode.Entra)
                return Results.SignOut(new AuthenticationProperties { RedirectUri = target }, [CookieScheme, OidcScheme]);

            await http.SignOutAsync(CookieScheme);
            return Results.Redirect(target);
        });

        app.MapGet("/auth/failed", () => Results.Content(FailedPage, "text/html; charset=utf-8"));

        AppSignIn.MapEndpoints(app, settings);

        if (settings.Mode == AuthMode.Dev)
            MapDevSignIn(app, settings);
    }

    // Development only: sign in as any name, as a teacher or a student.
    private static void MapDevSignIn(WebApplication app, AuthSettings settings)
    {
        app.MapGet("/auth/dev", (string? returnUrl) =>
            Results.Content(DevPage(SafeReturnUrl(returnUrl)), "text/html; charset=utf-8"));

        app.MapPost("/auth/dev", async (HttpContext http) =>
        {
            var form = await http.Request.ReadFormAsync();
            var name = form["name"].ToString().Trim();
            if (name.Length == 0)
                name = "Test Student";
            if (name.Length > 60)
                name = name[..60];
            var username = form["username"].ToString().Trim();
            if (username.Length == 0)
                username = name.Replace(' ', '.').ToLowerInvariant() + "@example.test";

            var claims = new List<Claim>
            {
                new("oid", "dev-" + username.ToLowerInvariant()),
                new("name", name),
                new("preferred_username", username),
            };
            if (form["teacher"] == "on")
                claims.Add(new Claim("roles", settings.TeacherRole));

            var identity = new ClaimsIdentity(claims, CookieScheme, "name", "roles");
            await http.SignInAsync(CookieScheme, new ClaimsPrincipal(identity));
            return Results.Redirect(SafeReturnUrl(form["returnUrl"]));
        });
    }

    // Only paths on this site, so sign-in can't be used to bounce people elsewhere.
    internal static string SafeReturnUrl(string? url)
    {
        if (string.IsNullOrEmpty(url) || url[0] != '/')
            return "/";
        if (url.Length > 1 && (url[1] == '/' || url[1] == '\\'))
            return "/";
        if (url.Any(c => char.IsControl(c) || c == '\\'))
            return "/";
        return url;
    }

    private const string PageStyle =
        "body{font-family:system-ui,-apple-system,\"Segoe UI\",Roboto,Arial,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;color:#1f2933}" +
        "a,button{font:inherit}label{display:block;margin:.8rem 0}input[type=text]{width:100%;padding:.5rem;box-sizing:border-box}" +
        "button{padding:.6rem 1.2rem;margin-top:.6rem}";

    private const string FailedPage =
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">" +
        "<title>Sign-in didn't work - WhitePad</title><style>" + PageStyle + "</style></head><body>" +
        "<h1>Sign-in didn't work</h1><p>Microsoft sign-in was cancelled or failed.</p>" +
        "<p><a href=\"/auth/signin\">Try again</a> or go back to <a href=\"/\">WhitePad</a>.</p></body></html>";

    private static string DevPage(string returnUrl) =>
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">" +
        "<title>Development sign-in - WhitePad</title><style>" + PageStyle + "</style></head><body>" +
        "<h1>Development sign-in</h1><p>Stands in for Microsoft sign-in on a development machine.</p>" +
        "<form method=\"post\" action=\"/auth/dev\">" +
        $"<input type=\"hidden\" name=\"returnUrl\" value=\"{WebUtility.HtmlEncode(returnUrl)}\">" +
        "<label>Name <input type=\"text\" id=\"name\" name=\"name\" value=\"Test Teacher\"></label>" +
        "<label>Username <input type=\"text\" id=\"username\" name=\"username\" placeholder=\"made from the name\"></label>" +
        "<label><input type=\"checkbox\" id=\"teacher\" name=\"teacher\" checked> Teacher (has the Teacher role)</label>" +
        "<button type=\"submit\">Sign in</button></form></body></html>";
}
