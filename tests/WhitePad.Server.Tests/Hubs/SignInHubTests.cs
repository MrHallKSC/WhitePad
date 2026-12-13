using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;

namespace WhitePad.Server.Tests.Hubs;

// School sign-in (Auth:Mode) in the hub: who may create rooms, whose name a
// student's board shows, and who may open a room's dashboard.
public class SignInHubTests
{
    private static WhiteboardHubHarness Harness(string mode = "Entra", bool anonymousStudents = true, string? staffCode = null) =>
        new(new Dictionary<string, string?>
        {
            ["Auth:Mode"] = mode,
            ["Auth:AllowAnonymousStudents"] = anonymousStudents ? "true" : "false",
            ["Room:StaffCode"] = staffCode,
        });

    internal static ClaimsPrincipal Account(string id, string name, bool teacher = false)
    {
        var claims = new List<Claim> { new("oid", id), new("name", name), new("preferred_username", $"{id}@school.test") };
        if (teacher)
            claims.Add(new Claim("roles", "Teacher"));
        return new ClaimsPrincipal(new ClaimsIdentity(claims, "test", "name", "roles"));
    }

    [Fact]
    public async Task SignInOff_SignedInClaimsAreIgnored_StaffCodeStillApplies()
    {
        var harness = new WhiteboardHubHarness(new Dictionary<string, string?> { ["Room:StaffCode"] = "Blue-Kite-42" });
        var teacher = Account("t-1", "Ms Teacher", teacher: true);

        await Assert.ThrowsAsync<HubException>(() => harness.CreateHub("t1", teacher).CreateRoomWithCode("Maths", null));
        var room = await harness.CreateHub("t1", teacher).CreateRoomWithCode("Maths", "Blue-Kite-42");
        var student = await harness.CreateHub("s1", Account("s-1", "Real Name")).JoinRoomAsStudent(room.RoomId, room.JoinToken, "Typed");

        Assert.Equal("Typed", student.DisplayName);
        Assert.Null((await harness.State.GetRoomAsync(room.RoomId))!.OwnerId);
    }

    [Fact]
    public async Task SignInOn_OnlySignedInTeachersCreateRooms_WithoutTheStaffCode()
    {
        var harness = Harness(staffCode: "Blue-Kite-42");

        var signedOut = await Assert.ThrowsAsync<HubException>(() => harness.CreateHub("t1").CreateRoom("Maths"));
        var pupil = await Assert.ThrowsAsync<HubException>(() =>
            harness.CreateHub("t2", Account("s-1", "A Pupil")).CreateRoomWithCode("Maths", "Blue-Kite-42"));
        var room = await harness.CreateHub("t3", Account("t-1", "Ms Teacher", teacher: true)).CreateRoomWithCode("Maths", null);

        Assert.Contains("Sign in", signedOut.Message);
        Assert.Contains("Only staff", pupil.Message);
        Assert.Equal("t-1", (await harness.State.GetRoomAsync(room.RoomId))!.OwnerId);
        Assert.Single(await harness.State.GetAllRoomsAsync());
    }

    [Fact]
    public async Task SignInOn_TheTeacherRoleCanBeRenamed()
    {
        var harness = new WhiteboardHubHarness(new Dictionary<string, string?>
        {
            ["Auth:Mode"] = "Entra",
            ["Auth:TeacherRole"] = "Staff",
        });
        var staff = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("oid", "t-1"), new Claim("name", "Ms Teacher"), new Claim(ClaimTypes.Role, "Staff")], "test"));

        await Assert.ThrowsAsync<HubException>(() => harness.CreateHub("t1", Account("t-2", "Old Role", teacher: true)).CreateRoom("Maths"));
        var room = await harness.CreateHub("t2", staff).CreateRoom("Maths");

        Assert.False(string.IsNullOrEmpty(room.RoomId));
    }

    [Fact]
    public async Task SignInOn_TheDashboardNeedsTheTeacherTokenAndTheAccountThatStartedTheRoom()
    {
        var harness = Harness();
        var owner = Account("t-1", "Ms Teacher", teacher: true);
        var room = await harness.CreateHub("t1", owner).CreateRoom("Maths");

        var colleague = await Assert.ThrowsAsync<HubException>(() =>
            harness.CreateHub("t2", Account("t-2", "Mr Colleague", teacher: true)).JoinRoomAsTeacher(room.RoomId, room.TeacherToken));
        var signedOut = await Assert.ThrowsAsync<HubException>(() =>
            harness.CreateHub("t3").JoinRoomAsTeacher(room.RoomId, room.TeacherToken));
        await Assert.ThrowsAsync<HubException>(() => harness.CreateHub("t4", owner).JoinRoomAsTeacher(room.RoomId, "wrong-token"));
        await harness.CreateHub("t5", owner).JoinRoomAsTeacher(room.RoomId, room.TeacherToken);

        Assert.Contains("another account", colleague.Message);
        Assert.Contains("Sign in", signedOut.Message);
        Assert.Equal("t5", (await harness.State.GetRoomAsync(room.RoomId))!.TeacherSessionId);
    }

    [Fact]
    public async Task SignInOn_SignedInStudentsShowTheirAccountName_OthersTheirTypedName()
    {
        var harness = Harness();
        var room = await harness.CreateHub("t1", Account("t-1", "Ms Teacher", teacher: true)).CreateRoom("Maths");

        var signedIn = await harness.CreateHub("s1", Account("s-1", "Ada Lovelace")).JoinRoomAsStudent(room.RoomId, room.JoinToken, "Typed");
        var anonymous = await harness.CreateHub("s2").JoinRoomAsStudent(room.RoomId, room.JoinToken, "Grace");

        Assert.Equal("Ada Lovelace", signedIn.DisplayName);
        Assert.Equal("Grace", anonymous.DisplayName);
    }

    [Fact]
    public async Task SignInRequiredForStudents_SignedOutStudentsAreTurnedAway()
    {
        var harness = Harness(anonymousStudents: false);
        var room = await harness.CreateHub("t1", Account("t-1", "Ms Teacher", teacher: true)).CreateRoom("Maths");

        var refused = await harness.CreateHub("s1").JoinRoomAsStudent(room.RoomId, room.JoinToken, "Grace");
        var allowed = await harness.CreateHub("s2", Account("s-1", "Ada Lovelace")).JoinRoomAsStudent(room.RoomId, room.JoinToken);

        Assert.False(refused.Success);
        Assert.True(refused.SignInRequired);
        Assert.True(allowed.Success);
        Assert.Single((await harness.State.GetRoomAsync(room.RoomId))!.SnapshotParticipants());
    }

    [Fact]
    public async Task SignInRequiredForStudents_StillChecksTheJoinCodeFirst()
    {
        var harness = Harness(anonymousStudents: false);
        var room = await harness.CreateHub("t1", Account("t-1", "Ms Teacher", teacher: true)).CreateRoom("Maths");

        var response = await harness.CreateHub("s1").JoinRoomAsStudent(room.RoomId, "old-code", "Grace");

        Assert.False(response.SignInRequired);
        Assert.Contains("join code", response.Error);
    }

    [Fact]
    public async Task ResumeRequiresTheOriginalAccountEvenWithTheToken()
    {
        var harness = Harness(anonymousStudents: false);
        var room = await harness.CreateHub("t", Account("teacher", "Staff", true)).CreateRoom("Class");
        var pupil = Account("one", "Ada");
        var joined = await harness.CreateHub("s1", pupil).JoinRoomAsStudent(room.RoomId, room.JoinToken);
        var token = joined.StudentSessionToken!;
        Assert.True((await harness.CreateHub("s2").ResumeStudentSession(room.RoomId, "", token)).SignInRequired);
        Assert.False((await harness.CreateHub("s3", Account("two", "Ada")).ResumeStudentSession(room.RoomId, "", token)).Success);
        var resumed = await harness.CreateHub("s4", pupil).ResumeStudentSession(room.RoomId, "", token);
        Assert.Equal(joined.StudentId, resumed.StudentId);
        Assert.NotEqual(harness.CreateHub("a", pupil).GetBoardScope(), harness.CreateHub("b", Account("two", "Ada")).GetBoardScope());
    }

    [Fact]
    public async Task TeacherLosingTheRoleCannotReopenTheRoom()
    {
        var harness = Harness();
        var room = await harness.CreateHub("t", Account("owner", "Staff", true)).CreateRoom("Class");
        await Assert.ThrowsAsync<HubException>(() => harness.CreateHub("t2", Account("owner", "Staff"))
            .JoinRoomAsTeacher(room.RoomId, room.TeacherToken));
    }
}
