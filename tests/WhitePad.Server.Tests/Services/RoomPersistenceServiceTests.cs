using Microsoft.Extensions.Logging.Abstractions;
using WhitePad.Server.Hubs;
using WhitePad.Server.Models.Messages;
using WhitePad.Server.Services;
using WhitePad.Server.Tests.Hubs;

namespace WhitePad.Server.Tests.Services;

// A "restart" here is: save with one harness (server), then restore into a
// fresh harness, the way a new server process starts from the saved file.
public sealed class RoomPersistenceServiceTests : IDisposable
{
    private readonly string _directory = Path.Combine(Path.GetTempPath(), "whitepad-tests-" + Guid.NewGuid().ToString("N"));
    private string StatePath => Path.Combine(_directory, "rooms.json");

    public void Dispose()
    {
        if (Directory.Exists(_directory)) Directory.Delete(_directory, recursive: true);
    }

    private RoomPersistenceService CreateService(WhiteboardHubHarness harness) =>
        new(
            harness.State,
            new RoomStore(StatePath, NullLogger<RoomStore>.Instance),
            harness.HubContext,
            harness.Configuration,
            NullLogger<RoomPersistenceService>.Instance);

    private async Task<WhiteboardHubHarness> RestartAsync(Dictionary<string, string?>? config = null)
    {
        var restarted = new WhiteboardHubHarness(config);
        await CreateService(restarted).RestoreAsync();
        return restarted;
    }

    [Fact]
    public async Task RoomsComeBackAfterARestart_WithStudentsOfflineAndSettingsKept()
    {
        var before = new WhiteboardHubHarness();
        var room = await before.State.CreateRoomAsync();
        var student = await before.State.AddStudentAsync(room.RoomId, "alice-conn", "Alice");
        student.IsLocked = true;
        student.ConfidenceLevel = "green";
        room.CurrentQuestion = "What is 7 x 8?";
        room.Settings.IsLocked = true;
        await CreateService(before).SaveIfChangedAsync();

        var after = await RestartAsync();

        var restored = await after.State.GetRoomAsync(room.RoomId);
        Assert.NotNull(restored);
        Assert.Equal("What is 7 x 8?", restored!.CurrentQuestion);
        Assert.True(restored.Settings.IsLocked);
        Assert.Null(restored.TeacherSessionId);
        var restoredStudent = Assert.Single(restored.Participants);
        Assert.Equal("Alice", restoredStudent.DisplayName);
        Assert.True(restoredStudent.IsLocked);
        Assert.Equal("green", restoredStudent.ConfidenceLevel);
        Assert.False(restoredStudent.IsConnected);
        Assert.Equal(string.Empty, restoredStudent.ConnectionId);
        Assert.NotNull(restoredStudent.DisconnectedAt);
    }

    [Fact]
    public async Task AfterARestart_TheTeacherRejoinsAndStudentsResumeWithTheirTokens()
    {
        var before = new WhiteboardHubHarness();
        var created = await before.CreateHub("teacher-conn").CreateRoom("Maths");
        var joined = await before.CreateHub("alice-conn").JoinRoomAsStudent(created.RoomId, created.JoinToken, "Alice");
        await CreateService(before).SaveIfChangedAsync();

        var after = await RestartAsync();

        await after.CreateHub("teacher-conn-2").JoinRoomAsTeacher(created.RoomId, created.TeacherToken);
        var resumed = await after.CreateHub("alice-conn-2")
            .ResumeStudentSession(created.RoomId, created.JoinToken, joined.StudentSessionToken!);

        Assert.True(resumed.Success, resumed.Error);
        Assert.Equal(joined.StudentId, resumed.StudentId);
        var student = Assert.Single((await after.State.GetRoomAsync(created.RoomId))!.Participants);
        Assert.True(student.IsConnected);
        Assert.Equal("alice-conn-2", student.ConnectionId);
        // The teacher is told Alice is back, and asks for boards to be replayed.
        Assert.Contains(after.Clients.Invocations, i =>
            i.Method == nameof(IWhiteboardClient.ParticipantJoined) &&
            ((ParticipantJoined)i.Payload!).StudentId == joined.StudentId &&
            ((ParticipantJoined)i.Payload!).IsConnected);
    }

    [Fact]
    public async Task ExpiredRoomsAreNotRestored()
    {
        var before = new WhiteboardHubHarness();
        var stale = await before.State.CreateRoomAsync();
        stale.LastActivityAt = DateTime.UtcNow.AddHours(-13); // past the 12h default
        var fresh = await before.State.CreateRoomAsync();
        await CreateService(before).SaveIfChangedAsync();

        var after = await RestartAsync();

        Assert.Null(await after.State.GetRoomAsync(stale.RoomId));
        Assert.NotNull(await after.State.GetRoomAsync(fresh.RoomId));
    }

    [Fact]
    public async Task StudentsWhoDoNotComeBackAreRemovedAfterTheRestoreGracePeriod()
    {
        var before = new WhiteboardHubHarness();
        var room = await before.State.CreateRoomAsync();
        var alice = await before.State.AddStudentAsync(room.RoomId, "alice-conn", "Alice");
        var bob = await before.State.AddStudentAsync(room.RoomId, "bob-conn", "Bob");
        await CreateService(before).SaveIfChangedAsync();

        var after = new WhiteboardHubHarness();
        var service = CreateService(after);
        await service.RestoreAsync();
        await after.CreateHub("alice-conn-2")
            .ResumeStudentSession(room.RoomId, room.JoinToken, alice.StudentSessionToken);

        await service.RemoveRestoredStudentsWhoDidNotReturnAsync();

        var remaining = Assert.Single((await after.State.GetRoomAsync(room.RoomId))!.Participants);
        Assert.Equal(alice.StudentId, remaining.StudentId);
        var left = Assert.Single(after.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.ParticipantLeft));
        Assert.Equal($"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}", left.Target);
        Assert.Equal(bob.StudentId, ((ParticipantLeft)left.Payload!).StudentId);
    }

    [Fact]
    public async Task OnlyWritesWhenSomethingChanged()
    {
        var harness = new WhiteboardHubHarness();
        var service = CreateService(harness);
        var room = await harness.State.CreateRoomAsync();
        await service.SaveIfChangedAsync();
        Assert.True(File.Exists(StatePath));

        File.Delete(StatePath);
        await service.SaveIfChangedAsync();
        Assert.False(File.Exists(StatePath)); // nothing changed, nothing written

        room.CurrentQuestion = "New question";
        await service.SaveIfChangedAsync();
        Assert.True(File.Exists(StatePath));
    }

    [Fact]
    public async Task AnUnreadableFileIsSetAsideAndTheServerStartsEmpty()
    {
        Directory.CreateDirectory(_directory);
        await File.WriteAllTextAsync(StatePath, "{ not json");

        var after = await RestartAsync();

        Assert.Empty(await after.State.GetAllRoomsAsync());
        Assert.True(File.Exists(StatePath + ".bad"));
    }

    [Fact]
    public void AFileSavedByAnOlderVersionStillLoads()
    {
        // 0.7.0 and earlier saved WaitingRoomEnabled/WaitingRoomUnlocked on each room.
        Directory.CreateDirectory(_directory);
        var now = DateTime.UtcNow.ToString("O");
        File.WriteAllText(StatePath, $$"""
            {"Rooms":[{"RoomId":"room-old","RoomName":"Maths","JoinToken":"J","TeacherToken":"T",
              "Participants":[],"Settings":{"IsLocked":true,"IsFrozen":false,"MaxStudents":28},
              "CreatedAt":"{{now}}","LastActivityAt":"{{now}}","StudentCounter":0,
              "WaitingRoomEnabled":false,"WaitingRoomUnlocked":true,"CurrentQuestion":null}]}
            """);

        var rooms = new RoomStore(StatePath, NullLogger<RoomStore>.Instance).Load();

        var room = Assert.Single(rooms);
        Assert.Equal("room-old", room.RoomId);
        Assert.True(room.Settings.IsLocked);
        Assert.False(File.Exists(StatePath + ".bad"));
    }

    [Fact]
    public async Task NoFileMeansNoRooms()
    {
        var after = await RestartAsync();
        Assert.Empty(await after.State.GetAllRoomsAsync());
    }

    [Fact]
    public async Task TheSavedFileIsOnlyReadableByTheServer()
    {
        if (OperatingSystem.IsWindows()) return;

        var harness = new WhiteboardHubHarness();
        await harness.State.CreateRoomAsync();
        await CreateService(harness).SaveIfChangedAsync();

        var mode = File.GetUnixFileMode(StatePath);
        Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, mode);
    }
}
