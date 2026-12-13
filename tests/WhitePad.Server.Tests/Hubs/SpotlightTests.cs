using WhitePad.Server.Hubs;
using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// Spotlight: one student's board shown on every student's screen. The server
// keeps no board: it asks that student to replay, and forwards their board
// messages to the other students while it is shown.
public class SpotlightTests
{
    private static string TeacherTarget(string roomId) => $"Group:{WhiteboardHubHarness.TeacherGroup(roomId)}";
    private static string StudentsTarget(string roomId) => $"Group:{WhiteboardHubHarness.StudentsGroup(roomId)}";
    private static string ViewersTarget(string roomId) => $"GroupExcept:{WhiteboardHubHarness.StudentsGroup(roomId)}";

    private sealed record Classroom(
        WhiteboardHubHarness Harness, string RoomId, WhiteboardHub Teacher,
        WhiteboardHub Alice, string AliceId, WhiteboardHub Bob, string BobId);

    private static async Task<Classroom> ClassroomAsync()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var alice = harness.CreateHub("alice-conn");
        var aliceId = (await alice.JoinRoomAsStudent(room.RoomId, harness.Tokens.JoinToken, "Alice")).StudentId!;
        var bob = harness.CreateHub("bob-conn");
        var bobId = (await bob.JoinRoomAsStudent(room.RoomId, harness.Tokens.JoinToken, "Bob")).StudentId!;
        harness.Clients.Invocations.Clear();
        return new Classroom(harness, room.RoomId, harness.CreateHub("teacher-conn"), alice, aliceId, bob, bobId);
    }

    [Fact]
    public async Task Spotlight_TellsEveryone_HidesTheNameFromStudents_AndAsksForAReplay()
    {
        var c = await ClassroomAsync();

        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);

        var toStudents = (SpotlightChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Equal(c.AliceId, toStudents.StudentId);
        Assert.Null(toStudents.DisplayName);
        Assert.False(toStudents.ShowName);

        var toTeacher = (SpotlightChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == TeacherTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Equal("Alice", toTeacher.DisplayName);

        Assert.Contains(c.Harness.Clients.Invocations,
            i => i.Target == "Client:alice-conn" && i.Method == nameof(IWhiteboardClient.ResyncRequested));
    }

    [Fact]
    public async Task Spotlight_WithTheName_SendsItToStudents()
    {
        var c = await ClassroomAsync();

        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, true);

        var toStudents = (SpotlightChanged)c.Harness.Clients.Invocations.Single(
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Equal("Alice", toStudents.DisplayName);
        Assert.True(toStudents.ShowName);
    }

    [Fact]
    public async Task SpotlightedBoard_GoesToTheOtherStudents_OthersDoNot()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);
        c.Harness.Clients.Invocations.Clear();

        await c.Alice.SendStrokeBatch(new StrokeBatch { StrokeId = "s1", Points = [new StrokePoint { X = 0.1, Y = 0.1 }] });
        await c.Alice.SendShape(new Shape { ShapeId = "sh1", Type = "line", Points = [new(), new()] });
        await c.Alice.UndoStroke("s1");
        await c.Alice.SetInputMode("type");
        await c.Alice.SendText("x = 4");
        await c.Alice.ClearBoard();

        var forwarded = c.Harness.Clients.Invocations.Where(i => i.Target == ViewersTarget(c.RoomId)).Select(i => i.Method).ToList();
        Assert.Equal(
            [nameof(IWhiteboardClient.ReceiveStrokeBatch), nameof(IWhiteboardClient.ReceiveShape), nameof(IWhiteboardClient.StrokeUndone),
             nameof(IWhiteboardClient.StudentInputModeChanged), nameof(IWhiteboardClient.ReceiveText), nameof(IWhiteboardClient.BoardCleared)],
            forwarded);

        c.Harness.Clients.Invocations.Clear();
        await c.Bob.SendStrokeBatch(new StrokeBatch { StrokeId = "b1", Points = [new StrokePoint { X = 0.2, Y = 0.2 }] });
        await c.Bob.SendText("secret");
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Target != TeacherTarget(c.RoomId));
    }

    [Fact]
    public async Task TeacherClearingTheSpotlightedBoard_ClearsItForTheClass()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);
        c.Harness.Clients.Invocations.Clear();

        await c.Teacher.ClearStudentBoard(c.RoomId, c.AliceId);
        await c.Teacher.ClearAllBoards(c.RoomId);

        Assert.Equal(2, c.Harness.Clients.Invocations.Count(
            i => i.Target == ViewersTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.BoardCleared)));
    }

    [Fact]
    public async Task EndingTheSpotlight_StopsForwarding()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);

        await c.Teacher.SetSpotlight(c.RoomId, null, false);
        var ended = (SpotlightChanged)c.Harness.Clients.Invocations.Last(
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Null(ended.StudentId);

        c.Harness.Clients.Invocations.Clear();
        await c.Alice.SendText("x = 4");
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Target == ViewersTarget(c.RoomId));
    }

    [Fact]
    public async Task OnlyTheRoomsTeacher_CanSpotlight_AndOnlyStudentsInTheRoom()
    {
        var c = await ClassroomAsync();

        await c.Bob.SetSpotlight(c.RoomId, c.AliceId, true);
        await c.Teacher.SetSpotlight(c.RoomId, "nobody", true);

        Assert.Empty(c.Harness.Clients.Invocations);
        Assert.Null((await c.Harness.State.GetRoomAsync(c.RoomId))!.SpotlightStudentId);
    }

    [Fact]
    public async Task LateJoiners_AreToldAboutTheSpotlight_AndCanAskForTheBoard()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, true);
        c.Harness.Clients.Invocations.Clear();

        var carol = c.Harness.CreateHub("carol-conn");
        var joined = await carol.JoinRoomAsStudent(c.RoomId, c.Harness.Tokens.JoinToken, "Carol");
        Assert.Equal(c.AliceId, joined.Spotlight!.StudentId);
        Assert.Equal("Alice", joined.Spotlight.DisplayName);

        await carol.RequestSpotlightBoard();
        Assert.Contains(c.Harness.Clients.Invocations,
            i => i.Target == "Client:alice-conn" && i.Method == nameof(IWhiteboardClient.ResyncRequested));

        // The spotlighted student asking does nothing.
        c.Harness.Clients.Invocations.Clear();
        await c.Alice.RequestSpotlightBoard();
        Assert.Empty(c.Harness.Clients.Invocations);
    }

    [Fact]
    public async Task NoSpotlight_JoinResponseHasNone_AndAskingDoesNothing()
    {
        var c = await ClassroomAsync();

        var joined = await c.Harness.CreateHub("carol-conn").JoinRoomAsStudent(c.RoomId, c.Harness.Tokens.JoinToken, "Carol");
        Assert.Null(joined.Spotlight);

        c.Harness.Clients.Invocations.Clear();
        await c.Bob.RequestSpotlightBoard();
        Assert.Empty(c.Harness.Clients.Invocations);
    }

    [Fact]
    public async Task KickingTheSpotlightedStudent_EndsTheSpotlight()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);
        c.Harness.Clients.Invocations.Clear();

        await c.Teacher.KickStudent(c.RoomId, c.AliceId);

        Assert.Null((await c.Harness.State.GetRoomAsync(c.RoomId))!.SpotlightStudentId);
        var ended = (SpotlightChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Null(ended.StudentId);
    }

    [Fact]
    public async Task TeacherRejoining_IsToldTheSpotlight()
    {
        var c = await ClassroomAsync();
        await c.Teacher.SetSpotlight(c.RoomId, c.BobId, true);
        c.Harness.Clients.Invocations.Clear();

        await c.Harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(c.RoomId, c.Harness.Tokens.TeacherToken);

        var told = (SpotlightChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == "Caller" && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Equal(c.BobId, told.StudentId);
        Assert.True(told.ShowName);
    }
}
