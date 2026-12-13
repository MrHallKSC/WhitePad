using WhitePad.Server.Models;

namespace WhitePad.Server.Services;

public interface IRoomStateManager
{
    ValueTask<Room> CreateRoomAsync();
    ValueTask<Room?> GetRoomAsync(string roomId);
    ValueTask<bool> RemoveRoomAsync(string roomId);
    ValueTask<bool> ValidateJoinTokenAsync(string roomId, string joinToken);
    ValueTask<bool> ValidateTeacherTokenAsync(string roomId, string teacherToken);
    // Replaces the room's join token (old QR codes and links stop working); null if no such room.
    ValueTask<string?> RotateJoinTokenAsync(string roomId);
    ValueTask<Student> AddStudentAsync(string roomId, string connectionId, string? displayName = null, string? accountId = null);
    ValueTask<Student?> ResumeStudentAsync(string roomId, string studentSessionToken, string connectionId, string? accountId = null);
    ValueTask<(Room? Room, Student? Student)> MarkStudentDisconnectedAsync(string connectionId);
    ValueTask<bool> RemoveStudentIfStillDisconnectedAsync(string roomId, string studentId, string disconnectedConnectionId);
    ValueTask RemoveStudentAsync(string roomId, string studentId);
    ValueTask<Student?> GetStudentByConnectionIdAsync(string connectionId);
    ValueTask<(Room? Room, Student? Student)> FindStudentByConnectionIdAsync(string connectionId);
    ValueTask UpdateTeacherSessionAsync(string roomId, string sessionId);
    ValueTask<IEnumerable<Room>> GetAllRoomsAsync();
    // Puts back a room saved before a restart (RoomPersistenceService).
    ValueTask RestoreRoomAsync(Room room);
}
