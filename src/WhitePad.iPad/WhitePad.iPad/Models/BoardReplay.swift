import Foundation

/// One message to send when replaying a student's board to the teacher.
enum BoardReplayCommand: Equatable, Sendable {
    case clearBoard
    case strokeBatch(StrokeBatch)
    case shape(WhiteboardShape)
}

/// Builds the messages that redraw a student's whole board on the teacher
/// dashboard, e.g. after the teacher refreshes and the server sends
/// ResyncRequested. Mirrors replayBoardToTeacher in the web DrawingPage.
enum BoardReplay {
    /// Long strokes are split so no single SignalR message gets too large.
    static let chunkSize = 200

    static func commands(
        studentId: String,
        background: BackgroundType,
        paperColor: PaperColor,
        drawOrder: [String],
        strokes: [DrawingStroke],
        shapes: [WhiteboardShape],
        inProgressBatches: [StrokeBatch] = [],
        makeId: () -> String = { UUID().uuidString }
    ) -> [BoardReplayCommand] {
        var commands: [BoardReplayCommand] = [
            .clearBoard,
            .strokeBatch(backgroundBatch(studentId: studentId, background: background, paperColor: paperColor, makeId: makeId)),
        ]

        let strokesById = Dictionary(strokes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let shapesById = Dictionary(shapes.map { ($0.shapeId, $0) }, uniquingKeysWith: { first, _ in first })

        // Follow draw order so erasers only erase what was drawn before them.
        for id in drawOrder {
            if let stroke = strokesById[id] {
                commands += strokeBatches(for: stroke, studentId: studentId, background: background)
                    .map(BoardReplayCommand.strokeBatch)
            } else if let shape = shapesById[id] {
                commands.append(.shape(shape))
            }
        }

        commands += inProgressBatches.map(BoardReplayCommand.strokeBatch)
        return commands
    }

    /// The batch that tells the teacher which background and paper colour to show.
    static func backgroundBatch(
        studentId: String,
        background: BackgroundType,
        paperColor: PaperColor,
        makeId: () -> String = { UUID().uuidString }
    ) -> StrokeBatch {
        StrokeBatch(
            studentId: studentId,
            strokeId: "\(studentId)-background-\(makeId())",
            points: [],
            color: paperColor.hex,
            lineWidth: 0,
            backgroundType: background.rawValue,
            paperColor: paperColor.rawValue,
            isEraser: false,
            isComplete: true
        )
    }

    /// A finished stroke as batches, in chunks of `chunkSize` points; only the
    /// last chunk is marked complete.
    static func strokeBatches(
        for stroke: DrawingStroke,
        studentId: String,
        background: BackgroundType,
        chunkSize: Int = BoardReplay.chunkSize
    ) -> [StrokeBatch] {
        let size = max(chunkSize, 1)
        guard !stroke.points.isEmpty else { return [] }

        return stride(from: 0, to: stroke.points.count, by: size).map { start in
            let end = min(start + size, stroke.points.count)
            return StrokeBatch(
                studentId: studentId,
                strokeId: stroke.id,
                points: Array(stroke.points[start..<end]),
                color: stroke.isEraser ? "__WHITEPAD_ERASER__" : stroke.color,
                lineWidth: stroke.isEraser ? -stroke.lineWidth : stroke.lineWidth,
                backgroundType: background.rawValue,
                paperColor: stroke.paperColor.rawValue,
                isEraser: stroke.isEraser,
                isComplete: end == stroke.points.count
            )
        }
    }
}
