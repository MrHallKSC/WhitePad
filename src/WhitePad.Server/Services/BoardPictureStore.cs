using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace WhitePad.Server.Services;

// A picture the teacher puts on every student's board (behind their ink) with
// a question. Pictures are the only board content the server holds, and only
// the room's current one (plus one being chosen): students' work still lives
// on their devices.
public sealed record BoardPicture(string Id, string RoomId, string ContentType, byte[] Data, DateTime CreatedAt);

// Keeps board pictures in memory and, when rooms are saved to disk
// (Room:StateFile), in a "pictures" folder beside the rooms file so they come
// back after a restart. Each picture is written once and never changed.
public sealed class BoardPictureStore
{
    // Pictures are made smaller in the teacher's browser first (about 1600
    // pixels across, JPEG): a few hundred KB. This is the hard limit.
    public const int MaxBytes = 3 * 1024 * 1024;

    // How long a picture nobody uses (a room that ended, a picture chosen and
    // then not sent) is kept before it is deleted.
    public static readonly TimeSpan UnusedLifetime = TimeSpan.FromMinutes(30);

    private readonly ConcurrentDictionary<string, BoardPicture> _pictures = new();
    // Maps pictureId -> file path on disk (indexed once at startup and kept in sync),
    // so unauthenticated cache misses on GET /api/pictures/{id} never scan the filesystem.
    private readonly ConcurrentDictionary<string, string> _diskFiles = new(StringComparer.Ordinal);
    private readonly string? _directory;
    private readonly ILogger<BoardPictureStore>? _logger;

    public BoardPictureStore(string? directory = null, ILogger<BoardPictureStore>? logger = null)
    {
        _directory = directory;
        _logger = logger;
        IndexExistingFiles();
    }

    private void IndexExistingFiles()
    {
        if (_directory == null || !Directory.Exists(_directory)) return;
        try
        {
            foreach (var file in Directory.EnumerateFiles(_directory))
            {
                var ext = Path.GetExtension(file);
                if (ext is not (".jpg" or ".png")) continue;
                var name = Path.GetFileNameWithoutExtension(file);
                var sep = name.LastIndexOf('_');
                if (sep <= 0) continue;
                var id = name[(sep + 1)..];
                if (IsValidId(id))
                    _diskFiles[id] = file;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Could not index existing board pictures");
        }
    }

    // JPEG or PNG only, checked by the file's first bytes (not by what the
    // browser says), so nothing else can be served from the picture address.
    public static string? DetectContentType(ReadOnlySpan<byte> data)
    {
        if (data.Length >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF) return "image/jpeg";
        if (data.Length >= 8 && data[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A })) return "image/png";
        return null;
    }

    // Stores a new picture for the room. The room's other pictures, apart from
    // the one on students' boards now (keepId), are deleted: a room holds at
    // most its current picture and the one being chosen.
    public BoardPicture? Add(string roomId, byte[] data, string? keepId)
    {
        var contentType = DetectContentType(data);
        if (contentType == null || data.Length > MaxBytes) return null;

        var picture = new BoardPicture(NewId(), roomId, contentType, data, DateTime.UtcNow);
        RemoveRoomPicturesExcept(roomId, keepId);
        _pictures[picture.Id] = picture;

        if (_directory != null)
        {
            try
            {
                Directory.CreateDirectory(_directory);
                var path = PathFor(picture.Id, roomId, contentType);
                var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
                if (!OperatingSystem.IsWindows())
                    options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
                using var stream = new FileStream(path, options);
                stream.Write(data);
                _diskFiles[picture.Id] = path;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // Still works until the server restarts.
                _logger?.LogWarning(ex, "Could not save board picture {PictureId} to disk", picture.Id);
            }
        }

        return picture;
    }

    // The picture with this id, from memory or (after a restart) from disk.
    public BoardPicture? Get(string? id)
    {
        if (!IsValidId(id)) return null;
        if (_pictures.TryGetValue(id!, out var picture)) return picture;
        if (!_diskFiles.TryGetValue(id!, out var file)) return null;

        try
        {
            var name = Path.GetFileNameWithoutExtension(file);
            var sep = name.LastIndexOf('_');
            if (sep <= 0) return null;
            var roomId = name[..sep];
            var contentType = Path.GetExtension(file) == ".png" ? "image/png" : "image/jpeg";
            picture = new BoardPicture(id!, roomId, contentType, File.ReadAllBytes(file), File.GetLastWriteTimeUtc(file));
            _pictures[id!] = picture;
            return picture;
        }
        catch (FileNotFoundException)
        {
            _diskFiles.TryRemove(id!, out _);
            return null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Could not read board picture {PictureId}", id);
            return null;
        }
    }

    // True if this is one of the room's pictures (so a teacher can only put
    // their own room's pictures on students' boards).
    public bool BelongsTo(string? id, string roomId) => Get(id)?.RoomId == roomId;

    public void RemoveRoomPicturesExcept(string roomId, string? keepId)
    {
        foreach (var picture in _pictures.Values.Where(p => p.RoomId == roomId && p.Id != keepId).ToList())
        {
            Remove(picture);
        }
    }

    // Deletes pictures no room shows any more, once they are older than
    // UnusedLifetime (rooms that ended, pictures chosen but not sent, files
    // left from before a restart).
    public void RemoveUnused(IReadOnlySet<string> inUse, DateTime now)
    {
        var cutoff = now - UnusedLifetime;
        foreach (var picture in _pictures.Values.Where(p => !inUse.Contains(p.Id) && p.CreatedAt < cutoff).ToList())
        {
            Remove(picture);
        }

        if (_directory == null || !Directory.Exists(_directory)) return;
        try
        {
            foreach (var file in Directory.EnumerateFiles(_directory))
            {
                var name = Path.GetFileNameWithoutExtension(file);
                var id = name[(name.LastIndexOf('_') + 1)..];
                if (!inUse.Contains(id) && !_pictures.ContainsKey(id) && File.GetLastWriteTimeUtc(file) < cutoff)
                {
                    File.Delete(file);
                    _diskFiles.TryRemove(id, out _);
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Could not tidy up board pictures");
        }
    }

    public int Count => _pictures.Count;

    private void Remove(BoardPicture picture)
    {
        _pictures.TryRemove(picture.Id, out _);
        _diskFiles.TryRemove(picture.Id, out _);
        if (_directory == null) return;
        try
        {
            File.Delete(PathFor(picture.Id, picture.RoomId, picture.ContentType));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger?.LogWarning(ex, "Could not delete board picture {PictureId}", picture.Id);
        }
    }

    private string PathFor(string id, string roomId, string contentType) =>
        Path.Combine(_directory!, $"{roomId}_{id}{(contentType == "image/png" ? ".png" : ".jpg")}");

    // Unguessable: the id is all a device needs to load the picture.
    private static string NewId() =>
        Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

    private static bool IsValidId(string? id) =>
        id is { Length: 32 } && id.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');
}
