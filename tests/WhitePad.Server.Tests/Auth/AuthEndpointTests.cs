using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using WhitePad.Server.Auth;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Auth;

// The sign-in endpoints, run in a test server.
public class AuthEndpointTests
{
    private static WebApplicationFactory<Program> Server(string environment, params (string Key, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(environment);
            // No saved rooms file from tests.
            builder.UseSetting("Room:StateFile", "");
            foreach (var (key, value) in settings)
                builder.UseSetting(key, value);
        });

    private static HttpClient Client(WebApplicationFactory<Program> server) =>
        server.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false, HandleCookies = true });

    [Fact]
    public void School_FailsClosedWithoutRegistration()
    {
        using var server = Server("Production", ("Deployment", "School"));
        Assert.Contains("School", Assert.Throws<InvalidOperationException>(() => Client(server)).Message);
    }

    [Fact]
    public async Task Production_RequiresHttpsAndChecksHubOrigin()
    {
        using var server = Server("Production", ("PublicHostname", "board.example"));
        using var client = Client(server);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.GetAsync("http://localhost/api/me")).StatusCode);
        Assert.True((await client.GetAsync("http://localhost/health")).IsSuccessStatusCode);
        var me = await client.GetAsync("/api/me");
        Assert.True(me.Headers.CacheControl!.NoStore);
        Assert.True(me.Headers.Contains("Strict-Transport-Security"));
        Assert.True(me.Headers.Contains("Content-Security-Policy"));
        const string path = "/hub/whiteboard/negotiate?negotiateVersion=1";
        Assert.True((await client.PostAsync(path, null)).IsSuccessStatusCode);
        client.DefaultRequestHeaders.Add("Origin", "https://board.example");
        Assert.True((await client.PostAsync(path, null)).IsSuccessStatusCode);
        client.DefaultRequestHeaders.Remove("Origin");
        client.DefaultRequestHeaders.Add("Origin", "https://other.example");
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsync(path, null)).StatusCode);
    }

    [Fact]
    public void BoardInputs_BoundGeometryAndStyle()
    {
        var stroke = new WhitePad.Server.Models.StrokeBatch { StrokeId = "s-1", Points = [new() { X = 1.1 }] };
        Assert.True(WhitePad.Server.Hubs.BoardInput.Valid(stroke));
        Assert.Equal(1, stroke.Points[0].X);
        stroke.Color = "unknown";
        Assert.False(WhitePad.Server.Hubs.BoardInput.Valid(stroke));
        stroke.Color = "#abcdef";
        stroke.Points[0].X = double.NaN;
        Assert.False(WhitePad.Server.Hubs.BoardInput.Valid(stroke));
        stroke.Points = Enumerable.Repeat(new WhitePad.Server.Models.StrokePoint(), 257).ToList();
        Assert.False(WhitePad.Server.Hubs.BoardInput.Valid(stroke));
    }

    [Fact]
    public async Task SignInOff_NobodyIsSignedIn_AndPagesAreTold()
    {
        using var server = Server("Production");
        var client = Client(server);

        var me = await client.GetFromJsonAsync<AccountResponse>("/api/me");
        var settings = await client.GetFromJsonAsync<RoomSettingsResponse>("/api/room-settings");

        Assert.False(me!.SignedIn);
        Assert.Equal("none", settings!.Auth);
        Assert.True(settings.AnonymousStudents);
    }

    [Fact]
    public async Task DevMode_SignInAsATeacher_ThenSignOut()
    {
        using var server = Server("Development", ("Auth:Mode", "Dev"));
        var client = Client(server);

        var start = await client.GetAsync("/auth/signin?returnUrl=%2F");
        Assert.Equal(HttpStatusCode.Redirect, start.StatusCode);
        Assert.StartsWith("/auth/dev?returnUrl=", start.Headers.Location!.OriginalString);

        var page = await client.GetStringAsync(start.Headers.Location);
        Assert.Contains("Development sign-in", page);

        var signIn = await client.PostAsync("/auth/dev", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["name"] = "Ms Teacher",
            ["teacher"] = "on",
            ["returnUrl"] = "/join?roomId=r",
        }));
        Assert.Equal("/join?roomId=r", signIn.Headers.Location!.OriginalString);

        var me = await client.GetFromJsonAsync<AccountResponse>("/api/me");
        Assert.True(me!.SignedIn);
        Assert.Equal("Ms Teacher", me.Name);
        Assert.True(me.IsTeacher);

        var signOut = await client.PostAsync("/auth/signout?returnUrl=%2F", null);
        Assert.Equal("/", signOut.Headers.Location!.OriginalString);
        Assert.False((await client.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);
    }

    [Fact]
    public async Task DevMode_StudentsAreNotTeachers_AndSilentSignInComesBackSignedOut()
    {
        using var server = Server("Development", ("Auth:Mode", "Dev"));
        var client = Client(server);

        var silent = await client.GetAsync("/auth/signin?silent=1&returnUrl=%2Fjoin%3FroomId%3Dr");
        Assert.Equal("/join?roomId=r&signin=none", silent.Headers.Location!.OriginalString);

        await client.PostAsync("/auth/dev", new FormUrlEncodedContent(new Dictionary<string, string> { ["name"] = "Ada" }));
        var me = await client.GetFromJsonAsync<AccountResponse>("/api/me");
        Assert.True(me!.SignedIn);
        Assert.False(me.IsTeacher);
    }

    [Fact]
    public async Task DevMode_NeverRedirectsOffTheSite()
    {
        using var server = Server("Development", ("Auth:Mode", "Dev"));
        var client = Client(server);

        var signIn = await client.PostAsync("/auth/dev", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["name"] = "Ada",
            ["returnUrl"] = "//evil.example/",
        }));

        Assert.Equal("/", signIn.Headers.Location!.OriginalString);
    }

    [Fact]
    public void DevMode_RefusedOutsideDevelopment()
    {
        using var server = Server("Production", ("Auth:Mode", "Dev"));

        var error = Assert.Throws<InvalidOperationException>(() => server.CreateClient());
        Assert.Contains("Development", error.Message);
    }

    [Fact]
    public void EntraMode_NeedsTheAppRegistration()
    {
        using var server = Server("Production", ("Auth:Mode", "Entra"), ("AzureAd:TenantId", "FILL-IN"));

        var error = Assert.Throws<InvalidOperationException>(() => server.CreateClient());
        Assert.Contains("AzureAd:TenantId", error.Message);
    }

    [Theory]
    [InlineData(true, "/join?roomId=r&signin=none")]
    [InlineData(false, "/auth/failed")]
    public async Task EntraMode_FailedSignIn_SilentGoesBackToThePage_OtherwiseExplains(bool silent, string expected)
    {
        using var server = Server("Production",
            ("Auth:Mode", "Entra"),
            ("AzureAd:Instance", "https://login.microsoftonline.com/"),
            ("AzureAd:TenantId", "00000000-0000-0000-0000-000000000001"),
            ("AzureAd:ClientId", "00000000-0000-0000-0000-000000000002"));
        var client = Client(server);

        var settings = await client.GetFromJsonAsync<RoomSettingsResponse>("/api/room-settings");
        Assert.Equal("entra", settings!.Auth);
        Assert.False((await client.GetFromJsonAsync<AccountResponse>("/api/me"))!.SignedIn);

        var options = server.Services.GetRequiredService<IOptionsMonitor<OpenIdConnectOptions>>()
            .Get(OpenIdConnectDefaults.AuthenticationScheme);
        var schemes = server.Services.GetRequiredService<IAuthenticationSchemeProvider>();
        var http = new DefaultHttpContext { RequestServices = server.Services };
        var properties = new AuthenticationProperties { RedirectUri = "/join?roomId=r" };
        if (silent)
            properties.Items["whitepad.silent"] = "1";
        var context = new RemoteFailureContext(
            http, (await schemes.GetSchemeAsync(OpenIdConnectDefaults.AuthenticationScheme))!, options,
            new Exception("login_required"))
        { Properties = properties };

        await options.Events.RemoteFailure(context);

        Assert.True(context.Result?.Handled);
        Assert.Equal(expected, http.Response.Headers.Location.ToString());

        var cookie = server.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme).Cookie;
        Assert.Equal("WhitePad.Auth", cookie.Name);
        Assert.Equal(SameSiteMode.Lax, cookie.SameSite);
    }
}
