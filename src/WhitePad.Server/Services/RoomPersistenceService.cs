using Microsoft.AspNetCore.SignalR;
using WhitePad.Server.Hubs;
using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Services;

// Keeps rooms across server restarts (e.g. updating the Docker container).
//
// The server holds no drawings: each student's board lives on their device and
// is replayed to the teacher when asked. So saving the rooms themselves (ids,
// tokens, students and their resume tokens, lock state, question) is enough:
// after a restart the teacher dashboard and students reconnect with the tokens
// they already have, students resume as themselves, and their boards come back.
//
// Rooms are saved a couple of seconds after any change and when the server
// shuts down, and loaded before the server takes connections. Configure with
// Room:StateFile (empty turns it off) and Room:RestoreGraceSeconds.
public sealed class RoomPersistenceService : BackgroundService
{
    private static readonly TimeSpan DefaultSaveInterval = TimeSpan.FromSeconds(2);
    // Restored students are all offline. Ones who haven't come back after this
    // long are removed, like any disconnected student. Longer than the normal
    // grace period: a restart takes a while and iPads may be asleep.
    private const double DefaultRestoreGraceSeconds = 300;

    private readonly IRoomStateManager _roomStateManager;
    private readonly RoomStore _store;
    private readonly IHubContext<WhiteboardHub, IWhiteboardClient> _hubContext;
    private readonly ILogger<RoomPersistenceService> _logger;
    private readonly TimeSpan _expiration;
    private readonly TimeSpan _restoreGrace;
    private readonly TimeSpan _saveInterval;
    private readonly object _saveLock = new();
    private string? _lastSaved;
    private List<(string RoomId, string StudentId)> _restoredStudents = [];

    public RoomPersistenceService(
        IRoomStateManager roomStateManager,
        RoomStore store,
        IHubContext<WhiteboardHub, IWhiteboardClient> hubContext,
        IConfiguration configuration,
        ILogger<RoomPersistenceService> logger,
        TimeSpan? saveInterval = null)
    {
        _roomStateManager = roomStateManager;
        _store = store;
        _hubContext = hubContext;
        _logger = logger;
        _expiration = TimeSpan.FromHours(configuration.GetValue<double?>("Room:ExpirationHours") ?? 12.0);
        _restoreGrace = TimeSpan.FromSeconds(
            configuration.GetValue<double?>("Room:RestoreGraceSeconds") ?? DefaultRestoreGraceSeconds);
        _saveInterval = saveInterval ?? DefaultSaveInterval;
    }

    // Hosted services start before the server accepts connections, so rooms
    // are back before any teacher or student reconnects.
    public override async Task StartAsync(CancellationToken cancellationToken)
    {
        await RestoreAsync();
        await base.StartAsync(cancellationToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await base.StopAsync(cancellationToken);
        await SaveIfChangedAsync();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var graceEndsAt = DateTime.UtcNow + _restoreGrace;

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await SaveIfChangedAsync();

                if (_restoredStudents.Count > 0 && DateTime.UtcNow >= graceEndsAt)
                    await RemoveRestoredStudentsWhoDidNotReturnAsync();
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Saving rooms failed");
            }

            try
            {
                await Task.Delay(_saveInterval, stoppingToken);
            }
            catch (TaskCanceledException)
            {
                break;
            }
        }
    }

    internal async Task RestoreAsync()
    {
        var cutoff = DateTime.UtcNow - _expiration;
        var now = DateTime.UtcNow;
        var restoredStudents = new List<(string, string)>();
        var count = 0;

        foreach (var room in _store.Load())
        {
            if (string.IsNullOrEmpty(room.RoomId) || room.LastActivityAt < cutoff)
                continue;

            // Every old connection is gone: nobody is connected until they come back.
            room.TeacherSessionId = null;
            foreach (var student in room.Participants)
            {
                student.ConnectionId = string.Empty;
                student.IsConnected = false;
                student.DisconnectedAt ??= now;
                restoredStudents.Add((room.RoomId, student.StudentId));
            }

            await _roomStateManager.RestoreRoomAsync(room);
            count++;
        }

        _restoredStudents = restoredStudents;
        _lastSaved = await SnapshotAsync();

        if (count > 0)
        {
            _logger.LogInformation(
                "Restored {Rooms} room(s) with {Students} student(s) from {Path}",
                count, restoredStudents.Count, _store.FilePath);
        }
    }

    internal async Task SaveIfChangedAsync()
    {
        var json = await SnapshotAsync();
        lock (_saveLock)
        {
            if (json == _lastSaved) return;
            _store.Save(json);
            _lastSaved = json;
        }
    }

    internal async Task RemoveRestoredStudentsWhoDidNotReturnAsync()
    {
        var students = _restoredStudents;
        _restoredStudents = [];

        foreach (var (roomId, studentId) in students)
        {
            // Only removes them if they are still offline from before the
            // restart (no connection since): an empty connection id.
            if (!await _roomStateManager.RemoveStudentIfStillDisconnectedAsync(roomId, studentId, string.Empty))
                continue;

            await _hubContext.Clients.Group($"room:{roomId}:teacher").ParticipantLeft(new ParticipantLeft
            {
                StudentId = studentId,
                Reason = "disconnect",
                LeftAt = DateTime.UtcNow
            });
            _logger.LogInformation(
                "Removed student {StudentId} from room {RoomId}: didn't come back after the restart",
                studentId, roomId);
        }
    }

    private async Task<string> SnapshotAsync()
    {
        var rooms = await _roomStateManager.GetAllRoomsAsync();
        return RoomStore.Serialize(rooms.Select(room => room.CopyForSnapshot()).OrderBy(room => room.RoomId));
    }
}
