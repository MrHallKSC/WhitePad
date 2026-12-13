namespace WhitePad.Server.Models;

public class Student
{
    public string? AccountId { get; set; }
    public string StudentId { get; set; } = string.Empty;
    public string StudentSessionToken { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string ConnectionId { get; set; } = string.Empty;
    public string InputMode { get; set; } = "draw"; // "draw" or "type"
    // Width / height of the student's drawing area; null until the device says
    // (older apps never do: the teacher then shows 4:3).
    public double? BoardAspect { get; set; }
    public string ConfidenceLevel { get; set; } = "none"; // "none", "red", "amber", "green"
    public bool IsLocked { get; set; } = false; // Individual student lock state
    public bool HasAnswered { get; set; } = false;
    public bool IsConnected { get; set; } = true;
    public DateTime ConnectedAt { get; set; }
    public DateTime? DisconnectedAt { get; set; }
    public DateTime LastSeenAt { get; set; }
}
