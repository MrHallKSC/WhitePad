using WhitePad.Server.Monitoring;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Monitoring;

public class ServerMetricsTests
{
    private static readonly DateTime T0 = new(2026, 12, 12, 9, 0, 0, DateTimeKind.Utc);

    [Fact]
    public void RatesAverageTheLastTenCompleteSeconds()
    {
        var now = T0;
        var metrics = new ServerMetrics(() => now);

        // 20 messages a second for 10 seconds, half of them drawing.
        for (var s = 0; s < 10; s++)
        {
            now = T0.AddSeconds(s);
            for (var i = 0; i < 10; i++) metrics.MessageReceived("SendStrokeBatch");
            for (var i = 0; i < 10; i++) metrics.MessageReceived("SetConfidence");
        }

        // The current second isn't complete yet, so it's left out.
        now = T0.AddSeconds(10);
        metrics.MessageReceived("SendShape");
        var (messages, drawing) = metrics.RatesPerSecond();

        Assert.Equal(20, messages);
        Assert.Equal(10, drawing);
        Assert.Equal(201, metrics.TotalMessages);
    }

    [Fact]
    public void OldSecondsDropOutOfTheRate()
    {
        var now = T0;
        var metrics = new ServerMetrics(() => now);
        for (var i = 0; i < 50; i++) metrics.MessageReceived("SendStrokeBatch");

        now = T0.AddSeconds(5);
        Assert.Equal(5, metrics.RatesPerSecond().Messages);

        now = T0.AddSeconds(11);
        Assert.Equal(0, metrics.RatesPerSecond().Messages);

        // The bucket is reused for a later second without carrying old counts.
        now = T0.AddSeconds(11);
        metrics.MessageReceived("SendStrokeBatch");
        now = T0.AddSeconds(12);
        Assert.Equal(0.1, metrics.RatesPerSecond().Messages, 3);
    }

    [Fact]
    public void TracksOpenConnections()
    {
        var metrics = new ServerMetrics();
        metrics.Connected("a");
        metrics.Connected("b");
        metrics.Connected("a");
        Assert.Equal(2, metrics.ConnectionCount);
        Assert.True(metrics.IsConnected("a"));

        metrics.Disconnected("a");
        Assert.Equal(1, metrics.ConnectionCount);
        Assert.False(metrics.IsConnected("a"));
    }

    [Fact]
    public async Task StatusCountsRoomsTeachersAndStudents()
    {
        var rooms = new InMemoryRoomStateManager(new TokenGenerator());
        var metrics = new ServerMetrics(() => T0);

        var room1 = await rooms.CreateRoomAsync();
        await rooms.UpdateTeacherSessionAsync(room1.RoomId, "teacher-conn");
        metrics.Connected("teacher-conn");
        await rooms.AddStudentAsync(room1.RoomId, "s1");
        await rooms.AddStudentAsync(room1.RoomId, "s2");
        await rooms.MarkStudentDisconnectedAsync("s2");

        // A room whose teacher has gone (connection closed) isn't counted as having one.
        var room2 = await rooms.CreateRoomAsync();
        await rooms.UpdateTeacherSessionAsync(room2.RoomId, "gone-conn");
        await rooms.AddStudentAsync(room2.RoomId, "s3");

        var status = await ServerStatus.BuildAsync(rooms, metrics, T0.AddMinutes(3));

        Assert.Equal(2, status.Rooms);
        Assert.Equal(1, status.TeachersOnline);
        Assert.Equal(2, status.StudentsOnline);
        Assert.Equal(1, status.StudentsOffline);
        Assert.Equal(180, status.UptimeSeconds);
        Assert.Matches(@"^\d+\.\d+\.\d+$", status.Version);
        Assert.NotEqual("0.0.0", status.Version);
    }
}
