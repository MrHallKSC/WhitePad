using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Hubs;

// Room:StaffCode: when set, only someone with the code can create rooms.
public class StaffCodeTests
{
    private static WhiteboardHubHarness WithCode(string? code) =>
        new(new Dictionary<string, string?> { ["Room:StaffCode"] = code });

    [Fact]
    public async Task WithoutAStaffCodeConfigured_AnyoneCanCreateRooms()
    {
        var harness = WithCode(null);

        var plain = await harness.CreateHub("t1").CreateRoom("Maths");
        var withCode = await harness.CreateHub("t2").CreateRoomWithCode("Science", null);

        Assert.False(string.IsNullOrEmpty(plain.RoomId));
        Assert.False(string.IsNullOrEmpty(withCode.RoomId));
    }

    [Fact]
    public async Task WithAStaffCode_TheRightCodeCreatesARoom_IgnoringCaseAndSpaces()
    {
        var harness = WithCode("Blue-Kite-42");

        var response = await harness.CreateHub("t1").CreateRoomWithCode("Maths", "  blue-kite-42 ");

        Assert.Equal("Maths", response.RoomName);
        Assert.Single(await harness.State.GetAllRoomsAsync());
    }

    [Fact]
    public async Task WithAStaffCode_AWrongMissingOrSkippedCodeCreatesNothing()
    {
        var harness = WithCode("Blue-Kite-42");
        var hub = harness.CreateHub("t1");

        var wrong = await Assert.ThrowsAsync<HubException>(() => hub.CreateRoomWithCode("Maths", "red-kite-42"));
        var missing = await Assert.ThrowsAsync<HubException>(() => hub.CreateRoomWithCode("Maths", null));
        var skipped = await Assert.ThrowsAsync<HubException>(() => hub.CreateRoom("Maths"));

        Assert.Contains("isn't right", wrong.Message);
        Assert.Contains("isn't right", missing.Message);
        Assert.Contains("staff code is needed", skipped.Message);
        Assert.Empty(await harness.State.GetAllRoomsAsync());
    }

    [Fact]
    public async Task TooManyWrongCodesBlockThatAddress_EvenTheRightCode_UntilTheWindowPasses()
    {
        var harness = WithCode("Blue-Kite-42");
        var hub = harness.CreateHub("t1");

        for (var i = 0; i < StaffCodeGuard.MaxWrongCodesPerAddress; i++)
        {
            await Assert.ThrowsAsync<HubException>(() => hub.CreateRoomWithCode("Maths", $"guess-{i}"));
        }

        var blocked = await Assert.ThrowsAsync<HubException>(() => hub.CreateRoomWithCode("Maths", "Blue-Kite-42"));
        Assert.Contains("Too many", blocked.Message);
        Assert.Empty(await harness.State.GetAllRoomsAsync());
    }

    [Fact]
    public void Guard_ForgetsWrongCodesAfterTheWindow_AndCountsEachAddressSeparately()
    {
        var now = new DateTime(2026, 12, 12, 9, 0, 0, DateTimeKind.Utc);
        var guard = new StaffCodeGuard(() => now);

        for (var i = 0; i < StaffCodeGuard.MaxWrongCodesPerAddress; i++)
        {
            Assert.Equal(StaffCodeGuard.Result.WrongCode, guard.Check("code", "nope", "10.0.0.1"));
        }
        Assert.Equal(StaffCodeGuard.Result.TooManyAttempts, guard.Check("code", "code", "10.0.0.1"));
        Assert.Equal(StaffCodeGuard.Result.Allowed, guard.Check("code", "code", "10.0.0.2"));

        now += StaffCodeGuard.WrongCodeWindow + TimeSpan.FromSeconds(1);
        Assert.Equal(StaffCodeGuard.Result.Allowed, guard.Check("code", "code", "10.0.0.1"));
    }
}
