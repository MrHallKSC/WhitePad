using WhitePad.Server.Hubs;
using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// Stage 5: typed answers, switching between drawing and typing, and "Pens
// down" (freezing the room).
public class TextModeAndFreezeTests
{
    private static string TeacherTarget(string roomId) => $"Group:{WhiteboardHubHarness.TeacherGroup(roomId)}";
    private static string StudentsTarget(string roomId) => $"Group:{WhiteboardHubHarness.StudentsGroup(roomId)}";

    private static async Task<(WhiteboardHubHarness Harness, string RoomId, WhiteboardHub Teacher, WhiteboardHub Student, string StudentId)> RoomWithStudentAsync()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var student = harness.CreateHub("student-conn");
        var joined = await student.JoinRoomAsStudent(room.RoomId, harness.Tokens.JoinToken, "Alice");
        harness.Clients.Invocations.Clear();
        return (harness, room.RoomId, harness.CreateHub("teacher-conn"), student, joined.StudentId!);
    }

    [Fact]
    public async Task SendText_GoesToTheTeacherOnly_WithTheServersStudentId()
    {
        var (harness, roomId, _, student, studentId) = await RoomWithStudentAsync();

        await student.SendText("x = 4");

        var sent = Assert.Single(harness.Clients.Invocations);
        Assert.Equal(TeacherTarget(roomId), sent.Target);
        Assert.Equal(nameof(IWhiteboardClient.ReceiveText), sent.Method);
        var update = Assert.IsType<TextUpdate>(sent.Payload);
        Assert.Equal(studentId, update.StudentId);
        Assert.Equal("x = 4", update.Text);
    }

    [Fact]
    public async Task SendText_IsCutToTheLongestAnswer_AndNullIsEmpty()
    {
        var (harness, _, _, student, _) = await RoomWithStudentAsync();

        await student.SendText(new string('a', WhiteboardHub.MaxTextLength + 50));
        await student.SendText(null);

        var updates = harness.Clients.Invocations.Select(i => Assert.IsType<TextUpdate>(i.Payload)).ToList();
        Assert.Equal(WhiteboardHub.MaxTextLength, updates[0].Text.Length);
        Assert.Equal("", updates[1].Text);
    }

    [Fact]
    public async Task SendText_FromSomeoneNotInARoom_IsIgnored()
    {
        var harness = new WhiteboardHubHarness();

        await harness.CreateHub("stranger").SendText("hello");

        Assert.Empty(harness.Clients.Invocations);
    }

    [Fact]
    public async Task SetInputMode_IsRememberedAndSentToTheTeacher()
    {
        var (harness, roomId, _, student, studentId) = await RoomWithStudentAsync();

        await student.SetInputMode("type");

        var sent = Assert.Single(harness.Clients.Invocations);
        Assert.Equal(TeacherTarget(roomId), sent.Target);
        var message = Assert.IsType<StudentInputModeChanged>(sent.Payload);
        Assert.Equal(studentId, message.StudentId);
        Assert.Equal("type", message.InputMode);

        // A teacher who joins later sees the mode straight away.
        var room = (await harness.State.GetRoomAsync(roomId))!;
        Assert.Equal("type", room.FindParticipant(s => s.StudentId == studentId)!.InputMode);
    }

    [Fact]
    public async Task SetInputMode_RefusesUnknownModes()
    {
        var (harness, roomId, _, student, studentId) = await RoomWithStudentAsync();

        await student.SetInputMode("sing");

        Assert.Empty(harness.Clients.Invocations);
        var room = (await harness.State.GetRoomAsync(roomId))!;
        Assert.Equal("draw", room.FindParticipant(s => s.StudentId == studentId)!.InputMode);
    }

    [Fact]
    public async Task SetFreeze_TellsStudentsAndTeacher_AndLateJoinersStartFrozen()
    {
        var (harness, roomId, teacher, _, _) = await RoomWithStudentAsync();

        await teacher.SetFreeze(roomId, true, 0);

        Assert.Contains(harness.Clients.Invocations, i => i.Target == StudentsTarget(roomId)
            && i.Method == nameof(IWhiteboardClient.RoomFrozen) && ((RoomFrozen)i.Payload!).IsFrozen);
        Assert.Contains(harness.Clients.Invocations, i => i.Target == TeacherTarget(roomId)
            && i.Method == nameof(IWhiteboardClient.RoomFrozen));

        var late = await harness.CreateHub("late-conn").JoinRoomAsStudent(roomId, harness.Tokens.JoinToken, "Bob");
        Assert.True(late.RoomSettings!.IsFrozen);

        await teacher.SetFreeze(roomId, false, 0);
        var room = (await harness.State.GetRoomAsync(roomId))!;
        Assert.False(room.Settings.IsFrozen);
    }

    [Fact]
    public async Task SetFreeze_OnlyFromTheRoomsTeacher()
    {
        var (harness, roomId, _, student, _) = await RoomWithStudentAsync();

        await student.SetFreeze(roomId, true, 0);

        Assert.Empty(harness.Clients.Invocations);
        Assert.False((await harness.State.GetRoomAsync(roomId))!.Settings.IsFrozen);
    }

    [Fact]
    public async Task TeacherRejoining_IsToldWhetherTheRoomIsFrozen()
    {
        var (harness, roomId, teacher, _, _) = await RoomWithStudentAsync();
        await teacher.SetFreeze(roomId, true, 0);
        harness.Clients.Invocations.Clear();

        await harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(roomId, harness.Tokens.TeacherToken);

        var frozen = Assert.Single(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.RoomFrozen));
        Assert.Equal("Caller", frozen.Target);
        Assert.True(((RoomFrozen)frozen.Payload!).IsFrozen);
    }

    [Fact]
    public async Task SetFreeze_WithCountdown_SendsIt_AndLateJoinersAndTeachersGetTheTimeLeft()
    {
        var (harness, roomId, teacher, _, _) = await RoomWithStudentAsync();

        await teacher.SetFreeze(roomId, true, 10);

        var sent = Assert.Single(harness.Clients.Invocations, i => i.Target == StudentsTarget(roomId)
            && i.Method == nameof(IWhiteboardClient.RoomFrozen));
        Assert.True(((RoomFrozen)sent.Payload!).IsFrozen);
        Assert.Equal(10, ((RoomFrozen)sent.Payload!).CountdownSeconds);

        var late = await harness.CreateHub("late-conn").JoinRoomAsStudent(roomId, harness.Tokens.JoinToken, "Bob");
        Assert.True(late.RoomSettings!.IsFrozen);
        Assert.InRange(late.FreezeCountdownSeconds, 9, 10);

        harness.Clients.Invocations.Clear();
        await harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(roomId, harness.Tokens.TeacherToken);
        var told = Assert.Single(harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.RoomFrozen));
        Assert.InRange(((RoomFrozen)told.Payload!).CountdownSeconds, 9, 10);
    }

    [Theory]
    [InlineData(-5, 0)]
    [InlineData(300, 300)]
    [InlineData(6000, 600)]
    public async Task SetFreeze_CountdownIsKeptBetweenZeroAndTenMinutes(int asked, int expected)
    {
        var (harness, roomId, teacher, _, _) = await RoomWithStudentAsync();

        await teacher.SetFreeze(roomId, true, asked);

        var sent = Assert.Single(harness.Clients.Invocations, i => i.Target == StudentsTarget(roomId)
            && i.Method == nameof(IWhiteboardClient.RoomFrozen));
        Assert.Equal(expected, ((RoomFrozen)sent.Payload!).CountdownSeconds);
    }

    [Fact]
    public async Task PensUp_CancelsACountdown()
    {
        var (harness, roomId, teacher, _, _) = await RoomWithStudentAsync();
        await teacher.SetFreeze(roomId, true, 10);

        await teacher.SetFreeze(roomId, false, 10);

        var room = (await harness.State.GetRoomAsync(roomId))!;
        Assert.False(room.Settings.IsFrozen);
        Assert.Null(room.Settings.FreezeCountdownEndsAt);
        Assert.Equal(0, room.Settings.FreezeCountdownSecondsLeft(DateTime.UtcNow));
        var last = harness.Clients.Invocations.Last(i => i.Target == StudentsTarget(roomId));
        Assert.Equal(0, ((RoomFrozen)last.Payload!).CountdownSeconds);
    }

    [Fact]
    public void CountdownSecondsLeft_RoundsUp_AndIsZeroOnceItHasEnded()
    {
        var now = new DateTime(2026, 12, 13, 9, 0, 0, DateTimeKind.Utc);
        var settings = new RoomSettings { IsFrozen = true, FreezeCountdownEndsAt = now.AddSeconds(4.2) };

        Assert.Equal(5, settings.FreezeCountdownSecondsLeft(now));
        Assert.Equal(0, settings.FreezeCountdownSecondsLeft(now.AddSeconds(5)));
        settings.IsFrozen = false;
        Assert.Equal(0, settings.FreezeCountdownSecondsLeft(now));
    }
}
