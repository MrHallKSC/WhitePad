namespace WhitePad.Server.Services;

/// <summary>
/// What /api/room-settings tells the teacher pages: whether creating a room needs
/// the staff code (never the code itself), and whether school data is switched on
/// (SchoolData:Enabled: classes and class lists from the school's systems, for when
/// WhitePad runs on the school server; off by default, and the pages show those
/// features greyed out).
/// </summary>
public sealed record RoomSettingsResponse(bool StaffCodeRequired, bool SchoolData)
{
    public static RoomSettingsResponse From(IConfiguration config) => new(
        StaffCodeRequired: !string.IsNullOrEmpty(config["Room:StaffCode"]),
        SchoolData: config.GetValue("SchoolData:Enabled", false));
}
