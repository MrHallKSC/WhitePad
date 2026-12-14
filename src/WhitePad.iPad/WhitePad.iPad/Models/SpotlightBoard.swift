import Foundation

/// Spotlight: the teacher is showing one student's board on every student's
/// screen. Nil studentId: nothing is shown.
struct SpotlightChanged: Codable, Equatable {
    var studentId: String?
    /// Only sent when the teacher chose to show the name.
    var displayName: String?
    var showName: Bool = false
    /// The shown board's shape (width / height), server 0.19.0+.
    var boardAspect: Double? = nil
}

struct Spotlight: Equatable {
    let studentId: String
    let displayName: String?

    init?(_ message: SpotlightChanged?) {
        guard let id = message?.studentId, !id.isEmpty else { return nil }
        studentId = id
        displayName = message?.displayName
    }
}

/// A board message about a classmate's board, which the server forwards while
/// that board is spotlighted (the same messages the teacher's tiles get).
struct ClassmateBoardMessage: Equatable {
    enum Change: Equatable {
        case stroke(StrokeBatch)
        case shape(WhiteboardShape)
        case undo(strokeId: String)
        case clear
        case text(String)
        case inputMode(InputMode)
        case aspect(Double)
    }

    let studentId: String
    let change: Change
}

struct StrokeUndone: Decodable, Equatable {
    let studentId: String
    let strokeId: String
}

struct TextUpdate: Decodable, Equatable {
    let studentId: String
    let text: String?
}

struct StudentInputModeChanged: Decodable, Equatable {
    let studentId: String
    let inputMode: String
}

/// The spotlighted board, built from those messages with the same rules as the
/// teacher's tiles (`teacher/teacherBoardState.ts`).
struct SpotlightBoard: Equatable {
    private(set) var strokes: [String: DrawingStroke] = [:]
    private(set) var shapes: [String: WhiteboardShape] = [:]
    private(set) var drawOrder: [String] = []
    private(set) var background: BackgroundType = .none
    private(set) var paperColor: PaperColor = .white
    private(set) var text = ""
    private(set) var inputMode: InputMode = .draw
    /// Its shape (width / height), if known: drawn 4:3 otherwise.
    private(set) var aspect: Double?

    static let eraserColorSentinel = "__WHITEPAD_ERASER__"
    static let eraserStrokeMarker = "-eraser-"

    static func isEraser(_ batch: StrokeBatch) -> Bool {
        batch.isEraser
            || batch.color == eraserColorSentinel
            || batch.strokeId.lowercased().contains(eraserStrokeMarker)
            || batch.lineWidth < 0
    }

    mutating func apply(_ change: ClassmateBoardMessage.Change) {
        switch change {
        case .stroke(let batch):
            apply(batch)
        case .shape(let shape):
            if shapes[shape.shapeId] == nil { drawOrder.append(shape.shapeId) }
            shapes[shape.shapeId] = shape
            background = shape.backgroundType
            paperColor = shape.paperColor
        case .undo(let strokeId):
            strokes[strokeId] = nil
            shapes[strokeId] = nil
            drawOrder.removeAll { $0 == strokeId }
        case .clear:
            // A replay starts with a clear and resends the typed answer too.
            strokes = [:]
            shapes = [:]
            drawOrder = []
            text = ""
        case .text(let newText):
            text = newText
        case .inputMode(let mode):
            inputMode = mode
        case .aspect(let newAspect):
            if BoardShape.isValid(newAspect) { aspect = newAspect }
        }
    }

    private mutating func apply(_ batch: StrokeBatch) {
        background = BackgroundType(rawValue: batch.backgroundType) ?? background
        paperColor = PaperColor(rawValue: batch.paperColor) ?? paperColor
        // A batch with no points only changes the page.
        guard !batch.points.isEmpty else { return }

        let isEraser = Self.isEraser(batch)
        if var existing = strokes[batch.strokeId] {
            existing.points.append(contentsOf: batch.points)
            strokes[batch.strokeId] = existing
        } else {
            strokes[batch.strokeId] = DrawingStroke(
                id: batch.strokeId,
                points: batch.points,
                color: batch.color,
                lineWidth: abs(batch.lineWidth),
                paperColor: paperColor,
                isEraser: isEraser
            )
            drawOrder.append(batch.strokeId)
        }
    }
}

/// Separate observable holder so high-frequency classmate stroke batches only
/// re-render `SpotlightView`, not `NativeWhiteboardView` underneath.
@MainActor
final class SpotlightBoardStore: ObservableObject {
    @Published var board = SpotlightBoard()
}
