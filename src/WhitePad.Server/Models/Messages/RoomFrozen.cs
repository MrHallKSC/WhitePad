namespace WhitePad.Server.Models.Messages;

// Pens down: the teacher has frozen the room (nobody can draw or type, and
// students' screens ask them to look up) or unfrozen it. With a countdown,
// students see it and can keep working until it ends.
public class RoomFrozen
{
    public bool IsFrozen { get; set; }
    public int CountdownSeconds { get; set; }
}
