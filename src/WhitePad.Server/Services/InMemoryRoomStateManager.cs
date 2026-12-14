using System.Collections.Concurrent;
using System.Security.Cryptography;
using WhitePad.Server.Models;

namespace WhitePad.Server.Services;

public class InMemoryRoomStateManager : IRoomStateManager
{
    private readonly ConcurrentDictionary<string, Room> _rooms = new();
    // Secondary index for O(1) lock-free lookup and disconnect by SignalR ConnectionId.
    private readonly ConcurrentDictionary<string, (Room Room, Student Student)> _studentsByConnection = new();
    private readonly ITokenGenerator _tokenGenerator;

    public InMemoryRoomStateManager(ITokenGenerator tokenGenerator)
    {
        _tokenGenerator = tokenGenerator;
    }

    public ValueTask<Room> CreateRoomAsync()
    {
        var room = new Room
        {
            RoomId = _tokenGenerator.GenerateRoomId(),
            JoinToken = _tokenGenerator.GenerateJoinToken(),
            TeacherToken = _tokenGenerator.GenerateTeacherToken(),
            CreatedAt = DateTime.UtcNow,
            LastActivityAt = DateTime.UtcNow
        };

        _rooms[room.RoomId] = room;
        return ValueTask.FromResult(room);
    }

    public ValueTask<Room?> GetRoomAsync(string roomId)
    {
        _rooms.TryGetValue(roomId, out var room);
        return ValueTask.FromResult(room);
    }

    public ValueTask<bool> RemoveRoomAsync(string roomId)
    {
        if (!_rooms.TryRemove(roomId, out var room))
            return ValueTask.FromResult(false);

        lock (room.SyncRoot)
        {
            foreach (var student in room.Participants)
            {
                RemoveConnectionIndex(student.ConnectionId, room, student);
            }
        }

        return ValueTask.FromResult(true);
    }

    public ValueTask<bool> ValidateJoinTokenAsync(string roomId, string joinToken)
    {
        if (!_rooms.TryGetValue(roomId, out var room))
            return ValueTask.FromResult(false);

        return ValueTask.FromResult(room.JoinToken == joinToken);
    }

    public ValueTask<string?> RotateJoinTokenAsync(string roomId)
    {
        if (!_rooms.TryGetValue(roomId, out var room))
            return ValueTask.FromResult<string?>(null);

        var token = _tokenGenerator.GenerateJoinToken();
        room.JoinToken = token;
        room.LastActivityAt = DateTime.UtcNow;
        return ValueTask.FromResult<string?>(token);
    }

    public ValueTask<bool> ValidateTeacherTokenAsync(string roomId, string teacherToken)
    {
        if (string.IsNullOrEmpty(teacherToken))
            return ValueTask.FromResult(false);

        if (!_rooms.TryGetValue(roomId, out var room))
            return ValueTask.FromResult(false);

        // Constant-time comparison to avoid leaking token length/prefix via timing.
        var expected = System.Text.Encoding.UTF8.GetBytes(room.TeacherToken);
        var actual = System.Text.Encoding.UTF8.GetBytes(teacherToken);
        var match = CryptographicOperations.FixedTimeEquals(expected, actual);
        return ValueTask.FromResult(match);
    }

    public ValueTask<Student> AddStudentAsync(string roomId, string connectionId, string? displayName = null, string? accountId = null)
    {
        if (!_rooms.TryGetValue(roomId, out var room))
            throw new InvalidOperationException("Room not found");

        if (!string.IsNullOrEmpty(connectionId) && _studentsByConnection.TryGetValue(connectionId, out var existingConn))
        {
            if (existingConn.Student.IsConnected && existingConn.Student.ConnectionId == connectionId)
                throw new InvalidOperationException("This connection has already joined a room.");
        }

        lock (room.SyncRoot)
        {
            // With school sign-in on, a pupil keeps a single seat per room: rejoining
            // from another tab or iPad takes over their existing tile instead of
            // duplicating them or exhausting room capacity.
            if (!string.IsNullOrEmpty(accountId))
            {
                var existingAccount = room.Participants.FirstOrDefault(s => s.AccountId == accountId);
                if (existingAccount != null)
                {
                    if (!string.IsNullOrEmpty(existingAccount.ConnectionId) && existingAccount.ConnectionId != connectionId)
                        RemoveConnectionIndex(existingAccount.ConnectionId, room, existingAccount);

                    // Rotate the session token so the replaced device cannot auto-resume and
                    // fight the newly joined device over the same seat.
                    existingAccount.StudentSessionToken = CreateStudentSessionToken(room);
                    if (!string.IsNullOrWhiteSpace(displayName))
                        existingAccount.DisplayName = displayName.Trim();
                    existingAccount.ConnectionId = connectionId;
                    existingAccount.IsConnected = true;
                    existingAccount.DisconnectedAt = null;
                    existingAccount.LastSeenAt = DateTime.UtcNow;
                    room.LastActivityAt = DateTime.UtcNow;
                    if (!string.IsNullOrEmpty(connectionId))
                        _studentsByConnection[connectionId] = (room, existingAccount);

                    return ValueTask.FromResult(existingAccount);
                }
            }

            if (room.Participants.Count >= room.Settings.MaxStudents)
            {
                throw new InvalidOperationException($"Room is full (max {room.Settings.MaxStudents} students)");
            }

            var studentNumber = ++room.StudentCounter;

            // Use provided name or generate default
            var finalDisplayName = string.IsNullOrWhiteSpace(displayName)
                ? $"Student {studentNumber}"
                : displayName.Trim();

            var student = new Student
            {
                StudentId = Guid.NewGuid().ToString(),
                StudentSessionToken = CreateStudentSessionToken(room),
                AccountId = accountId,
                DisplayName = finalDisplayName,
                ConnectionId = connectionId,
                IsConnected = true,
                ConnectedAt = DateTime.UtcNow,
                LastSeenAt = DateTime.UtcNow
            };

            room.Participants.Add(student);
            room.LastActivityAt = DateTime.UtcNow;
            if (!string.IsNullOrEmpty(connectionId))
                _studentsByConnection[connectionId] = (room, student);

            return ValueTask.FromResult(student);
        }
    }

    public ValueTask<Student?> ResumeStudentAsync(string roomId, string studentSessionToken, string connectionId, string? accountId = null)
    {
        if (string.IsNullOrWhiteSpace(studentSessionToken))
            return ValueTask.FromResult<Student?>(null);

        if (!_rooms.TryGetValue(roomId, out var room))
            return ValueTask.FromResult<Student?>(null);

        lock (room.SyncRoot)
        {
            var student = room.Participants.FirstOrDefault(s => s.StudentSessionToken == studentSessionToken && s.AccountId == accountId);
            if (student == null)
                return ValueTask.FromResult<Student?>(null);

            if (!string.IsNullOrEmpty(connectionId)
                && _studentsByConnection.TryGetValue(connectionId, out var existingConn)
                && !ReferenceEquals(existingConn.Student, student)
                && existingConn.Student.IsConnected
                && existingConn.Student.ConnectionId == connectionId)
            {
                return ValueTask.FromResult<Student?>(null);
            }

            var previousConnectionId = student.ConnectionId;
            if (!string.IsNullOrEmpty(previousConnectionId) && previousConnectionId != connectionId)
                RemoveConnectionIndex(previousConnectionId, room, student);

            student.ConnectionId = connectionId;
            student.IsConnected = true;
            student.DisconnectedAt = null;
            student.LastSeenAt = DateTime.UtcNow;
            room.LastActivityAt = DateTime.UtcNow;
            if (!string.IsNullOrEmpty(connectionId))
                _studentsByConnection[connectionId] = (room, student);

            return ValueTask.FromResult<Student?>(student);
        }
    }

    public ValueTask<(Room? Room, Student? Student)> MarkStudentDisconnectedAsync(string connectionId)
    {
        if (string.IsNullOrEmpty(connectionId) || !_studentsByConnection.TryRemove(connectionId, out var entry))
            return ValueTask.FromResult<(Room?, Student?)>((null, null));

        var (room, student) = entry;
        lock (room.SyncRoot)
        {
            if (student.ConnectionId != connectionId || !room.Participants.Contains(student))
                return ValueTask.FromResult<(Room?, Student?)>((null, null));

            student.IsConnected = false;
            student.DisconnectedAt = DateTime.UtcNow;
            student.LastSeenAt = DateTime.UtcNow;
            room.LastActivityAt = DateTime.UtcNow;

            return ValueTask.FromResult<(Room?, Student?)>((room, student));
        }
    }

    public ValueTask<bool> RemoveStudentIfStillDisconnectedAsync(string roomId, string studentId, string disconnectedConnectionId)
    {
        if (!_rooms.TryGetValue(roomId, out var room))
            return ValueTask.FromResult(false);

        lock (room.SyncRoot)
        {
            var student = room.Participants.FirstOrDefault(s => s.StudentId == studentId);
            if (student == null || student.IsConnected || student.ConnectionId != disconnectedConnectionId)
                return ValueTask.FromResult(false);

            room.Participants.Remove(student);
            RemoveConnectionIndex(student.ConnectionId, room, student);
            room.LastActivityAt = DateTime.UtcNow;
            return ValueTask.FromResult(true);
        }
    }

    public ValueTask RemoveStudentAsync(string roomId, string studentId)
    {
        if (_rooms.TryGetValue(roomId, out var room))
        {
            lock (room.SyncRoot)
            {
                var student = room.Participants.FirstOrDefault(s => s.StudentId == studentId);
                if (student != null)
                {
                    room.Participants.Remove(student);
                    RemoveConnectionIndex(student.ConnectionId, room, student);
                    room.LastActivityAt = DateTime.UtcNow;
                }
            }
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask<Student?> GetStudentByConnectionIdAsync(string connectionId)
    {
        if (!string.IsNullOrEmpty(connectionId) && _studentsByConnection.TryGetValue(connectionId, out var entry))
            return ValueTask.FromResult<Student?>(entry.Student);

        return ValueTask.FromResult<Student?>(null);
    }

    public ValueTask<(Room? Room, Student? Student)> FindStudentByConnectionIdAsync(string connectionId)
    {
        if (!string.IsNullOrEmpty(connectionId) && _studentsByConnection.TryGetValue(connectionId, out var entry))
            return ValueTask.FromResult<(Room?, Student?)>((entry.Room, entry.Student));

        return ValueTask.FromResult<(Room?, Student?)>((null, null));
    }

    public ValueTask UpdateTeacherSessionAsync(string roomId, string sessionId)
    {
        if (_rooms.TryGetValue(roomId, out var room))
        {
            room.TeacherSessionId = sessionId;
            room.LastActivityAt = DateTime.UtcNow;
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask<IEnumerable<Room>> GetAllRoomsAsync()
    {
        return ValueTask.FromResult<IEnumerable<Room>>(_rooms.Values);
    }

    public ValueTask RestoreRoomAsync(Room room)
    {
        if (_rooms.TryAdd(room.RoomId, room))
        {
            lock (room.SyncRoot)
            {
                foreach (var student in room.Participants)
                {
                    if (student.IsConnected && !string.IsNullOrEmpty(student.ConnectionId))
                        _studentsByConnection[student.ConnectionId] = (room, student);
                }
            }
        }
        return ValueTask.CompletedTask;
    }

    private void RemoveConnectionIndex(string? connectionId, Room room, Student student)
    {
        if (!string.IsNullOrEmpty(connectionId))
            _studentsByConnection.TryRemove(KeyValuePair.Create(connectionId, (room, student)));
    }

    private static string CreateStudentSessionToken(Room room)
    {
        string token;
        do
        {
            token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        } while (room.Participants.Any(student => student.StudentSessionToken == token));

        return token;
    }
}
