using WhitePad.Server.Models;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Services;

public class InMemoryRoomStateManagerTests
{
    private sealed class FakeTokenGenerator : ITokenGenerator
    {
        public string RoomId { get; set; } = "room-1";
        public string JoinToken { get; set; } = "TOKEN1";
        public string TeacherToken { get; set; } = "TEACHER-TOKEN-1";

        public string GenerateRoomId() => RoomId;

        public string GenerateJoinToken() => JoinToken;

        public string GenerateTeacherToken() => TeacherToken;
    }

    [Fact]
    public async Task CreateRoomAsync_UsesTokenGeneratorValues()
    {
        var tokens = new FakeTokenGenerator
        {
            RoomId = "room-xyz",
            JoinToken = "join-abc",
            TeacherToken = "teacher-secret"
        };
        var manager = new InMemoryRoomStateManager(tokens);
        var before = DateTime.UtcNow;

        var room = await manager.CreateRoomAsync();
        var after = DateTime.UtcNow;

        Assert.Equal("room-xyz", room.RoomId);
        Assert.Equal("join-abc", room.JoinToken);
        Assert.Equal("teacher-secret", room.TeacherToken);
        Assert.InRange(room.CreatedAt, before, after);
        Assert.InRange(room.LastActivityAt, before, after);
    }

    [Fact]
    public async Task ValidateJoinTokenAsync_ReturnsTrueForMatch()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        await manager.CreateRoomAsync();

        var valid = await manager.ValidateJoinTokenAsync("room-1", "TOKEN1");
        var invalid = await manager.ValidateJoinTokenAsync("room-1", "WRONG");
        var missing = await manager.ValidateJoinTokenAsync("missing", "TOKEN1");

        Assert.True(valid);
        Assert.False(invalid);
        Assert.False(missing);
    }

    [Fact]
    public async Task ValidateTeacherTokenAsync_AcceptsMatchRejectsEverythingElse()
    {
        var tokens = new FakeTokenGenerator
        {
            RoomId = "room-1",
            JoinToken = "TOKEN1",
            TeacherToken = "teacher-secret"
        };
        var manager = new InMemoryRoomStateManager(tokens);
        await manager.CreateRoomAsync();

        Assert.True(await manager.ValidateTeacherTokenAsync("room-1", "teacher-secret"));
        Assert.False(await manager.ValidateTeacherTokenAsync("room-1", "TOKEN1"));
        Assert.False(await manager.ValidateTeacherTokenAsync("room-1", "wrong"));
        Assert.False(await manager.ValidateTeacherTokenAsync("room-1", ""));
        Assert.False(await manager.ValidateTeacherTokenAsync("missing-room", "teacher-secret"));
    }

    [Fact]
    public async Task RemoveRoomAsync_RemovesExistingRoomAndReportsResult()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        await manager.CreateRoomAsync();

        var removed = await manager.RemoveRoomAsync("room-1");
        var removedAgain = await manager.RemoveRoomAsync("room-1");

        Assert.True(removed);
        Assert.False(removedAgain);
        Assert.Null(await manager.GetRoomAsync("room-1"));
    }

    [Fact]
    public async Task AddStudentAsync_AssignsDefaultNameAndIncrementsCounter()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();

        var before = room.LastActivityAt;
        var student1 = await manager.AddStudentAsync(room.RoomId, "conn-1", "  ");
        var student2 = await manager.AddStudentAsync(room.RoomId, "conn-2");

        Assert.Equal("Student 1", student1.DisplayName);
        Assert.Equal("Student 2", student2.DisplayName);
        Assert.Equal(2, room.StudentCounter);
        Assert.NotEqual(before, room.LastActivityAt);
        Assert.Contains(room.Participants, s => s.StudentId == student1.StudentId);
        Assert.Contains(room.Participants, s => s.StudentId == student2.StudentId);
    }

    [Fact]
    public async Task AddStudentAsync_TrimsProvidedName()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();

        var student = await manager.AddStudentAsync(room.RoomId, "conn-1", "  Alice  ");

        Assert.Equal("Alice", student.DisplayName);
    }

    [Fact]
    public async Task AddStudentAsync_AssignsSessionToken()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();

        var student = await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        Assert.False(string.IsNullOrWhiteSpace(student.StudentSessionToken));
    }

    [Fact]
    public async Task ResumeStudentAsync_UpdatesConnectionWithoutAddingParticipant()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        var student = await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        var resumed = await manager.ResumeStudentAsync(room.RoomId, student.StudentSessionToken, "conn-2");

        Assert.NotNull(resumed);
        Assert.Equal(student.StudentId, resumed!.StudentId);
        Assert.Equal("conn-2", resumed.ConnectionId);
        Assert.True(resumed.IsConnected);
        Assert.Null(resumed.DisconnectedAt);
        Assert.Single(room.Participants);
    }

    [Fact]
    public async Task DisconnectedStudentIsOnlyRemovedIfNotResumed()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        var student = await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        var disconnected = await manager.MarkStudentDisconnectedAsync("conn-1");
        await manager.ResumeStudentAsync(room.RoomId, student.StudentSessionToken, "conn-2");
        var removed = await manager.RemoveStudentIfStillDisconnectedAsync(room.RoomId, student.StudentId, "conn-1");

        Assert.Equal(room.RoomId, disconnected.Room?.RoomId);
        Assert.False(removed);
        Assert.Single(room.Participants);
        Assert.Equal("conn-2", student.ConnectionId);
    }

    [Fact]
    public async Task DisconnectedStudentIsRemovedAfterGraceCheck()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        var student = await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        await manager.MarkStudentDisconnectedAsync("conn-1");
        var removed = await manager.RemoveStudentIfStillDisconnectedAsync(room.RoomId, student.StudentId, "conn-1");

        Assert.True(removed);
        Assert.Empty(room.Participants);
    }

    [Fact]
    public async Task RemoveStudentAsync_RemovesStudentAndUpdatesLastActivity()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        var student = await manager.AddStudentAsync(room.RoomId, "conn-1");

        var before = room.LastActivityAt;
        await manager.RemoveStudentAsync(room.RoomId, student.StudentId);

        Assert.DoesNotContain(room.Participants, s => s.StudentId == student.StudentId);
        Assert.True(room.LastActivityAt >= before);
    }

    [Fact]
    public async Task GetStudentByConnectionIdAsync_FindsStudentAcrossRooms()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room1 = await manager.CreateRoomAsync();
        await manager.AddStudentAsync(room1.RoomId, "conn-1");

        tokens.RoomId = "room-2";
        tokens.JoinToken = "TOKEN2";
        var room2 = await manager.CreateRoomAsync();
        var student2 = await manager.AddStudentAsync(room2.RoomId, "conn-2");

        var found = await manager.GetStudentByConnectionIdAsync("conn-2");

        Assert.NotNull(found);
        Assert.Equal(student2.StudentId, found!.StudentId);
    }

    [Fact]
    public async Task FindStudentByConnectionIdAsync_ReturnsRoomAndStudent()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        await manager.CreateRoomAsync();
        tokens.RoomId = "room-2";
        var room2 = await manager.CreateRoomAsync();
        var student = await manager.AddStudentAsync(room2.RoomId, "conn-2");

        var (room, found) = await manager.FindStudentByConnectionIdAsync("conn-2");
        var (noRoom, noStudent) = await manager.FindStudentByConnectionIdAsync("nobody");

        Assert.Same(room2, room);
        Assert.Same(student, found);
        Assert.Null(noRoom);
        Assert.Null(noStudent);
    }

    [Fact]
    public async Task UpdateTeacherSessionAsync_SetsSessionIdAndUpdatesLastActivity()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();

        var before = room.LastActivityAt;
        await manager.UpdateTeacherSessionAsync(room.RoomId, "teacher-1");

        Assert.Equal("teacher-1", room.TeacherSessionId);
        Assert.True(room.LastActivityAt >= before);
    }

    [Fact]
    public async Task AddStudentAsync_RejectsDuplicateActiveConnection()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();

        await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            manager.AddStudentAsync(room.RoomId, "conn-1", "Alice Again").AsTask());
        Assert.Single(room.Participants);
    }

    [Fact]
    public async Task AddStudentAsync_RebindsExistingSeatForSameSignedInAccount()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        room.Settings.MaxStudents = 1;

        var first = await manager.AddStudentAsync(room.RoomId, "conn-1", "Ada", accountId: "acct-ada");
        var originalToken = first.StudentSessionToken;
        var rebound = await manager.AddStudentAsync(room.RoomId, "conn-2", "Ada", accountId: "acct-ada");

        Assert.Same(first, rebound);
        Assert.Single(room.Participants);
        Assert.Equal("conn-2", rebound.ConnectionId);
        Assert.NotEqual(originalToken, rebound.StudentSessionToken);
        Assert.Null(await manager.ResumeStudentAsync(room.RoomId, originalToken, "conn-1", accountId: "acct-ada"));
        Assert.Null((await manager.FindStudentByConnectionIdAsync("conn-1")).Student);
        Assert.Same(rebound, (await manager.FindStudentByConnectionIdAsync("conn-2")).Student);
    }

    [Fact]
    public async Task RemoveRoomAsync_ClearsConnectionIndex()
    {
        var tokens = new FakeTokenGenerator { RoomId = "room-1", JoinToken = "TOKEN1" };
        var manager = new InMemoryRoomStateManager(tokens);
        var room = await manager.CreateRoomAsync();
        await manager.AddStudentAsync(room.RoomId, "conn-1", "Alice");

        Assert.True(await manager.RemoveRoomAsync(room.RoomId));
        var (foundRoom, foundStudent) = await manager.FindStudentByConnectionIdAsync("conn-1");
        Assert.Null(foundRoom);
        Assert.Null(foundStudent);
    }

    [Fact]
    public void TouchActivity_ThrottlesFrequentDrawingBumps()
    {
        var start = new DateTime(2026, 12, 14, 10, 0, 0, DateTimeKind.Utc);
        var room = new WhitePad.Server.Models.Room { RoomId = "r1", LastActivityAt = start };

        room.TouchActivity(start.AddSeconds(10));
        Assert.Equal(start, room.LastActivityAt);

        var later = start.AddMinutes(1);
        room.TouchActivity(later);
        Assert.Equal(later, room.LastActivityAt);
    }
}
