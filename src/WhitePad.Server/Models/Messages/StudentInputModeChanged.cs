namespace WhitePad.Server.Models.Messages;

// A student switched between drawing ("draw") and typing ("type").
public class StudentInputModeChanged
{
    public string StudentId { get; set; } = string.Empty;
    public string InputMode { get; set; } = "draw";
}
