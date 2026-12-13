namespace WhitePad.Server.Models.Messages;

public class QuestionChanged
{
    public string? Question { get; set; }
    // The picture on every student's board (GET /api/pictures/{id}), or null.
    public string? PictureId { get; set; }
    // "Next question" with Start fresh: students reset "answered" even if the
    // question and picture are unchanged.
    public bool StartFresh { get; set; }
}
