using System.Security.Cryptography;
using System.Text;

namespace WhitePad.Server.Services;

// Checks the staff code needed to create a room (Room:StaffCode; empty means
// anyone can create rooms, e.g. for local development). Wrong guesses are
// limited per IP address, so the code can't be found by trying many.
public sealed class StaffCodeGuard
{
    public const int MaxWrongCodesPerAddress = 10;
    public static readonly TimeSpan WrongCodeWindow = TimeSpan.FromMinutes(10);
    // Bounds the table if many addresses guess; old entries are dropped first.
    private const int MaxTrackedAddresses = 10_000;

    private readonly Dictionary<string, Queue<DateTime>> _wrongCodes = new();
    private readonly object _gate = new();
    private readonly Func<DateTime> _clock;

    public StaffCodeGuard() : this(() => DateTime.UtcNow) { }

    public StaffCodeGuard(Func<DateTime> clock)
    {
        _clock = clock;
    }

    public enum Result { Allowed, WrongCode, TooManyAttempts }

    public Result Check(string? configuredCode, string? givenCode, string address)
    {
        if (string.IsNullOrEmpty(configuredCode)) return Result.Allowed;

        var now = _clock();
        lock (_gate)
        {
            if (_wrongCodes.TryGetValue(address, out var attempts))
            {
                Trim(attempts, now);
                if (attempts.Count >= MaxWrongCodesPerAddress) return Result.TooManyAttempts;
            }
        }

        if (Matches(configuredCode, givenCode)) return Result.Allowed;

        lock (_gate)
        {
            if (!_wrongCodes.TryGetValue(address, out var attempts))
            {
                if (_wrongCodes.Count >= MaxTrackedAddresses) DropExpired(now);
                attempts = new Queue<DateTime>();
                _wrongCodes[address] = attempts;
            }
            attempts.Enqueue(now);
        }
        return Result.WrongCode;
    }

    // Case and surrounding spaces don't matter (it's typed in by a teacher);
    // the comparison takes the same time however much of the code is right.
    private static bool Matches(string configured, string? given)
    {
        var expected = Encoding.UTF8.GetBytes(configured.Trim().ToUpperInvariant());
        var actual = Encoding.UTF8.GetBytes((given ?? string.Empty).Trim().ToUpperInvariant());
        return CryptographicOperations.FixedTimeEquals(expected, actual);
    }

    private void Trim(Queue<DateTime> attempts, DateTime now)
    {
        while (attempts.Count > 0 && now - attempts.Peek() > WrongCodeWindow) attempts.Dequeue();
    }

    private void DropExpired(DateTime now)
    {
        foreach (var (address, attempts) in _wrongCodes.ToList())
        {
            Trim(attempts, now);
            if (attempts.Count == 0) _wrongCodes.Remove(address);
        }
        if (_wrongCodes.Count >= MaxTrackedAddresses) _wrongCodes.Clear();
    }
}
