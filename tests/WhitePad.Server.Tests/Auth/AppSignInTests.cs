using Microsoft.Extensions.DependencyInjection;
using WhitePad.Server.Services;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.WebUtilities;
using WhitePad.Server.Auth;

namespace WhitePad.Server.Tests.Auth;

// The iPad app's sign-in (/auth/app/start, /auth/app/token) and its token,
// run in a test server with the Dev sign-in page standing in for Microsoft.
public class AppSignInTests
{
    // RFC 7636 appendix B.
    private const string Verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    private const string Challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    private static readonly string StartUrl = QueryHelpers.AddQueryString("/auth/app/start", new Dictionary<string, string?>
    {
        ["redirect_uri"] = AppSignIn.RedirectUri,
        ["code_challenge"] = Challenge,
        ["code_challenge_method"] = "S256",
        ["state"] = "abc123",
    });

    private static WebApplicationFactory<Program> Server(string mode = "Dev", params (string Key, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("Room:StateFile", "");
            builder.UseSetting("Auth:Mode", mode);
            foreach (var (key, value) in settings)
                builder.UseSetting(key, value);
        });

    private static HttpClient Client(WebApplicationFactory<Program> server) =>
        server.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = true });

    [Fact]
    public void Pkce_MatchesTheRfcExample()
    {
        Assert.Equal(Challenge, Pkce.Challenge(Verifier));
        Assert.True(Pkce.Matches(Verifier, Challenge));
        Assert.False(Pkce.Matches(Verifier.Replace('d', 'e'), Challenge));
        Assert.False(Pkce.Matches("short", Pkce.Challenge("short")));
    }

    [Fact]
    public async Task SignInOff_TheAppEndpointsDontExist()
    {
        using var server = Server("None");
        var client = Client(server);

        // Only the web app's page fallback answers: no sign-in, no redirect, no token.
        var start = await client.GetAsync(StartUrl);
        Assert.NotEqual(HttpStatusCode.Redirect, start.StatusCode);
        Assert.Null(start.Headers.Location);
        var token = await client.PostAsync("/auth/app/token", Form(("code", "x"), ("code_verifier", Verifier)));
        Assert.NotEqual(HttpStatusCode.OK, token.StatusCode);
    }

    [Theory]
    [InlineData("https://evil.example/", Challenge, "S256")]
    [InlineData("whitepad://join", Challenge, "S256")]
    [InlineData(AppSignIn.RedirectUri, "", "S256")]
    [InlineData(AppSignIn.RedirectUri, Challenge, "plain")]
    [InlineData(AppSignIn.RedirectUri, "too-short", "S256")]
    public async Task Start_RefusesAnythingButTheAppAndPkce(string redirectUri, string challenge, string method)
    {
        using var server = Server();
        var client = Client(server);
        await SignInWithDevPage(client, "Ada Pupil");

        var url = QueryHelpers.AddQueryString("/auth/app/start", new Dictionary<string, string?>
        {
            ["redirect_uri"] = redirectUri,
            ["code_challenge"] = challenge,
            ["code_challenge_method"] = method,
        });
        var response = await client.GetAsync(url);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task SignIn_GoesThroughTheSignInPage_ThenBackToTheApp()
    {
        using var server = Server();
        var client = Client(server);

        // Not signed in: off to the usual sign-in, which comes back to start.
        var start = await client.GetAsync(StartUrl);
        Assert.Equal(HttpStatusCode.Redirect, start.StatusCode);
        var signIn = start.Headers.Location!.OriginalString;
        Assert.StartsWith("/auth/signin?returnUrl=", signIn);

        var devPage = await client.GetAsync(signIn);
        Assert.StartsWith("/auth/dev?returnUrl=", devPage.Headers.Location!.OriginalString);
        var returnUrl = QueryHelpers.ParseQuery(devPage.Headers.Location.OriginalString.Split('?', 2)[1])["returnUrl"].ToString();
        Assert.Equal(StartUrl, returnUrl);

        var posted = await client.PostAsync("/auth/dev", Form(("name", "Ada Pupil"), ("returnUrl", returnUrl)));
        Assert.Equal(StartUrl, posted.Headers.Location!.OriginalString);

        var code = await GetCode(client);
        var token = await ExchangeAsync(client, code, Verifier);

        Assert.Equal("Ada Pupil", token.Name);
        Assert.False(token.IsTeacher);
        Assert.True(token.ExpiresAt > DateTimeOffset.UtcNow.AddDays(29));
    }

    [Fact]
    public async Task Token_OnlyWithTheRightVerifier_AndOnlyOnce()
    {
        using var server = Server();
        var client = Client(server);
        await SignInWithDevPage(client, "Ada Pupil");

        var wrong = await client.PostAsync("/auth/app/token", Form(("code", await GetCode(client)), ("code_verifier", Verifier.Replace('d', 'e'))));
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);

        var code = await GetCode(client);
        await ExchangeAsync(client, code, Verifier);
        var again = await client.PostAsync("/auth/app/token", Form(("code", code), ("code_verifier", Verifier)));
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
    }

    [Fact]
    public async Task Token_SignsInRequestsWithoutACookie_AndABadOneIsJustSignedOut()
    {
        using var server = Server();
        var signInClient = Client(server);
        await SignInWithDevPage(signInClient, "Ada Pupil");
        var token = await ExchangeAsync(signInClient, await GetCode(signInClient), Verifier);

        var app = server.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        app.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token.Token);
        var me = await app.GetFromJsonAsync<AccountResponse>("/api/me");
        Assert.True(me!.SignedIn);
        Assert.Equal("Ada Pupil", me.Name);
        Assert.Equal("ada.pupil@example.test", me.Username);

        app.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token.Token[..^4] + "AAAA");
        var bad = await app.GetAsync("/api/me");
        Assert.Equal(HttpStatusCode.OK, bad.StatusCode);
        Assert.False((await bad.Content.ReadFromJsonAsync<AccountResponse>())!.SignedIn);
    }

    [Fact]
    public void Codes_ExpireAfterTwoMinutes()
    {
        var time = new ManualTime();
        var codes = new AppSignInCodes(time);
        var user = new SignedInUser("id", "Ada", null, false);

        var early = codes.Add(user, Challenge);
        var late = codes.Add(user, Challenge);
        time.Now += TimeSpan.FromSeconds(119);
        Assert.NotNull(codes.Take(early));
        time.Now += TimeSpan.FromSeconds(2);
        Assert.Null(codes.Take(late));
        Assert.Null(codes.Take("not-a-code"));
    }

    [Fact]
    public void Codes_CapPendingCodesPerAccount()
    {
        var time = new ManualTime();
        var codes = new AppSignInCodes(time);
        var user = new SignedInUser("id", "Ada", null, false);

        string? first = null;
        for (var i = 0; i < AppSignInCodes.MaxPerAccount; i++)
        {
            Assert.True(codes.TryAdd(user, Challenge, out var issued));
            first ??= issued;
        }
        Assert.False(codes.TryAdd(user, Challenge, out _));

        // Taking one code frees a slot immediately.
        Assert.NotNull(codes.Take(first!));
        Assert.True(codes.TryAdd(user, Challenge, out _));
    }

    [Fact]
    public async Task AppSignIn_RateLimitsStartAndTokenAndCapsAppSessionsPerAccount()
    {
        using var server = Server();
        var client = Client(server);
        await SignInWithDevPage(client, "Ada Pupil");

        // Exchange 21 codes across two users / guard resets to test session eviction directly.
        var tokens = server.Services.GetRequiredService<AppTokenService>();
        var user = new SignedInUser("pupil-cap-id", "Cap Pupil", "cap@example.test", false);
        var issuedTokens = new List<string>();
        for (var i = 0; i < SignInSessions.MaxAppSessionsPerAccount + 2; i++)
        {
            var (token, _) = tokens.Issue(user);
            issuedTokens.Add(token);
        }

        // Oldest 2 sessions were evicted; the newest MaxAppSessionsPerAccount remain valid.
        Assert.Null(tokens.Read(issuedTokens[0], out _));
        Assert.Null(tokens.Read(issuedTokens[1], out _));
        Assert.NotNull(tokens.Read(issuedTokens[2], out _));
        Assert.NotNull(tokens.Read(issuedTokens[^1], out _));

        // Guard enforces StartLimitPerMinute and TokenLimitPerMinute cleanly without clearing active keys.
        var guard = new AppSignInGuard(new ManualTime());
        for (var i = 0; i < AppSignInGuard.TokenLimitPerMinute; i++)
            Assert.True(guard.AllowToken("10.0.0.1"));
        Assert.False(guard.AllowToken("10.0.0.1"));
        Assert.True(guard.AllowToken("10.0.0.2"));

        // Rate limit on /auth/app/start (20/min per account or MaxPerAccount pending codes).
        HttpStatusCode lastStartStatus = HttpStatusCode.Redirect;
        for (var i = 0; i < 25; i++)
        {
            var resp = await client.GetAsync(StartUrl);
            lastStartStatus = resp.StatusCode;
            if (lastStartStatus == HttpStatusCode.TooManyRequests) break;
        }
        Assert.Equal(HttpStatusCode.TooManyRequests, lastStartStatus);
    }

    [Fact]
    public async Task SignInSessions_CleanExpiredContinuesPastCorruptFiles()
    {
        var data = Directory.CreateTempSubdirectory();
        try
        {
            using var server = Server("Dev", ("Room:StateFile", Path.Combine(data.FullName, "rooms.json")));
            var sessions = server.Services.GetRequiredService<SignInSessions>();
            var user = new SignedInUser("u1", "Ada", "ada@example.test", false);

            var expiredId = sessions.Create("Browser", user, DateTimeOffset.UtcNow.AddMinutes(-5));
            var activeId = sessions.Create("Browser", user, DateTimeOffset.UtcNow.AddHours(1));
            var sessionsDir = Path.Combine(data.FullName, "sessions");
            var corruptPath = Path.Combine(sessionsDir, $"{Guid.Empty:N}.json");
            await File.WriteAllTextAsync(corruptPath, "{not valid json");

            await sessions.CleanExpiredAsync();

            Assert.False(File.Exists(Path.Combine(sessionsDir, $"{expiredId}.json")));
            Assert.True(File.Exists(Path.Combine(sessionsDir, $"{activeId}.json")));
            Assert.Empty(Directory.GetFiles(sessionsDir, "*.tmp"));
        }
        finally
        {
            data.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task BrowserSignOutEndsEveryLiveDashboardAndRejectsTheOldCookie()
    {
        using var server = Server();
        using var browser = Client(server);
        var login = await browser.PostAsync("/auth/dev", Form(("name", "Staff"), ("teacher", "on")));
        var cookie = login.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        await using var first = await HubSocket.ConnectAsync(server, null, cookie);
        await using var second = await HubSocket.ConnectAsync(server, null, cookie);
        var room = await first.InvokeAsync("CreateRoomWithCode", "Maths", null);
        var id = room.GetProperty("roomId").GetString();
        var token = room.GetProperty("teacherToken").GetString();
        await first.InvokeAsync("JoinRoomAsTeacher", id, token);
        await second.InvokeAsync("JoinRoomAsTeacher", id, token);
        await first.AssertClosedAsync();

        await using var third = await HubSocket.ConnectAsync(server, null, cookie);
        await browser.PostAsync("/auth/signout", null);
        await second.AssertClosedAsync();
        await third.AssertClosedAsync();
        using var replay = Client(server);
        replay.DefaultRequestHeaders.Add("Cookie", cookie);
        Assert.False((await replay.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
    }

    // The hub sees the app's account: a signed-in pupil joins under their
    // account name whatever they type, and even a staff member has only pupil access.
    [Fact]
    public async Task Hub_UsesTheAppToken()
    {
        using var server = Server(settings: ("Auth:AllowAnonymousStudents", "false"));
        var teacherToken = await AppTokenFor(server, "Ms Teacher", teacher: true);
        var pupilToken = await AppTokenFor(server, "Ada Pupil", teacher: false);

        await using var teacher = await HubSocket.ConnectAsync(server, teacherToken);
        var denied = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            teacher.InvokeAsync("CreateRoomWithCode", "Maths", null));
        Assert.Contains("Only staff", denied.Message);
        var room = await server.Services.GetRequiredService<IRoomStateManager>().CreateRoomAsync();
        var roomId = room.RoomId;
        var joinToken = room.JoinToken;

        await using var anonymous = await HubSocket.ConnectAsync(server, token: null);
        var refused = await anonymous.InvokeAsync("JoinRoomAsStudent", roomId, joinToken, "Typed Name");
        Assert.False(refused.GetProperty("success").GetBoolean());
        Assert.True(refused.GetProperty("signInRequired").GetBoolean());

        await using var pupil = await HubSocket.ConnectAsync(server, pupilToken);
        var joined = await pupil.InvokeAsync("JoinRoomAsStudent", roomId, joinToken, "Typed Name");
        Assert.True(joined.GetProperty("success").GetBoolean());
        Assert.Equal("Ada Pupil", joined.GetProperty("displayName").GetString());
        var firstSessionToken = joined.GetProperty("studentSessionToken").GetString()!;

        // A second device signed in as the same pupil takes over the seat and retires the first.
        await using var secondDevice = await HubSocket.ConnectAsync(server, pupilToken);
        var takenOver = await secondDevice.InvokeAsync("JoinRoomAsStudent", roomId, joinToken, "Typed Name");
        Assert.True(takenOver.GetProperty("success").GetBoolean());
        Assert.Equal(joined.GetProperty("studentId").GetString(), takenOver.GetProperty("studentId").GetString());
        Assert.NotEqual(firstSessionToken, takenOver.GetProperty("studentSessionToken").GetString());
        await pupil.AssertClosedAsync();

        // When the replaced device reconnects and tries to resume its old token,
        // the server replies Replaced = true so it stops instead of fighting back.
        await using var reconnectedFirst = await HubSocket.ConnectAsync(server, pupilToken);
        var resumed = await reconnectedFirst.InvokeAsync("ResumeStudentSession", roomId, joinToken, firstSessionToken);
        Assert.False(resumed.GetProperty("success").GetBoolean());
        Assert.True(resumed.GetProperty("replaced").GetBoolean());
    }

    [Fact]
    public async Task AppSignOutRevokesJustOneSessionIncludingLiveAccess()
    {
        using var server = Server();
        var first = await AppTokenFor(server, "Staff", true);
        var other = await AppTokenFor(server, "Staff", true);
        using var app = Client(server);
        app.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", first);
        Assert.False((await app.GetFromJsonAsync<AccountResponse>("/api/me"))!.IsTeacher);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.GetAsync(StartUrl)).StatusCode);
        await using var socket = await HubSocket.ConnectAsync(server, first);
        Assert.Equal(HttpStatusCode.NoContent, (await app.PostAsync("/auth/app/signout", null)).StatusCode);
        await socket.AssertClosedAsync();
        Assert.False((await app.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.PostAsync("/hub/whiteboard/negotiate", null)).StatusCode);
        app.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", other);
        Assert.True((await app.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
    }

    [Fact]
    public async Task AppAccessSurvivesRestartUntilITRemovesItsRecord()
    {
        var data = Directory.CreateTempSubdirectory();
        try
        {
            WebApplicationFactory<Program> Start() => Server("Dev",
                ("Room:StateFile", Path.Combine(data.FullName, "rooms.json")),
                ("DataProtection:KeysPath", Path.Combine(data.FullName, "keys")));
            string token;
            using (var before = Start()) token = await AppTokenFor(before, "Pupil", false);
            using var after = Start();
            using var app = Client(after);
            app.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
            Assert.True((await app.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
            await using var live = await HubSocket.ConnectAsync(after, token);
            var record = Directory.GetFiles(Path.Combine(data.FullName, "sessions"), "*.json")
                .Single(path => File.ReadAllText(path).Contains("iPad"));
            Assert.DoesNotContain(token, File.ReadAllText(record));
            File.Delete(record);
            Assert.False((await app.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
            await live.AssertClosedAsync();
        }
        finally { data.Delete(true); }
    }

    private static async Task<string> AppTokenFor(WebApplicationFactory<Program> server, string name, bool teacher)
    {
        var client = Client(server);
        await SignInWithDevPage(client, name, teacher);
        return (await ExchangeAsync(client, await GetCode(client), Verifier)).Token;
    }

    private static async Task SignInWithDevPage(HttpClient client, string name, bool teacher = false)
    {
        var fields = new List<(string, string)> { ("name", name) };
        if (teacher)
            fields.Add(("teacher", "on"));
        var response = await client.PostAsync("/auth/dev", Form(fields.ToArray()));
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
    }

    private static async Task<string> GetCode(HttpClient client)
    {
        var response = await client.GetAsync(StartUrl);
        var location = response.Headers.Location!.OriginalString;
        Assert.StartsWith(AppSignIn.RedirectUri + "?", location);
        var query = QueryHelpers.ParseQuery(location.Split('?', 2)[1]);
        Assert.Equal("abc123", query["state"].ToString());
        return query["code"].ToString();
    }

    private static async Task<AppTokenResponse> ExchangeAsync(HttpClient client, string code, string verifier)
    {
        var response = await client.PostAsync("/auth/app/token", Form(("code", code), ("code_verifier", verifier)));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<AppTokenResponse>())!;
    }

    private static FormUrlEncodedContent Form(params (string Key, string Value)[] fields) =>
        new(fields.Select(f => new KeyValuePair<string, string>(f.Key, f.Value)));

    private sealed class ManualTime : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    // A bare SignalR JSON-protocol client over the test server's WebSocket,
    // sending the token the way the iPad app does (an Authorization header).
    private sealed class HubSocket : IAsyncDisposable
    {
        private const char Separator = '\u001e';
        private readonly WebSocket _socket;
        private readonly Queue<string> _records = new();
        private int _nextId = 1;

        private HubSocket(WebSocket socket) => _socket = socket;

        public static async Task<HubSocket> ConnectAsync(WebApplicationFactory<Program> server, string? token, string? cookie = null)
        {
            var http = server.CreateClient();
            var negotiate = new HttpRequestMessage(HttpMethod.Post, "/hub/whiteboard/negotiate?negotiateVersion=1");
            if (token != null)
                negotiate.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            if (cookie != null) negotiate.Headers.Add("Cookie", cookie);
            var negotiated = await http.SendAsync(negotiate);
            negotiated.EnsureSuccessStatusCode();
            using var json = JsonDocument.Parse(await negotiated.Content.ReadAsStringAsync());
            var connectionToken = json.RootElement.GetProperty("connectionToken").GetString()!;

            var client = server.Server.CreateWebSocketClient();
            if (token != null)
                client.ConfigureRequest = request => request.Headers.Authorization = "Bearer " + token;
            if (cookie != null) client.ConfigureRequest = request => request.Headers.Cookie = cookie;
            var socket = await client.ConnectAsync(
                new Uri("ws://localhost/hub/whiteboard?id=" + Uri.EscapeDataString(connectionToken)), CancellationToken.None);

            var hub = new HubSocket(socket);
            await hub.SendAsync("{\"protocol\":\"json\",\"version\":1}");
            Assert.Equal("{}", await hub.ReceiveAsync());
            return hub;
        }

        public async Task AssertClosedAsync()
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
            var buffer = new byte[16384];
            while (true)
            {
                var result = await _socket.ReceiveAsync(new ArraySegment<byte>(buffer), timeout.Token);
                if (result.MessageType == WebSocketMessageType.Close) return;
                if (Encoding.UTF8.GetString(buffer, 0, result.Count).Contains("\"type\":7")) return;
            }
        }

        public async Task<JsonElement> InvokeAsync(string target, params object?[] arguments)
        {
            var id = (_nextId++).ToString();
            await SendAsync(JsonSerializer.Serialize(new { type = 1, invocationId = id, target, arguments }));
            while (true)
            {
                using var message = JsonDocument.Parse(await ReceiveAsync());
                var root = message.RootElement;
                if (root.GetProperty("type").GetInt32() != 3 || root.GetProperty("invocationId").GetString() != id)
                    continue;
                if (root.TryGetProperty("error", out var error))
                    throw new InvalidOperationException(error.GetString());
                return root.TryGetProperty("result", out var value) ? value.Clone() : default;
            }
        }

        private Task SendAsync(string record) =>
            _socket.SendAsync(Encoding.UTF8.GetBytes(record + Separator), WebSocketMessageType.Text, true, CancellationToken.None);

        private async Task<string> ReceiveAsync()
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            while (_records.Count == 0)
            {
                var buffer = new byte[16 * 1024];
                using var text = new MemoryStream();
                WebSocketReceiveResult result;
                do
                {
                    result = await _socket.ReceiveAsync(buffer, timeout.Token);
                    text.Write(buffer, 0, result.Count);
                } while (!result.EndOfMessage);
                foreach (var record in Encoding.UTF8.GetString(text.ToArray()).Split(Separator, StringSplitOptions.RemoveEmptyEntries))
                    _records.Enqueue(record);
            }
            return _records.Dequeue();
        }

        public async ValueTask DisposeAsync()
        {
            if (_socket.State == WebSocketState.Open)
                await _socket.CloseAsync(WebSocketCloseStatus.NormalClosure, null, CancellationToken.None);
            _socket.Dispose();
        }
    }
}
