using System.Diagnostics;
using System.Reflection;
using WhitePad.Server.Services;

namespace WhitePad.Server.Monitoring;

public sealed record HealthResponse(string Status, string Version);

// What /api/status returns: totals only, nothing that identifies a room or a student.
public sealed record StatusResponse(
    string Version,
    string? Commit,
    DateTime StartedAt,
    long UptimeSeconds,
    int Rooms,
    int TeachersOnline,
    int StudentsOnline,
    int StudentsOffline,
    int Connections,
    double MessagesPerSecond,
    double DrawingMessagesPerSecond,
    long TotalMessages,
    long MemoryMegabytes);

public static class ServerStatus
{
    // From the repo's VERSION file (the csproj sets the assembly version from it).
    public static string Version { get; } = ReadVersion();

    // Set by the Docker build (GIT_SHA build argument).
    public static string? Commit { get; } = ShortCommit(Environment.GetEnvironmentVariable("WHITEPAD_BUILD_SHA"));

    public static async Task<StatusResponse> BuildAsync(IRoomStateManager rooms, ServerMetrics metrics, DateTime now)
    {
        var allRooms = (await rooms.GetAllRoomsAsync()).ToList();
        int teachers = 0, online = 0, offline = 0;
        foreach (var room in allRooms)
        {
            if (room.TeacherSessionId is { Length: > 0 } teacher && metrics.IsConnected(teacher))
                teachers++;
            foreach (var student in room.SnapshotParticipants())
            {
                if (student.IsConnected) online++;
                else offline++;
            }
        }

        var (messages, drawing) = metrics.RatesPerSecond();
        return new StatusResponse(
            Version,
            Commit,
            metrics.StartedAt,
            (long)Math.Max(0, (now - metrics.StartedAt).TotalSeconds),
            allRooms.Count,
            teachers,
            online,
            offline,
            metrics.ConnectionCount,
            Math.Round(messages, 1),
            Math.Round(drawing, 1),
            metrics.TotalMessages,
            Process.GetCurrentProcess().WorkingSet64 / (1024 * 1024));
    }

    private static string ReadVersion()
    {
        var info = typeof(ServerStatus).Assembly
            .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0";
        var plus = info.IndexOf('+');
        return plus >= 0 ? info[..plus] : info;
    }

    private static string? ShortCommit(string? sha) =>
        string.IsNullOrWhiteSpace(sha) ? null : sha.Trim()[..Math.Min(7, sha.Trim().Length)];
}
