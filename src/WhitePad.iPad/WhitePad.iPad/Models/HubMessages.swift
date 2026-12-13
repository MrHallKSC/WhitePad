import Foundation

struct StudentLocked: Decodable, Equatable {
    let studentId: String
    let isLocked: Bool
}

struct QuestionChanged: Decodable, Equatable {
    let question: String?
    /// Server 0.18.0+: the teacher's picture behind every board (GET /api/pictures/{id}).
    var pictureId: String? = nil
    /// Server 0.18.0+: "Next question" with Start fresh (reset answered regardless).
    var startFresh: Bool? = nil
}

/// The teacher's "Next question" puts confidence back to not set (server 0.18.0+).
struct ConfidenceChanged: Decodable, Equatable {
    let studentId: String
    let confidenceLevel: String
}

/// The teacher's picture behind the board, once loaded.
struct BoardPicture: Equatable {
    let id: String
    let data: Data

    /// Where the picture sits, as fractions of the board (like stroke points):
    /// as large as fits on the board (of the given shape, width / height),
    /// centred, never stretched. The teacher draws each board at its own shape,
    /// so a label written next to part of the picture stays next to it on the
    /// teacher's tile (web: shared/boardPicture.ts, pictureRect).
    static func rect(imageWidth: Double, imageHeight: Double, boardAspect: Double) -> CGRect {
        guard imageWidth > 0, imageHeight > 0, boardAspect > 0 else { return CGRect(x: 0, y: 0, width: 1, height: 1) }
        let imageAspect = imageWidth / imageHeight
        if imageAspect >= boardAspect {
            let height = boardAspect / imageAspect
            return CGRect(x: 0, y: (1 - height) / 2, width: 1, height: height)
        }
        let width = imageAspect / boardAspect
        return CGRect(x: (1 - width) / 2, y: 0, width: width, height: 1)
    }
}

/// Board shape: each board has the shape (width / height) of the screen it was
/// started on, since its points are fractions of the board. The teacher's
/// tiles draw each board at its own shape, and turning the iPad round
/// mid-answer fits the board onto the new screen (with margins) instead of
/// stretching it. An empty board takes the screen's shape.
/// (web: shared/boardShape.ts)
enum BoardShape {
    /// Shapes the server accepts (WhiteboardHub.SetBoardAspect).
    static let aspectRange: ClosedRange<Double> = 0.25...4

    static func isValid(_ aspect: Double) -> Bool {
        aspect.isFinite && aspectRange.contains(aspect)
    }

    /// The largest rect of the board's shape that fits the area, centred.
    static func fit(area: CGSize, aspect: Double) -> CGRect {
        guard area.width > 0, area.height > 0, aspect > 0 else { return .zero }
        let areaAspect = area.width / area.height
        if abs(areaAspect - aspect) / aspect < 0.001 {
            return CGRect(origin: .zero, size: area)
        }
        if areaAspect > aspect {
            let width = area.height * aspect
            return CGRect(x: (area.width - width) / 2, y: 0, width: width, height: area.height)
        }
        let height = area.width / aspect
        return CGRect(x: 0, y: (area.height - height) / 2, width: area.width, height: height)
    }

    /// The board's shape after the screen changed: an empty board (nothing
    /// drawn, nothing to redo) takes the screen's shape; one with ink keeps its own.
    static func next(current: Double?, screenAspect: Double, boardHasInk: Bool) -> Double? {
        guard isValid(screenAspect) else { return current }
        if let current, boardHasInk { return current }
        if let current, abs(current - screenAspect) < 1e-6 { return current }
        return screenAspect
    }
}

/// A student's board changed shape (to the teacher, and to classmates while shown).
struct BoardAspectChanged: Decodable, Equatable {
    let studentId: String
    let aspect: Double
}

/// The Pens down countdown as shown: "45" under a minute, "4:05" from a minute
/// (the teacher can give up to 10 minutes, as a timer for the task).
enum PensDownTime {
    static func format(_ seconds: Int) -> String {
        guard seconds >= 60 else { return String(seconds) }
        let rest = seconds % 60
        return "\(seconds / 60):\(rest < 10 ? "0" : "")\(rest)"
    }
}

struct BoardCleared: Decodable, Equatable {
    let studentId: String
}

struct RoomFrozen: Decodable, Equatable {
    let isFrozen: Bool
    /// Seconds students get to finish before pens go down (0 or missing: now).
    var countdownSeconds: Int? = nil
}

/// How the student is answering: drawing on the board or typing.
enum InputMode: String, Equatable {
    case draw
    case type
}

enum ConfidenceLevel: String, CaseIterable, Identifiable {
    case none
    case red
    case amber
    case green

    var id: String { rawValue }

    var label: String {
        switch self {
        case .none:
            return "Not set"
        case .red:
            return "Need help"
        case .amber:
            return "Unsure"
        case .green:
            return "Got it"
        }
    }

    var symbol: String {
        switch self {
        case .none:
            return "circle"
        case .red:
            return "circle.fill"
        case .amber:
            return "circle.fill"
        case .green:
            return "circle.fill"
        }
    }
}
