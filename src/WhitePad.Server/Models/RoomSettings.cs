namespace WhitePad.Server.Models;

public class RoomSettings
{
    public bool IsLocked { get; set; }
    public bool IsFrozen { get; set; }
    // Pens down with a countdown: when it ends (UTC). Students can keep
    // working until then. Null when there was no countdown.
    public DateTime? FreezeCountdownEndsAt { get; set; }

    // Whole seconds left on the Pens down countdown (0 when there is none, it
    // has finished, or the room is not frozen). Clients count down from this
    // rather than from the server's clock, which theirs may not match.
    public int FreezeCountdownSecondsLeft(DateTime now) =>
        IsFrozen && FreezeCountdownEndsAt is { } endsAt && endsAt > now
            ? (int)Math.Ceiling((endsAt - now).TotalSeconds)
            : 0;
    public int MaxStudents { get; set; } = 28;
}
