namespace WhitePad.Server.Models;

public class Room
{
    internal object SyncRoot { get; } = new();

    // Participants is a plain List: only change it while holding SyncRoot (the
    // room state manager does), and read it through these helpers, which copy
    // or search under the same lock. Enumerating it directly while a student
    // joins or leaves throws "Collection was modified".
    internal List<Student> SnapshotParticipants()
    {
        lock (SyncRoot)
        {
            return Participants.ToList();
        }
    }

    internal Student? FindParticipant(Func<Student, bool> predicate)
    {
        lock (SyncRoot)
        {
            return Participants.FirstOrDefault(predicate);
        }
    }

    public string RoomId { get; set; } = string.Empty;
    public string RoomName { get; set; } = string.Empty;
    public string JoinToken { get; set; } = string.Empty;
    public string TeacherToken { get; set; } = string.Empty;
    public string? TeacherSessionId { get; set; }
    public List<Student> Participants { get; set; } = new();
    public RoomSettings Settings { get; set; } = new();
    public DateTime CreatedAt { get; set; }
    public DateTime LastActivityAt { get; set; }
    public int StudentCounter { get; set; } = 0; // For auto-naming students
    public bool WaitingRoomEnabled { get; set; } = false;
    public bool WaitingRoomUnlocked { get; set; } = true;
    public string? CurrentQuestion { get; set; }
}
