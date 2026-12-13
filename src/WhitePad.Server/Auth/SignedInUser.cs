using System.Security.Claims;

namespace WhitePad.Server.Auth;

// Who is signed in, read from the sign-in cookie's claims. Null when sign-in
// is off or nobody is signed in.
public sealed record SignedInUser(string Id, string Name, string? Username, bool IsTeacher)
{
    // Entra's object id, under its short name or the long one ASP.NET Core maps it to.
    private const string ObjectIdClaim = "http://schemas.microsoft.com/identity/claims/objectidentifier";

    public static SignedInUser? From(ClaimsPrincipal? principal, AuthSettings settings)
    {
        if (!settings.Enabled || principal?.Identity?.IsAuthenticated != true)
            return null;

        var id = First(principal, "oid", ObjectIdClaim, ClaimTypes.NameIdentifier, "sub");
        if (string.IsNullOrWhiteSpace(id))
            return null;

        var username = First(principal, "preferred_username", ClaimTypes.Upn, ClaimTypes.Email, "email");
        var name = First(principal, "name", ClaimTypes.Name) ?? principal.Identity.Name ?? username ?? "Signed in";

        // App roles arrive as "roles" claims; ASP.NET Core may map them to ClaimTypes.Role.
        var role = settings.TeacherRole;
        var isTeacher = principal.IsInRole(role)
            || principal.HasClaim("roles", role)
            || principal.HasClaim(ClaimTypes.Role, role);

        return new SignedInUser(id, name.Trim(), username, isTeacher);
    }

    public static bool CanTeach(string? ownerId, SignedInUser? user, AuthSettings settings) =>
        settings.Enabled ? user is { IsTeacher: true } && user.Id == ownerId : ownerId == null;

    private static string? First(ClaimsPrincipal principal, params string[] types)
    {
        foreach (var type in types)
        {
            var value = principal.FindFirst(type)?.Value;
            if (!string.IsNullOrWhiteSpace(value))
                return value;
        }
        return null;
    }
}

// What /api/me returns: enough for the pages to show the account and decide
// what to offer. Never tokens.
public sealed record AccountResponse(bool SignedIn, string? Name, string? Username, bool IsTeacher)
{
    public static AccountResponse From(SignedInUser? user) =>
        user == null
            ? new AccountResponse(false, null, null, false)
            : new AccountResponse(true, user.Name, user.Username, user.IsTeacher);
}
