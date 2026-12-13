namespace WhitePad.Server.Models.Messages;

// A student's typed answer (type mode): the whole text each time, not a change.
public class TextUpdate
{
    public string StudentId { get; set; } = string.Empty;
    public string Text { get; set; } = string.Empty;
}
