using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR;

namespace WhitePad.Server.Auth;

// A protected cookie is accepted only while its server-side record exists.
// No credentials are kept in these files. Deleting one also ends live hub access.
public sealed class SignInSessions : BackgroundService, IHubFilter
{
    internal const string Claim = "whitepad.session";
    // Per-account cap on active 30-day iPad app sessions; exceeding it evicts the
    // oldest session so an authenticated pupil cannot fill disk with session files.
    internal const int MaxAppSessionsPerAccount = 20;
    internal sealed record Entry(string Kind, string AccountId, string? Username, DateTimeOffset Created, DateTimeOffset Expires);
    private readonly string? _folder;
    private readonly ConcurrentDictionary<Guid, Entry> _memory = new();
    private readonly ConcurrentDictionary<string, HubCallerContext> _live = new();
    private readonly object _appIndexGate = new();
    private readonly Dictionary<string, List<(Guid Id, DateTimeOffset Created)>> _appSessionsByAccount = new(StringComparer.Ordinal);
    private readonly ILogger<SignInSessions> _logger;

    public SignInSessions(IConfiguration configuration, IHostEnvironment environment, ILogger<SignInSessions> logger)
    {
        _logger = logger;
        var path = configuration["Room:StateFile"];
        if (string.IsNullOrWhiteSpace(path)) return;
        _folder = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path, environment.ContentRootPath))!, "sessions");
        if (OperatingSystem.IsWindows()) Directory.CreateDirectory(_folder);
        else Directory.CreateDirectory(_folder, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        LoadExistingAppSessions();
    }

    internal string Create(string kind, SignedInUser user, DateTimeOffset expires)
    {
        var id = Guid.NewGuid();
        var now = DateTimeOffset.UtcNow;
        var entry = new Entry(kind, user.Id, user.Username, now, expires);
        if (_folder == null) _memory[id] = entry;
        else
        {
            var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows()) options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using var stream = new FileStream(FileName(id), options);
            JsonSerializer.Serialize(stream, entry);
        }

        if (kind == "iPad")
            TrackAppSessionAndEvictOverflow(user.Id, id, now);

        return id.ToString("N");
    }

    private void LoadExistingAppSessions()
    {
        if (_folder == null || !Directory.Exists(_folder)) return;
        var now = DateTimeOffset.UtcNow;
        foreach (var file in Directory.EnumerateFiles(_folder, "*.json"))
        {
            if (!Guid.TryParseExact(Path.GetFileNameWithoutExtension(file), "N", out var id)) continue;
            try
            {
                var entry = JsonSerializer.Deserialize<Entry>(File.ReadAllText(file));
                if (entry is { Kind: "iPad" } && entry.Expires > now)
                {
                    if (!_appSessionsByAccount.TryGetValue(entry.AccountId, out var list))
                        _appSessionsByAccount[entry.AccountId] = list = [];
                    list.Add((id, entry.Created));
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                // Ignore corrupt or transiently locked files during startup scan.
            }
        }
        foreach (var list in _appSessionsByAccount.Values)
            list.Sort(static (a, b) => a.Created.CompareTo(b.Created));
    }

    private void TrackAppSessionAndEvictOverflow(string accountId, Guid id, DateTimeOffset created)
    {
        List<Guid>? toRevoke = null;
        lock (_appIndexGate)
        {
            if (!_appSessionsByAccount.TryGetValue(accountId, out var list))
                _appSessionsByAccount[accountId] = list = [];

            // Drop any sessions already deleted externally (e.g. Revoke-WhitePadSession.ps1).
            list.RemoveAll(item => !Active(item.Id.ToString("N")));
            list.Add((id, created));

            while (list.Count > MaxAppSessionsPerAccount)
            {
                toRevoke ??= [];
                toRevoke.Add(list[0].Id);
                list.RemoveAt(0);
            }
        }

        if (toRevoke != null)
        {
            foreach (var evicted in toRevoke)
                Revoke(evicted.ToString("N"));
        }
    }

    private string FileName(Guid id) => Path.Combine(_folder!, $"{id:N}.json");

    internal bool Active(string? value)
    {
        if (!Guid.TryParseExact(value, "N", out var id)) return false;
        if (_folder == null) return _memory.TryGetValue(id, out var entry) && entry.Expires > DateTimeOffset.UtcNow;
        // The authenticated ticket independently enforces its expiry.
        return File.Exists(FileName(id));
    }

    internal void Revoke(string? value)
    {
        if (!Guid.TryParseExact(value, "N", out var id)) return;
        if (_folder == null) _memory.TryRemove(id, out _);
        else File.Delete(FileName(id));
        lock (_appIndexGate)
        {
            foreach (var list in _appSessionsByAccount.Values)
                list.RemoveAll(item => item.Id == id);
        }
        foreach (var (_, connection) in _live)
            if (connection.User?.FindFirst(Claim)?.Value == value) connection.Abort();
    }

    internal void Disconnect(string connectionId)
    {
        if (_live.TryGetValue(connectionId, out var connection)) connection.Abort();
    }

    public Task OnConnectedAsync(HubLifetimeContext context, Func<HubLifetimeContext, Task> next)
    {
        var caller = context.Context;
        _live[caller.ConnectionId] = caller;
        if (caller.User?.FindFirst(Claim) is { } session && !Active(session.Value)) caller.Abort();
        return next(context);
    }

    public Task OnDisconnectedAsync(HubLifetimeContext context, Exception? exception,
        Func<HubLifetimeContext, Exception?, Task> next)
    {
        _live.TryRemove(context.Context.ConnectionId, out _);
        return next(context, exception);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        var nextCleanup = DateTimeOffset.MinValue;
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            foreach (var connection in _live.Values)
                if (connection.User?.FindFirst(Claim) is { } session && !Active(session.Value)) connection.Abort();

            if (DateTimeOffset.UtcNow < nextCleanup) continue;
            nextCleanup = DateTimeOffset.UtcNow.AddHours(1);
            foreach (var (id, entry) in _memory)
                if (entry.Expires <= DateTimeOffset.UtcNow) _memory.TryRemove(id, out _);
            if (_folder == null) continue;
            try
            {
                foreach (var file in Directory.EnumerateFiles(_folder, "*.json"))
                {
                    if (!Guid.TryParseExact(Path.GetFileNameWithoutExtension(file), "N", out _)) continue;
                    if (JsonSerializer.Deserialize<Entry>(await File.ReadAllTextAsync(file, stoppingToken))?.Expires <= DateTimeOffset.UtcNow)
                        File.Delete(file);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
            {
                _logger.LogWarning("Could not clean expired sign-ins ({FailureType})", ex.GetType().Name);
            }
        }
    }
}
