using WhitePad.Server.Hubs;
using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// Tier 3: behavioural completeness — student self-service actions, teacher
// per-student actions, and disconnect handling.
public class WhiteboardHubLifecycleTests
{
    // ---------- Student self-service: UndoStroke / ClearBoard / SetAnswered ----------

    [Fact]
    public async Task UndoStroke_HappyPath_BroadcastsWithStudentOwnId()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("student-conn");
        await hub.UndoStroke("stroke-9");

        var inv = Assert.Single(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.StrokeUndone));
        Assert.Equal($"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}", inv.Target);
        var message = (StrokeUndone)inv.Payload!;
        Assert.Equal(student.StudentId, message.StudentId);
        Assert.Equal("stroke-9", message.StrokeId);
    }

    [Fact]
    public async Task UndoStroke_UnknownConnection_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        await harness.State.CreateRoomAsync();

        var ghost = harness.CreateHub("ghost-conn");
        await ghost.UndoStroke("stroke-9");

        Assert.Empty(harness.Clients.Invocations);
    }

    [Fact]
    public async Task ClearBoard_HappyPath_BroadcastsWithStudentOwnId()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("student-conn");
        await hub.ClearBoard();

        var inv = Assert.Single(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.BoardCleared));
        Assert.Equal($"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}", inv.Target);
        Assert.Equal(student.StudentId, ((BoardCleared)inv.Payload!).StudentId);
    }

    [Fact]
    public async Task ClearBoard_UnknownConnection_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        await harness.State.CreateRoomAsync();

        var ghost = harness.CreateHub("ghost-conn");
        await ghost.ClearBoard();

        Assert.Empty(harness.Clients.Invocations);
    }

    [Fact]
    public async Task SetAnswered_HappyPath_UpdatesStateAndBroadcasts()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("student-conn");
        await hub.SetAnswered(true);

        Assert.True(student.HasAnswered);
        var inv = Assert.Single(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.AnsweredChanged));
        Assert.Equal($"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}", inv.Target);
        var message = (AnsweredChanged)inv.Payload!;
        Assert.Equal(student.StudentId, message.StudentId);
        Assert.True(message.HasAnswered);
    }

    [Fact]
    public async Task SetAnswered_UnknownConnection_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        await harness.State.CreateRoomAsync();

        var ghost = harness.CreateHub("ghost-conn");
        await ghost.SetAnswered(true);

        Assert.Empty(harness.Clients.Invocations);
    }

    // ---------- Teacher per-student actions: Lock / Unlock / ClearStudentBoard ----------

    [Fact]
    public async Task LockStudent_FromTeacher_SetsLockAndNotifiesBothSides()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("teacher-conn");
        await hub.LockStudent(room.RoomId, student.StudentId);

        Assert.True(student.IsLocked);
        Assert.Contains(harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.StudentLocked));
        Assert.Contains(harness.Clients.Invocations,
            i => i.Target == "Client:student-conn" && i.Method == nameof(IWhiteboardClient.StudentLocked));
    }

    [Fact]
    public async Task LockAllStudents_StudentWhoJoinsLater_StartsLocked()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        await harness.State.AddStudentAsync(room.RoomId, "early-conn");

        await harness.CreateHub("teacher-conn").LockAllStudents(room.RoomId);
        var response = await harness.CreateHub("late-conn").JoinRoomAsStudent(room.RoomId, room.JoinToken, "Late");

        Assert.True(room.Settings.IsLocked);
        Assert.True(response.Success);
        Assert.True(response.IsLocked);
        var joined = harness.Clients.Invocations.Last(i => i.Method == nameof(IWhiteboardClient.ParticipantJoined));
        Assert.True(((ParticipantJoined)joined.Payload!).IsLocked);
    }

    [Fact]
    public async Task UnlockAllStudents_StudentWhoJoinsLater_StartsUnlocked()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var teacher = harness.CreateHub("teacher-conn");

        await teacher.LockAllStudents(room.RoomId);
        await teacher.UnlockAllStudents(room.RoomId);
        var response = await harness.CreateHub("late-conn").JoinRoomAsStudent(room.RoomId, room.JoinToken, "Late");

        Assert.False(room.Settings.IsLocked);
        Assert.False(response.IsLocked);
    }

    [Fact]
    public async Task ResumeStudentSession_LockedStudent_StaysLocked()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");
        student.IsLocked = true;
        await harness.CreateHub("student-conn").OnDisconnectedAsync(null);

        var resumed = await harness.CreateHub("student-conn-2")
            .ResumeStudentSession(room.RoomId, room.JoinToken, student.StudentSessionToken);

        Assert.True(resumed.IsLocked);
        Assert.True(student.IsLocked);
    }

    [Fact]
    public async Task UnlockStudent_FromTeacher_ClearsLock()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");
        student.IsLocked = true;

        var hub = harness.CreateHub("teacher-conn");
        await hub.UnlockStudent(room.RoomId, student.StudentId);

        Assert.False(student.IsLocked);
    }

    [Fact]
    public async Task LockStudent_StudentNotFound_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");

        var hub = harness.CreateHub("teacher-conn");
        await hub.LockStudent(room.RoomId, "no-such-student");

        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.StudentLocked));
    }

    [Fact]
    public async Task ClearStudentBoard_FromTeacher_NotifiesStudentAndTeacher()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("teacher-conn");
        await hub.ClearStudentBoard(room.RoomId, student.StudentId);

        Assert.Contains(harness.Clients.Invocations,
            i => i.Target == "Client:student-conn" && i.Method == nameof(IWhiteboardClient.BoardCleared));
        Assert.Contains(harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.BoardCleared));
    }

    [Fact]
    public async Task KickStudent_StudentNotFound_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");

        var hub = harness.CreateHub("teacher-conn");
        await hub.KickStudent(room.RoomId, "no-such-student");

        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.Kicked));
        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.ParticipantLeft));
    }

    // ---------- OnDisconnectedAsync ----------

    [Fact]
    public async Task OnDisconnectedAsync_StudentConnection_MarksOfflineAndKeepsBoardDuringGrace()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        var hub = harness.CreateHub("student-conn");
        await hub.OnDisconnectedAsync(null);

        Assert.Contains(room.Participants, s => s.StudentId == student.StudentId);
        Assert.False(student.IsConnected);
        Assert.NotNull(student.DisconnectedAt);
        var changed = Assert.Single(harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.ParticipantConnectionChanged));
        var payload = (ParticipantConnectionChanged)changed.Payload!;
        Assert.Equal(student.StudentId, payload.StudentId);
        Assert.False(payload.IsConnected);
        // The teacher's copy of the board must survive a brief drop.
        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.BoardCleared));
        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.ParticipantLeft));
    }

    [Fact]
    public async Task OnDisconnectedAsync_StudentNotBackWithinGrace_IsRemovedAndTeacherNotifiedAfterHubDisposed()
    {
        var harness = new WhiteboardHubHarness(new Dictionary<string, string?>
        {
            ["Room:StudentDisconnectGraceSeconds"] = "0.05"
        });
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        // SignalR disposes a hub as soon as the call returns. The delayed removal
        // sends through IHubContext, the supported way to send outside a hub call,
        // so it must still work after the hub that scheduled it is gone.
        var hub = harness.CreateHub("student-conn");
        await hub.OnDisconnectedAsync(null);
        hub.Dispose();

        // The student is removed first and the teacher told just after, so wait
        // for both (checking only the removal raced with the send).
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while ((room.Participants.Count > 0
                || !harness.Clients.Invocations.ToList().Any(i => i.Method == nameof(IWhiteboardClient.ParticipantLeft)))
               && DateTime.UtcNow < deadline)
        {
            await Task.Delay(20);
        }

        Assert.Empty(room.Participants);
        var left = Assert.Single(harness.Clients.Invocations.ToList(),
            i => i.Method == nameof(IWhiteboardClient.ParticipantLeft));
        Assert.Equal(student.StudentId, ((ParticipantLeft)left.Payload!).StudentId);
    }

    [Fact]
    public async Task ResumeStudentSession_AfterDisconnect_TellsTeacherStudentIsBackOnline()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        var student = await harness.State.AddStudentAsync(room.RoomId, "student-conn");
        await harness.CreateHub("student-conn").OnDisconnectedAsync(null);

        var resumed = await harness.CreateHub("student-conn-2")
            .ResumeStudentSession(room.RoomId, room.JoinToken, student.StudentSessionToken);

        Assert.True(resumed.Success);
        Assert.Equal(student.StudentId, resumed.StudentId);
        Assert.Equal("student-conn-2", student.ConnectionId);
        var joined = Assert.Single(harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.TeacherGroup(room.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.ParticipantJoined));
        Assert.True(((ParticipantJoined)joined.Payload!).IsConnected);
        Assert.Contains(("student-conn-2", WhiteboardHubHarness.StudentsGroup(room.RoomId)), harness.Groups.Added);
    }

    [Fact]
    public async Task JoinRoomAsTeacher_AsksStudentsToResyncTheirBoards()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        await harness.CreateHub("teacher-conn").JoinRoomAsTeacher(room.RoomId, room.TeacherToken);

        Assert.Single(harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.StudentsGroup(room.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.ResyncRequested));
    }

    [Fact]
    public async Task JoinRoomAsTeacher_Reconnect_MovesTeacherSessionToNewConnection()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();

        await harness.CreateHub("teacher-conn").JoinRoomAsTeacher(room.RoomId, room.TeacherToken);
        await harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(room.RoomId, room.TeacherToken);

        Assert.Equal("teacher-conn-2", room.TeacherSessionId);
        Assert.Contains(("teacher-conn-2", WhiteboardHubHarness.TeacherGroup(room.RoomId)), harness.Groups.Added);
    }

    [Fact]
    public async Task OnDisconnectedAsync_NonStudentConnection_IsNoOp()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.AddStudentAsync(room.RoomId, "student-conn");

        // A teacher (or any non-student) connection disconnecting must not
        // remove participants or broadcast.
        var hub = harness.CreateHub("teacher-conn");
        await hub.OnDisconnectedAsync(null);

        Assert.Single(room.Participants);
        Assert.DoesNotContain(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.ParticipantLeft));
    }
}
