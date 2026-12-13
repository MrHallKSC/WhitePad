using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Hubs;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Tests.Hubs;

// UpdateQuestion: the question and picture on students' boards, and "Next
// question" (startFresh), which clears the boards and resets the class.
public class QuestionAndPictureTests
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

    private static string TeacherTarget(string roomId) => $"Group:{WhiteboardHubHarness.TeacherGroup(roomId)}";
    private static string StudentsTarget(string roomId) => $"Group:{WhiteboardHubHarness.StudentsGroup(roomId)}";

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
    public async Task UpdateQuestion_SendsTheQuestionAndPictureToEveryone()
    {
        var c = await ClassroomAsync();
        var picture = c.Harness.Pictures.Add(c.RoomId, Png, keepId: null)!;

        await c.Teacher.UpdateQuestion(c.RoomId, "  Label the cell  ", picture.Id, startFresh: false);

        foreach (var target in new[] { TeacherTarget(c.RoomId), StudentsTarget(c.RoomId) })
        {
            var sent = (QuestionChanged)Assert.Single(c.Harness.Clients.Invocations,
                i => i.Target == target && i.Method == nameof(IWhiteboardClient.QuestionChanged)).Payload!;
            Assert.Equal("Label the cell", sent.Question);
            Assert.Equal(picture.Id, sent.PictureId);
        }

        // Students who join later get it too.
        var late = await c.Harness.CreateHub("bob-conn").JoinRoomAsStudent(c.RoomId, c.Harness.Tokens.JoinToken, "Bob");
        Assert.Equal("Label the cell", late.CurrentQuestion);
        Assert.Equal(picture.Id, late.CurrentPictureId);

        // And a teacher who refreshes.
        c.Harness.Clients.Invocations.Clear();
        await c.Harness.CreateHub("teacher-conn-2").JoinRoomAsTeacher(c.RoomId, c.Harness.Tokens.TeacherToken);
        var told = (QuestionChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Method == nameof(IWhiteboardClient.QuestionChanged)).Payload!;
        Assert.Equal(picture.Id, told.PictureId);
    }

    [Fact]
    public async Task UpdateQuestion_RefusesAnotherRoomsPicture()
    {
        var c = await ClassroomAsync();
        var other = c.Harness.Pictures.Add("another-room", Png, keepId: null)!;

        await Assert.ThrowsAsync<HubException>(() => c.Teacher.UpdateQuestion(c.RoomId, "Q", other.Id, false));
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.QuestionChanged));
    }

    [Fact]
    public async Task UpdateQuestion_OnlyFromTheTeacher()
    {
        var c = await ClassroomAsync();

        await c.Alice.UpdateQuestion(c.RoomId, "Hacked", null, startFresh: true);

        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.QuestionChanged));
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.BoardCleared));
    }

    [Fact]
    public async Task ChangingThePicture_DeletesTheOldOne()
    {
        var c = await ClassroomAsync();
        var first = c.Harness.Pictures.Add(c.RoomId, Png, keepId: null)!;
        await c.Teacher.UpdateQuestion(c.RoomId, null, first.Id, false);
        var second = c.Harness.Pictures.Add(c.RoomId, Png, keepId: first.Id)!;
        Assert.NotNull(c.Harness.Pictures.Get(first.Id));

        await c.Teacher.UpdateQuestion(c.RoomId, null, second.Id, false);
        Assert.Null(c.Harness.Pictures.Get(first.Id));

        await c.Teacher.UpdateQuestion(c.RoomId, null, null, false);
        Assert.Null(c.Harness.Pictures.Get(second.Id));
    }

    [Fact]
    public async Task SameQuestionAgain_KeepsAnswered_ANewQuestionResetsIt()
    {
        var c = await ClassroomAsync();
        await c.Teacher.UpdateQuestion(c.RoomId, "What is 7 x 8?", null, false);
        await c.Alice.SetAnswered(true);
        c.Harness.Clients.Invocations.Clear();

        await c.Teacher.UpdateQuestion(c.RoomId, "What is 7 x 8?", null, false);
        Assert.DoesNotContain(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.AnsweredChanged));

        await c.Teacher.UpdateQuestion(c.RoomId, "What is 7 x 9?", null, false);
        var reset = (AnsweredChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Method == nameof(IWhiteboardClient.AnsweredChanged)).Payload!;
        Assert.False(reset.HasAnswered);

        await c.Alice.SetAnswered(true);
        c.Harness.Clients.Invocations.Clear();
        await c.Teacher.UpdateQuestion(c.RoomId, "What is 7 x 9?", null, startFresh: true);
        Assert.Contains(c.Harness.Clients.Invocations, i => i.Method == nameof(IWhiteboardClient.AnsweredChanged));
        var toStudents = (QuestionChanged)Assert.Single(c.Harness.Clients.Invocations,
            i => i.Method == nameof(IWhiteboardClient.QuestionChanged) && i.Target == StudentsTarget(c.RoomId)).Payload!;
        Assert.True(toStudents.StartFresh);
    }

    [Fact]
    public async Task NextQuestion_ClearsBoards_ResetsConfidence_EndsSpotlightAndPensDown()
    {
        var c = await ClassroomAsync();
        await c.Alice.SetConfidence("red");
        await c.Alice.SetAnswered(true);
        await c.Teacher.SetSpotlight(c.RoomId, c.AliceId, false);
        await c.Teacher.SetFreeze(c.RoomId, true, 0);
        c.Harness.Clients.Invocations.Clear();

        await c.Teacher.UpdateQuestion(c.RoomId, "Next one", null, startFresh: true);

        var invocations = c.Harness.Clients.Invocations;
        Assert.Contains(invocations, i => i.Target == "Client:alice-conn" && i.Method == nameof(IWhiteboardClient.BoardCleared));
        Assert.Contains(invocations, i => i.Target == TeacherTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.BoardCleared));

        // Confidence goes back to none on the student's device and the teacher's tile.
        foreach (var target in new[] { "Client:alice-conn", TeacherTarget(c.RoomId) })
        {
            var confidence = (ConfidenceChanged)Assert.Single(invocations,
                i => i.Target == target && i.Method == nameof(IWhiteboardClient.ConfidenceChanged)).Payload!;
            Assert.Equal("none", confidence.ConfidenceLevel);
        }

        var spotlight = (SpotlightChanged)Assert.Single(invocations,
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.SpotlightChanged)).Payload!;
        Assert.Null(spotlight.StudentId);

        var frozen = (RoomFrozen)Assert.Single(invocations,
            i => i.Target == StudentsTarget(c.RoomId) && i.Method == nameof(IWhiteboardClient.RoomFrozen)).Payload!;
        Assert.False(frozen.IsFrozen);

        Assert.Contains(invocations, i => i.Method == nameof(IWhiteboardClient.AnsweredChanged)
            && ((AnsweredChanged)i.Payload!).HasAnswered == false);

        var room = (await c.Harness.State.GetRoomAsync(c.RoomId))!;
        Assert.Equal("none", room.FindParticipant(s => s.StudentId == c.AliceId)!.ConfidenceLevel);
        Assert.False(room.Settings.IsFrozen);
        Assert.Null(room.SpotlightStudentId);
    }

    [Fact]
    public async Task NextQuestion_LeavesLocksAlone()
    {
        var c = await ClassroomAsync();
        await c.Teacher.LockAllStudents(c.RoomId);

        await c.Teacher.UpdateQuestion(c.RoomId, "Next one", null, startFresh: true);

        var room = (await c.Harness.State.GetRoomAsync(c.RoomId))!;
        Assert.True(room.Settings.IsLocked);
        Assert.True(room.FindParticipant(s => s.StudentId == c.AliceId)!.IsLocked);
    }
}
