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
    /// as large as fits on a 4:3 board, centred. The same on every screen, so
    /// a label written next to part of the picture stays next to it on the
    /// teacher's tile (web: shared/boardPicture.ts, pictureRect).
    static func rect(imageWidth: Double, imageHeight: Double) -> CGRect {
        guard imageWidth > 0, imageHeight > 0 else { return CGRect(x: 0, y: 0, width: 1, height: 1) }
        let boardAspect = 4.0 / 3.0
        let imageAspect = imageWidth / imageHeight
        if imageAspect >= boardAspect {
            let height = boardAspect / imageAspect
            return CGRect(x: 0, y: (1 - height) / 2, width: 1, height: height)
        }
        let width = imageAspect / boardAspect
        return CGRect(x: (1 - width) / 2, y: 0, width: width, height: 1)
    }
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
