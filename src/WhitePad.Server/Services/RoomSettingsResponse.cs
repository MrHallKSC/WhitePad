using WhitePad.Server.Auth;

namespace WhitePad.Server.Services;

// What /api/room-settings tells the pages: whether creating a room needs the
// staff code (never the code itself), whether school sign-in is on ("none",
// "entra" or "dev") and whether students may join without signing in, and
// whether the school data features (class lists etc.) are switched on.
public sealed record RoomSettingsResponse(bool StaffCodeRequired, bool SchoolData, string Auth, bool AnonymousStudents)
{
    public static RoomSettingsResponse From(IConfiguration config)
    {
        var auth = AuthSettings.From(config);
        return new(
            // With sign-in on, staff sign in instead of typing the code.
            StaffCodeRequired: !auth.Enabled && !string.IsNullOrEmpty(config["Room:StaffCode"]),
            SchoolData: config.GetValue("SchoolData:Enabled", false),
            Auth: auth.ModeName,
            AnonymousStudents: !auth.Enabled || auth.AllowAnonymousStudents);
    }
}
