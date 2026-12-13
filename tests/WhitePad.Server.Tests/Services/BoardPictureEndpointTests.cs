using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using WhitePad.Server.Services;

namespace WhitePad.Server.Tests.Services;

public class BoardPictureEndpointTests
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];

    private static WebApplicationFactory<Program> Server() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Development");
            builder.UseSetting("Room:StateFile", "");
        });

    private static HttpRequestMessage Upload(string roomId, string? teacherToken, byte[] data)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/rooms/{roomId}/pictures")
        {
            Content = new ByteArrayContent(data),
        };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        if (teacherToken != null) request.Headers.Add(BoardPictureEndpoints.TeacherTokenHeader, teacherToken);
        return request;
    }

    private sealed record Uploaded(string PictureId);

    [Fact]
    public async Task TheTeacherUploads_AndAnyoneWithTheIdLoadsIt()
    {
        await using var server = Server();
        var client = server.CreateClient();
        var room = await server.Services.GetRequiredService<IRoomStateManager>().CreateRoomAsync();

        var response = await client.SendAsync(Upload(room.RoomId, room.TeacherToken, Png));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var uploaded = await response.Content.ReadFromJsonAsync<Uploaded>();

        var picture = await client.GetAsync($"/api/pictures/{uploaded!.PictureId}");
        Assert.Equal(HttpStatusCode.OK, picture.StatusCode);
        Assert.Equal("image/png", picture.Content.Headers.ContentType!.MediaType);
        Assert.Equal(Png, await picture.Content.ReadAsByteArrayAsync());
        Assert.Contains("immutable", picture.Headers.CacheControl!.ToString());
        Assert.Equal("nosniff", picture.Headers.GetValues("X-Content-Type-Options").Single());
    }

    [Fact]
    public async Task WithoutTheTeacherToken_UploadIsRefused()
    {
        await using var server = Server();
        var client = server.CreateClient();
        var room = await server.Services.GetRequiredService<IRoomStateManager>().CreateRoomAsync();

        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(Upload(room.RoomId, null, Png))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(Upload(room.RoomId, room.JoinToken, Png))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await client.SendAsync(Upload("no-such-room", room.TeacherToken, Png))).StatusCode);
    }

    [Fact]
    public async Task NotAPicture_IsRefused()
    {
        await using var server = Server();
        var client = server.CreateClient();
        var room = await server.Services.GetRequiredService<IRoomStateManager>().CreateRoomAsync();

        var response = await client.SendAsync(Upload(room.RoomId, room.TeacherToken, "<html></html>"u8.ToArray()));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
    }

    [Fact]
    public async Task UnknownPicture_IsNotFound()
    {
        await using var server = Server();
        var response = await server.CreateClient().GetAsync("/api/pictures/0123456789abcdef0123456789abcdef");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
