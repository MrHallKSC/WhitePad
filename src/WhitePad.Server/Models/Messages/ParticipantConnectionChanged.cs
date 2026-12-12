namespace WhitePad.Server.Models.Messages;

// Sent to the teacher when a student's connection drops or comes back. The
// student stays in the room (and keeps their tile) for the disconnect grace
// period, so the teacher can grey the tile out instead of wiping it.
public class ParticipantConnectionChanged
{
    public string StudentId { get; set; } = string.Empty;
    public bool IsConnected { get; set; }
}
