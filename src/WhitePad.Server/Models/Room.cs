using System.Text.Json.Serialization;

namespace WhitePad.Server.Models;

public class Room
{
    internal static readonly TimeSpan ActivityTouchInterval = TimeSpan.FromMinutes(1);

    internal SemaphoreSlim MembershipGate { get; } = new(1, 1);
    internal object SyncRoot { get; } = new();

    private string? _cachedGroupRoomId;
    private string? _teacherGroupName;
    private string? _studentsGroupName;

    [JsonIgnore]
    internal string TeacherGroupName
    {
        get
        {
            EnsureGroupNames();
            return _teacherGroupName!;
        }
    }

    [JsonIgnore]
    internal string StudentsGroupName
    {
        get
        {
            EnsureGroupNames();
            return _studentsGroupName!;
        }
    }

    private void EnsureGroupNames()
    {
        var id = RoomId;
        if (_cachedGroupRoomId == id && _teacherGroupName != null && _studentsGroupName != null) return;
        _teacherGroupName = $"room:{id}:teacher";
        _studentsGroupName = $"room:{id}:students";
        _cachedGroupRoomId = id;
    }

    // Throttle high-frequency drawing/text activity bumps so RoomPersistenceService
    // does not serialize and fsync rooms.json every 2 seconds nonstop during lessons.
    internal void TouchActivity(DateTime utcNow)
    {
        if (utcNow - LastActivityAt >= ActivityTouchInterval)
            LastActivityAt = utcNow;
    }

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

    // A copy safe to serialise while the room is in use: its own participants
    // list (taken under the lock) and settings. Students are shared, not copied:
    // their fields are simple values, so a serialiser reads each one whole.
    internal Room CopyForSnapshot()
    {
        var copy = (Room)MemberwiseClone();
        copy.Participants = SnapshotParticipants();
        copy.Settings = new RoomSettings
        {
            IsLocked = Settings.IsLocked,
            IsFrozen = Settings.IsFrozen,
            FreezeCountdownEndsAt = Settings.FreezeCountdownEndsAt,
            MaxStudents = Settings.MaxStudents
        };
        return copy;
    }

    public string RoomId { get; set; } = string.Empty;
    public string RoomName { get; set; } = string.Empty;
    public string JoinToken { get; set; } = string.Empty;
    public string TeacherToken { get; set; } = string.Empty;
    public string? TeacherSessionId { get; set; }
    // The signed-in account that created the room (school sign-in only); null
    // for rooms made with sign-in off.
    public string? OwnerId { get; set; }
    public List<Student> Participants { get; set; } = new();
    public RoomSettings Settings { get; set; } = new();
    public DateTime CreatedAt { get; set; }
    public DateTime LastActivityAt { get; set; }
    public int StudentCounter { get; set; } = 0; // For auto-naming students
    public string? CurrentQuestion { get; set; }
    // The picture on every student's board with the question (BoardPictureStore), or null.
    public string? PictureId { get; set; }
    // Spotlight: the student whose board is on every student's screen (null:
    // none), and whether their name is shown with it.
    public string? SpotlightStudentId { get; set; }
    public bool SpotlightShowName { get; set; }
}
