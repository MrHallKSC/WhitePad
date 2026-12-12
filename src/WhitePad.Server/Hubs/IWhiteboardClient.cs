using WhitePad.Server.Models;
using WhitePad.Server.Models.Messages;

namespace WhitePad.Server.Hubs;

public interface IWhiteboardClient
{
    Task ParticipantJoined(ParticipantJoined participant);
    Task ParticipantLeft(ParticipantLeft info);
    Task ParticipantConnectionChanged(ParticipantConnectionChanged message);
    Task ReceiveStrokeBatch(StrokeBatch batch);
    Task ReceiveShape(ShapeDrawn shape);
    Task ConfidenceChanged(ConfidenceChanged message);
    Task StrokeUndone(StrokeUndone message);
    Task BoardCleared(BoardCleared message);
    Task StudentLocked(StudentLocked message);
    Task WaitingRoomStateChanged(WaitingRoomStateChanged message);
    Task QuestionChanged(QuestionChanged message);
    Task AnsweredChanged(AnsweredChanged message);
    Task Kicked();

    // Asks students to resend their whole board (clear, then every stroke and
    // shape). Sent when a teacher (re)joins, since the server keeps no board state.
    Task ResyncRequested();
}
