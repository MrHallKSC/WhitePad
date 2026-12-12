namespace WhitePad.Server.Models.Messages;

public class NewJoinCodeResponse
{
    public bool Success { get; set; }
    public string? JoinToken { get; set; }
    public string? JoinUrl { get; set; }
    public string? Error { get; set; }
}
