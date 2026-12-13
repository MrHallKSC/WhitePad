namespace WhitePad.Server.Auth;

public enum AuthMode
{
    // No sign-in (the default): staff code and typed names, as before.
    None,
    // Microsoft (Entra ID) sign-in for staff and students. Needs the AzureAd section.
    Entra,
    // A pretend sign-in page for local development and tests. Refused outside Development.
    Dev
}

// The Auth section of the settings. Everything here is off unless the server
// sets Auth:Mode, so a server without these settings works exactly as before.
public sealed record AuthSettings(AuthMode Mode, string TeacherRole, bool AllowAnonymousStudents)
{
    public const string DefaultTeacherRole = "Teacher";

    public bool Enabled => Mode != AuthMode.None;

    // Lower-case name for the web app ("none", "entra", "dev").
    public string ModeName => Mode.ToString().ToLowerInvariant();

    public static AuthSettings From(IConfiguration config)
    {
        var modeText = config["Auth:Mode"];
        AuthMode mode;
        if (string.IsNullOrWhiteSpace(modeText))
            mode = AuthMode.None;
        else if (!Enum.TryParse(modeText.Trim(), ignoreCase: true, out mode) || !Enum.IsDefined(mode) || char.IsDigit(modeText.Trim()[0]))
            throw new InvalidOperationException($"Auth:Mode must be None, Entra or Dev (it is '{modeText}').");

        var role = config["Auth:TeacherRole"];
        return new AuthSettings(
            mode,
            string.IsNullOrWhiteSpace(role) ? DefaultTeacherRole : role.Trim(),
            // Students who aren't signed in (typed names, today's iPad app) can
            // still join unless the server turns this off.
            config.GetValue("Auth:AllowAnonymousStudents", true));
    }
}
