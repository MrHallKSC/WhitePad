using System.Security.Claims;
using Microsoft.Extensions.Configuration;
using WhitePad.Server.Auth;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Auth;

public class AuthSettingsTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value)))
            .Build();

    [Fact]
    public void Defaults_SignInOff_AnonymousStudentsAllowed()
    {
        var settings = AuthSettings.From(Config());

        Assert.Equal(AuthMode.None, settings.Mode);
        Assert.False(settings.Enabled);
        Assert.Equal("Teacher", settings.TeacherRole);
        Assert.True(settings.AllowAnonymousStudents);
    }

    [Theory]
    [InlineData("entra", AuthMode.Entra)]
    [InlineData(" Dev ", AuthMode.Dev)]
    [InlineData("None", AuthMode.None)]
    public void Mode_IgnoresCaseAndSpaces(string text, AuthMode expected) =>
        Assert.Equal(expected, AuthSettings.From(Config(("Auth:Mode", text))).Mode);

    [Theory]
    [InlineData("Google")]
    [InlineData("1")]
    public void Mode_AnythingElseIsRefused(string text) =>
        Assert.Throws<InvalidOperationException>(() => AuthSettings.From(Config(("Auth:Mode", text))));

    [Fact]
    public void RoomSettings_SignInOn_NoStaffCodeAsked_AndSaysWhetherStudentsMustSignIn()
    {
        var settings = RoomSettingsResponse.From(Config(
            ("Auth:Mode", "Entra"), ("Auth:AllowAnonymousStudents", "false"), ("Room:StaffCode", "Blue-Kite-42")));

        Assert.False(settings.StaffCodeRequired);
        Assert.Equal("entra", settings.Auth);
        Assert.False(settings.AnonymousStudents);
    }

    [Fact]
    public void RoomSettings_SignInOff_SaysNone()
    {
        var settings = RoomSettingsResponse.From(Config(("Auth:AllowAnonymousStudents", "false")));

        Assert.Equal("none", settings.Auth);
        Assert.True(settings.AnonymousStudents);
    }

    [Fact]
    public void SignedInUser_ReadsEntraClaims_UnderShortOrMappedNames()
    {
        var settings = AuthSettings.From(Config(("Auth:Mode", "Entra")));
        var mapped = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("http://schemas.microsoft.com/identity/claims/objectidentifier", "oid-1"),
            new Claim("name", " Ms Teacher "),
            new Claim("preferred_username", "teacher@school.test"),
            new Claim(ClaimTypes.Role, "Teacher"),
        ], "oidc"));

        var user = SignedInUser.From(mapped, settings)!;

        Assert.Equal("oid-1", user.Id);
        Assert.Equal("Ms Teacher", user.Name);
        Assert.Equal("teacher@school.test", user.Username);
        Assert.True(user.IsTeacher);
    }

    [Fact]
    public void SignedInUser_NobodyWhenSignInIsOff_OrNotAuthenticated()
    {
        var claims = new[] { new Claim("oid", "oid-1"), new Claim("name", "Someone") };
        var authenticated = new ClaimsPrincipal(new ClaimsIdentity(claims, "oidc"));
        var unauthenticated = new ClaimsPrincipal(new ClaimsIdentity(claims));

        Assert.Null(SignedInUser.From(authenticated, AuthSettings.From(Config())));
        Assert.Null(SignedInUser.From(unauthenticated, AuthSettings.From(Config(("Auth:Mode", "Entra")))));
        Assert.Null(SignedInUser.From(null, AuthSettings.From(Config(("Auth:Mode", "Entra")))));
    }

    [Theory]
    [InlineData(null, "/")]
    [InlineData("", "/")]
    [InlineData("/join?roomId=a&token=b", "/join?roomId=a&token=b")]
    [InlineData("https://evil.example/", "/")]
    [InlineData("//evil.example/", "/")]
    [InlineData("/\\evil.example/", "/")]
    [InlineData("/ok\\..\\x", "/")]
    [InlineData("/a\r\nSet-Cookie: x", "/")]
    public void SafeReturnUrl_OnlyPathsOnThisSite(string? url, string expected) =>
        Assert.Equal(expected, AuthSetup.SafeReturnUrl(url));
}
