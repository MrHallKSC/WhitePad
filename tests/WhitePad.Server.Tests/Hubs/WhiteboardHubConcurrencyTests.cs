using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// Room.Participants is a plain List. These drive many hub calls at once to make
// sure no hub method enumerates or changes it outside the room lock (which
// throws "Collection was modified" or corrupts the list).
public class WhiteboardHubConcurrencyTests
{
    private const int Rounds = 300;

    [Fact]
    public async Task TeacherBulkActions_WhileStudentsJoinAndGetKicked_DoNotThrow()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");

        var students = Enumerable.Range(0, Rounds).Select(i => Task.Run(async () =>
        {
            var response = await harness.CreateHub($"student-{i}")
                .JoinRoomAsStudent(room.RoomId, room.JoinToken, $"Student {i}");
            if (response.Success)
            {
                await harness.CreateHub("teacher-conn").KickStudent(room.RoomId, response.StudentId!);
            }
        }));

        var teacher = Enumerable.Range(0, Rounds).Select(i => Task.Run(async () =>
        {
            var hub = harness.CreateHub("teacher-conn");
            await hub.LockAllStudents(room.RoomId);
            await hub.ClearAllBoards(room.RoomId);
            await hub.SetQuestion(room.RoomId, $"Question {i}");
            await hub.UnlockAllStudents(room.RoomId);
        }));

        await Task.WhenAll(students.Concat(teacher));

        Assert.Empty(room.Participants);
    }

    [Fact]
    public async Task StudentsRacingForTheLastPlaces_NeverOverfillTheRoom()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        room.Settings.MaxStudents = 5;

        var responses = await Task.WhenAll(Enumerable.Range(0, 50).Select(i => Task.Run(() =>
            harness.CreateHub($"student-{i}").JoinRoomAsStudent(room.RoomId, room.JoinToken, $"Student {i}"))));

        Assert.Equal(5, responses.Count(r => r.Success));
        Assert.All(responses.Where(r => !r.Success), r => Assert.Contains("full", r.Error));
        Assert.Equal(5, room.Participants.Count);
    }

    [Fact]
    public async Task StudentMessages_WhileOthersJoinAndLeave_AreAllAttributed()
    {
        var harness = new WhiteboardHubHarness();
        var room = await harness.State.CreateRoomAsync();
        await harness.State.UpdateTeacherSessionAsync(room.RoomId, "teacher-conn");
        var drawer = await harness.State.AddStudentAsync(room.RoomId, "drawer-conn");

        var churn = Enumerable.Range(0, Rounds).Select(i => Task.Run(async () =>
        {
            var response = await harness.CreateHub($"student-{i}")
                .JoinRoomAsStudent(room.RoomId, room.JoinToken, $"Student {i}");
            if (response.Success)
            {
                await harness.CreateHub("teacher-conn").KickStudent(room.RoomId, response.StudentId!);
            }
        }));

        var strokes = Enumerable.Range(0, Rounds).Select(i => Task.Run(() =>
            harness.CreateHub("drawer-conn").SendStrokeBatch(new Models.StrokeBatch { StrokeId = $"stroke-{i}" })));

        await Task.WhenAll(churn.Concat(strokes));

        var received = harness.Clients.Invocations.ToList()
            .Where(i => i.Method == nameof(Server.Hubs.IWhiteboardClient.ReceiveStrokeBatch))
            .Select(i => (Models.StrokeBatch)i.Payload!)
            .ToList();
        Assert.Equal(Rounds, received.Count);
        Assert.All(received, batch => Assert.Equal(drawer.StudentId, batch.StudentId));
    }
}
