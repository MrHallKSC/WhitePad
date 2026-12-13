using WhitePad.Server.Hubs;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// SetBoardAspect: the shape of a student's board, so the teacher sees it as the
// student does (and students see it right when it is shown to the class).
public class BoardAspectTests
{
    private static string TeacherTarget(string roomId) => $"Group:{WhiteboardHubHarness.TeacherGroup(roomId)}";

    private sealed record Classroom(WhiteboardHubHarness Harness, string RoomId, WhiteboardHub Teacher, WhiteboardHub Alice, string AliceId);

    private static async Task<Classroom> ClassroomAsync()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var alice = harness.CreateHub("alice-conn");
        var aliceId = (await alice.JoinRoomAsStudent(room.RoomId, harness.Tokens.JoinToken, "Alice")).StudentId!;
        harness.Clients.Invocations.Clear();
        return new Classroom(harness, room.RoomId, harness.CreateHub("teacher-conn"), alice, aliceId);
    }

    [Fact]
    public async Task SetBoardAspect_TellsTheTeacher_AndIsKeptForATeacherWhoRefreshes()
    {
        var c = await ClassroomAsync();

        await c.Alice.SetBoardAspect(1.4390243902);

        var sent = (BoardAspectChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == TeacherTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.BoardAspectChanged)).Payload!;
        Assert.Equal(c.AliceId, sent.StudentId);
        Assert.Equal(1.439, sent.Aspect);

        c.Harness.Clients.Invocations.Clear();
        await c.Harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(c.RoomId, c.Harness.Tokens.TeacherToken);
        var joined = (ParticipantJoined)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Method == nameof(IWhiteboardClient.ParticipantJoined)).Payload!;
        Assert.Equal(1.439, joined.BoardAspect);
    }

    [Theory]
    [InlineData(0.1)]
    [InlineData(5.0)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    public async Task SetBoardAspect_IgnoresImpossibleShapes(double aspect)
    {
        var c = await ClassroomAsync();
        await c.Alice.SetBoardAspect(aspect);
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.BoardAspectChanged));
    }

    [Fact]
    public async Task SetBoardAspect_SendsNothingWhenUnchanged()
    {
        var c = await ClassroomAsync();
        await c.Alice.SetBoardAspect(0.75);
        await c.Alice.SetBoardAspect(0.75);
        Assert.Single(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.BoardAspectChanged));
    }

    [Fact]
    public async Task ShownBoard_CarriesItsShape_AndChangesReachTheClass()
    {
        var c = await ClassroomAsync();
        await c.Harness.CreateHub("bob-conn").JoinRoomAsStudent(c.RoomId, c.Harness.Tokens.JoinToken, "Bob");
        await c.Alice.SetBoardAspect(1.333);
        c.Harness.Clients.Invocations.Clear();

        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);
        var shown = (SpotlightChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Target == $"Group:{WhiteboardHubHarness.StudentsGroup(c.RoomId)}"
                 && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Equal(1.333, shown.BoardAspect);

        c.Harness.Clients.Invocations.Clear();
        await c.Alice.SetBoardAspect(0.75);
        Assert.Contains(c.Harness.Clients.Invocations,
            i => i.Target.StartsWith("GroupExcept:") && i.Method == nameof(IWhiteboardClient.BoardAspectChanged));
    }
}
