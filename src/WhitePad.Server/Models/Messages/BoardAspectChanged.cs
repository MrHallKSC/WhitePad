namespace WhitePad.Server.Models.Messages;

// The shape of a student's board (width / height of their drawing area): the
// teacher's tiles draw the board at this shape. Sent when it changes (a new
// device, rotating the iPad, a browser window resized).
public class BoardAspectChanged
{
    public string StudentId { get; set; } = string.Empty;
    public double Aspect { get; set; }
}
