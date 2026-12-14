using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Services;

public class BoardPictureStoreTests
{
    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

    [Fact]
    public void OnlyJpegAndPng_CheckedByTheirFirstBytes()
    {
        var store = new BoardPictureStore();
        Assert.Equal("image/jpeg", store.Add("room", Jpeg, null)!.ContentType);
        Assert.Equal("image/png", store.Add("room", Png, null)!.ContentType);
        Assert.Null(store.Add("room", "<svg onload=alert(1)>"u8.ToArray(), null));
        Assert.Null(store.Add("room", [0x47, 0x49, 0x46, 0x38], null)); // GIF
    }

    [Fact]
    public void TooBig_IsRefused()
    {
        var big = new byte[BoardPictureStore.MaxBytes + 1];
        Jpeg.CopyTo(big, 0);
        Assert.Null(new BoardPictureStore().Add("room", big, null));
    }

    [Fact]
    public void ANewPicture_ReplacesTheRoomsOthers_ButNotTheOneInUse_OrOtherRooms()
    {
        var store = new BoardPictureStore();
        var inUse = store.Add("room", Jpeg, null)!;
        var draft = store.Add("room", Jpeg, inUse.Id)!;
        var otherRoom = store.Add("other", Jpeg, null)!;

        var newDraft = store.Add("room", Png, inUse.Id)!;

        Assert.NotNull(store.Get(inUse.Id));
        Assert.Null(store.Get(draft.Id));
        Assert.NotNull(store.Get(newDraft.Id));
        Assert.NotNull(store.Get(otherRoom.Id));
        Assert.True(store.BelongsTo(newDraft.Id, "room"));
        Assert.False(store.BelongsTo(newDraft.Id, "other"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("../../etc/passwd")]
    [InlineData("0123456789abcdef0123456789ABCDEF")]
    public void BadIds_FindNothing(string? id)
    {
        Assert.Null(new BoardPictureStore().Get(id));
    }

    [Fact]
    public void UnusedPictures_AreDeletedOnceOld()
    {
        var store = new BoardPictureStore();
        var used = store.Add("room", Jpeg, null)!;
        var unused = store.Add("other", Jpeg, null)!;
        var inUse = new HashSet<string> { used.Id };

        store.RemoveUnused(inUse, DateTime.UtcNow);
        Assert.NotNull(store.Get(unused.Id)); // Too new: might be about to be sent.

        store.RemoveUnused(inUse, DateTime.UtcNow + BoardPictureStore.UnusedLifetime + TimeSpan.FromMinutes(1));
        Assert.Null(store.Get(unused.Id));
        Assert.NotNull(store.Get(used.Id));
    }

    [Fact]
    public void SavedPictures_ComeBackAfterARestart_AndAreTidiedFromDisk()
    {
        var directory = Path.Combine(Path.GetTempPath(), "whitepad-pictures-" + Guid.NewGuid().ToString("N"));
        try
        {
            var picture = new BoardPictureStore(directory).Add("room-1", Png, null)!;

            var restarted = new BoardPictureStore(directory);
            var loaded = restarted.Get(picture.Id);
            Assert.NotNull(loaded);
            Assert.Equal("room-1", loaded!.RoomId);
            Assert.Equal("image/png", loaded.ContentType);
            Assert.Equal(Png, loaded.Data);

            var afterAnother = new BoardPictureStore(directory);
            File.SetLastWriteTimeUtc(Directory.GetFiles(directory).Single(), DateTime.UtcNow.AddHours(-2));
            afterAnother.RemoveUnused(new HashSet<string>(), DateTime.UtcNow);
            Assert.Empty(Directory.GetFiles(directory));
            Assert.Null(afterAnother.Get(picture.Id));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public void CacheMisses_UseStartupDiskIndexWithoutScanningMissingIds()
    {
        var directory = Path.Combine(Path.GetTempPath(), "whitepad-pictures-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new BoardPictureStore(directory);
            // A valid 32-hex ID not written through the store is absent from the disk index.
            var unknownId = "0123456789abcdef0123456789abcdef";
            Assert.Null(store.Get(unknownId));

            // If an indexed file is removed externally, Get handles FileNotFound cleanly.
            var picture = store.Add("room-1", Jpeg, null)!;
            var restarted = new BoardPictureStore(directory);
            File.Delete(Directory.GetFiles(directory).Single());
            Assert.Null(restarted.Get(picture.Id));
        }
        finally
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
        }
    }
}
