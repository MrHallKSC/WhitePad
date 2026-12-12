using System.Text.Json;
using WhitePad.Server.Models;

namespace WhitePad.Server.Services;

// Reads and writes the saved rooms file. The file holds room, teacher and
// student tokens, so it is only readable by the server's own user.
public sealed class RoomStore
{
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = false };

    private readonly ILogger<RoomStore> _logger;

    public RoomStore(string path, ILogger<RoomStore> logger)
    {
        FilePath = Path.GetFullPath(path);
        _logger = logger;
    }

    public string FilePath { get; }

    public static string Serialize(IEnumerable<Room> rooms) =>
        JsonSerializer.Serialize(new SavedRooms { Rooms = rooms.ToList() }, JsonOptions);

    // Returns no rooms if there is no file yet. A file that can't be read is
    // moved aside (rooms.json.bad) so the server still starts.
    public IReadOnlyList<Room> Load()
    {
        if (!File.Exists(FilePath))
            return [];

        try
        {
            var saved = JsonSerializer.Deserialize<SavedRooms>(File.ReadAllText(FilePath), JsonOptions);
            return saved?.Rooms ?? [];
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            _logger.LogError(ex, "Could not read saved rooms from {Path}; starting with no rooms", FilePath);
            try
            {
                File.Move(FilePath, FilePath + ".bad", overwrite: true);
            }
            catch (Exception moveEx)
            {
                _logger.LogWarning(moveEx, "Could not move unreadable rooms file aside");
            }
            return [];
        }
    }

    // Writes to a temporary file and renames it over the old one, so a crash
    // mid-write leaves the previous save intact.
    public void Save(string json)
    {
        var directory = Path.GetDirectoryName(FilePath)!;
        Directory.CreateDirectory(directory);

        var tempPath = FilePath + ".tmp";
        var options = new FileStreamOptions { Mode = FileMode.Create, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;

        using (var stream = new FileStream(tempPath, options))
        using (var writer = new StreamWriter(stream))
        {
            writer.Write(json);
            writer.Flush();
            stream.Flush(flushToDisk: true);
        }

        File.Move(tempPath, FilePath, overwrite: true);
    }

    private sealed class SavedRooms
    {
        public int Version { get; set; } = 1;
        public List<Room> Rooms { get; set; } = [];
    }
}
