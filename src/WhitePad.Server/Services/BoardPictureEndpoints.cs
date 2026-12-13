using WhitePad.Server.Auth;

namespace WhitePad.Server.Services;

// HTTP for board pictures: too big for a SignalR message, and plain GETs let
// devices cache them. The teacher's dashboard uploads; students' devices (and
// the dashboard) load a picture by its id, which they get from the hub
// (QuestionChanged, join responses).
public static class BoardPictureEndpoints
{
    public const string TeacherTokenHeader = "X-Teacher-Token";

    public static void MapBoardPictures(this WebApplication app)
    {
        // Body: the picture (JPEG or PNG). Answers {"pictureId": "..."}; the
        // picture goes on students' boards when the teacher sends the question
        // (UpdateQuestion).
        app.MapPost("/api/rooms/{roomId}/pictures", async (
            string roomId,
            HttpContext http,
            IRoomStateManager rooms,
            BoardPictureStore pictures,
            IConfiguration config) =>
        {
            var room = await rooms.GetRoomAsync(roomId);
            var token = http.Request.Headers[TeacherTokenHeader].ToString();
            if (room == null || !await rooms.ValidateTeacherTokenAsync(roomId, token))
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            // A room started by a signed-in teacher also needs that account, as on the hub.
            var auth = AuthSettings.From(config);
            if (room.OwnerId != null && auth.Enabled && SignedInUser.From(http.User, auth)?.Id != room.OwnerId)
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            if (http.Request.ContentLength > BoardPictureStore.MaxBytes)
            {
                return Results.Problem("That picture is too big.", statusCode: StatusCodes.Status413PayloadTooLarge);
            }

            var data = await ReadUpToAsync(http.Request.Body, BoardPictureStore.MaxBytes + 1, http.RequestAborted);
            if (data.Length > BoardPictureStore.MaxBytes)
            {
                return Results.Problem("That picture is too big.", statusCode: StatusCodes.Status413PayloadTooLarge);
            }

            var picture = pictures.Add(roomId, data, keepId: room.PictureId);
            if (picture == null)
            {
                return Results.Problem("Pictures must be JPEG or PNG.", statusCode: StatusCodes.Status415UnsupportedMediaType);
            }

            return Results.Ok(new { pictureId = picture.Id });
        }).DisableAntiforgery();

        app.MapGet("/api/pictures/{pictureId}", (string pictureId, HttpContext http, BoardPictureStore pictures) =>
        {
            var picture = pictures.Get(pictureId);
            if (picture == null) return Results.NotFound();

            // A picture never changes (a new one gets a new id), so devices keep it.
            http.Response.Headers.CacheControl = "private, max-age=86400, immutable";
            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            return Results.Bytes(picture.Data, picture.ContentType);
        });
    }

    private static async Task<byte[]> ReadUpToAsync(Stream body, int limit, CancellationToken cancellationToken)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(chunk, cancellationToken)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length >= limit) break;
        }
        return buffer.ToArray();
    }
}
