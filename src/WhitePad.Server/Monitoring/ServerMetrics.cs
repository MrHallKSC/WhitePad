using System.Collections.Concurrent;
using System.Diagnostics;

namespace WhitePad.Server.Monitoring;

// Counts for the status page: open hub connections and messages per second.
// Only numbers are kept here (no room names, tokens or drawings).
public sealed class ServerMetrics
{
    // Messages per second is averaged over this many whole seconds.
    public const int RateWindowSeconds = 10;

    private readonly ConcurrentDictionary<string, byte> _connections = new();
    private readonly Func<DateTime> _clock;
    private readonly object _gate = new();
    // One bucket per second, indexed by (unix second % length).
    private readonly long[] _bucketSecond = new long[RateWindowSeconds + 1];
    private readonly long[] _messages = new long[RateWindowSeconds + 1];
    private readonly long[] _drawing = new long[RateWindowSeconds + 1];
    private long _totalMessages;

    // The singleton is created on first use, so take the start time from the process.
    public ServerMetrics() : this(() => DateTime.UtcNow, Process.GetCurrentProcess().StartTime.ToUniversalTime()) { }

    public ServerMetrics(Func<DateTime> clock, DateTime? startedAt = null)
    {
        _clock = clock;
        StartedAt = startedAt ?? clock();
    }

    public DateTime StartedAt { get; }
    public int ConnectionCount => _connections.Count;
    public long TotalMessages => Interlocked.Read(ref _totalMessages);
    public bool IsConnected(string connectionId) => _connections.ContainsKey(connectionId);

    public void Connected(string connectionId) => _connections.TryAdd(connectionId, 0);
    public void Disconnected(string connectionId) => _connections.TryRemove(connectionId, out _);

    public void MessageReceived(string method)
    {
        Interlocked.Increment(ref _totalMessages);
        var drawing = method is "SendStrokeBatch" or "SendShape";
        var second = UnixSecond(_clock());
        var i = (int)(second % _messages.Length);
        lock (_gate)
        {
            if (_bucketSecond[i] != second)
            {
                _bucketSecond[i] = second;
                _messages[i] = 0;
                _drawing[i] = 0;
            }
            _messages[i]++;
            if (drawing) _drawing[i]++;
        }
    }

    // Average over the last RateWindowSeconds complete seconds (the current,
    // partly-counted second is left out so the figure doesn't dip).
    public (double Messages, double Drawing) RatesPerSecond()
    {
        var now = UnixSecond(_clock());
        long messages = 0, drawing = 0;
        lock (_gate)
        {
            for (var i = 0; i < _messages.Length; i++)
            {
                var age = now - _bucketSecond[i];
                if (age >= 1 && age <= RateWindowSeconds)
                {
                    messages += _messages[i];
                    drawing += _drawing[i];
                }
            }
        }
        return (messages / (double)RateWindowSeconds, drawing / (double)RateWindowSeconds);
    }

    private static long UnixSecond(DateTime time) =>
        new DateTimeOffset(DateTime.SpecifyKind(time, DateTimeKind.Utc)).ToUnixTimeSeconds();
}
