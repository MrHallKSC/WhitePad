namespace WhitePad.Server.Models.Messages;

// Spotlight: the teacher shows one student's board on every student's screen
// (StudentId null when it ends). DisplayName is only sent to students when the
// teacher chose to show the name; the teacher is told ShowName.
public class SpotlightChanged
{
    public string? StudentId { get; set; }
    public string? DisplayName { get; set; }
    public bool ShowName { get; set; }
    // The shown board's shape (width / height), null if not known.
    public double? BoardAspect { get; set; }
}
