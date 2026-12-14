namespace WhitePad.Server.Models.Messages;

public class JoinRoomResponse
{
    public bool Success { get; set; }
    public string? StudentId { get; set; }
    public string? StudentSessionToken { get; set; }
    public string? DisplayName { get; set; }
    public RoomSettings? RoomSettings { get; set; }
    public bool IsLocked { get; set; }
    public string? CurrentQuestion { get; set; }
    public string? CurrentPictureId { get; set; }
    // Seconds left before Pens down takes effect (RoomSettings.IsFrozen is
    // already true while it runs); 0 when there is no countdown.
    public int FreezeCountdownSeconds { get; set; }
    // The board being shown to the class, if any (spotlight).
    public SpotlightChanged? Spotlight { get; set; }
    // The room's current join token, which changes if the teacher makes a new
    // join code: clients keep it for rejoining later.
    public string? JoinToken { get; set; }
    public string? Error { get; set; }
    // True when the server needs students to sign in with their school account.
    public bool SignInRequired { get; set; }
    // True when another device signed into the same account has taken this seat:
    // clients stop reconnecting instead of falling back to JoinRoomAsStudent.
    public bool Replaced { get; set; }
}
