import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// Opens the app straight onto a sample board with no server, so CI can take
/// simulator screenshots of the drawing screen (see .github/workflows/ipad.yml).
/// Only used when the WHITEPAD_DEMO environment variable is set at launch,
/// which an installed app never has.
enum DemoScene: String, CaseIterable, Sendable {
    /// Tools at rest.
    case board
    /// Colour panel open.
    case ink
    /// Pen size panel open (tap the pen in use).
    case pen
    /// Eraser options open (tap the eraser in use).
    case eraser
    /// Clear board asks first (the bin on the tool rail).
    case clear
    /// Page panel open (paper style and colour).
    case page
    /// Shapes panel open.
    case shapes
    /// Confidence menu open.
    case confidence
    /// A question from the teacher.
    case question
    /// Locked by the teacher.
    case locked
    /// Tool rail folded away.
    case collapsed
    /// Tools on the right.
    case leftHanded = "left-handed"
    /// Typing the answer instead of drawing.
    case typing
    /// The teacher pressed Pens down with the countdown on.
    case countdown
    /// Pens down, while typing: the answer stays readable.
    case pensDown = "pens-down"
    /// The teacher is showing a classmate's board to the class.
    case spotlight
    /// The teacher's picture (blank axes) behind the board, with a question.
    case picture
    /// Pens down with a 2-minute timer.
    case timer
    /// The first join screen (paste the link).
    case join
    /// The second join screen (type your name), sign-in off.
    case joinName = "join-name"

    static func fromEnvironment(_ environment: [String: String] = ProcessInfo.processInfo.environment) -> DemoScene? {
        environment["WHITEPAD_DEMO"].flatMap(DemoScene.init(rawValue:))
    }

    var question: String? {
        switch self {
        case .question: return "Sketch y = x² and mark where it crosses y = 4"
        case .picture: return "Sketch y = x² on the axes"
        default: return nil
        }
    }

    /// The link the join-name scene opens. The server can't exist (.invalid),
    /// so the sign-in check fails at once and the name form shows.
    static let joinLink = JoinLink(
        serverBaseURL: URL(string: "https://whitepad.invalid")!,
        roomId: "demo-room",
        joinToken: "demo-token",
        sourceURL: nil
    )

    /// Scenes that show a typed answer.
    var isTyping: Bool { self == .typing || self == .pensDown }

    static let typedAnswer = "x² = 4, so x = 2 or x = −2.\nThe graph crosses y = 4 twice, once each side of the y-axis."

    var paperColor: PaperColor {
        switch self {
        case .page, .leftHanded: return .yellow
        case .question: return .blue
        default: return .white
        }
    }

    var background: BackgroundType {
        switch self {
        case .page, .leftHanded, .question: return .squares
        default: return .none
        }
    }
}

/// A hub client that goes nowhere: the demo board sends its strokes into it.
@MainActor
final class DemoHubClient: WhiteboardHubClientProtocol {
    var onStudentLocked: ((StudentLocked) -> Void)?
    var onQuestionChanged: ((QuestionChanged) -> Void)?
    var onBoardCleared: ((BoardCleared) -> Void)?
    var onKicked: (() -> Void)?
    var onResyncRequested: (() -> Void)?
    var onRoomFrozen: ((RoomFrozen) -> Void)?
    var onSpotlightChanged: ((SpotlightChanged) -> Void)?
    var onClassmateBoard: ((ClassmateBoardMessage) -> Void)?
    var onConfidenceChanged: ((ConfidenceChanged) -> Void)?
    var onConnectionLost: (() -> Void)?

    func joinRoom(roomId: String, joinToken: String, displayName: String) async throws -> JoinRoomResponse {
        throw WhitePadError.connectionFailed("Demo board: not connected.")
    }

    func resumeSession(roomId: String, joinToken: String, studentSessionToken: String) async throws -> JoinRoomResponse {
        throw WhitePadError.connectionFailed("Demo board: not connected.")
    }

    func reconnect() async throws {}
    func startListening() {}
    func setAnswered(_ hasAnswered: Bool) async throws {}
    func setConfidence(_ confidenceLevel: String) async throws {}
    func sendStrokeBatch(_ batch: StrokeBatch) async throws {}
    func sendShape(_ shape: WhiteboardShape) async throws {}
    func undoStroke(_ strokeId: String) async throws {}
    func clearBoard() async throws {}
    func setInputMode(_ inputMode: String) async throws {}
    func sendText(_ text: String) async throws {}
    func requestSpotlightBoard() async throws {}
    func setBoardAspect(_ aspect: Double) async throws {}
    func stop() {}
}

enum DemoBoard {
    static let studentId = "demo-student"

    @MainActor
    static func session(for scene: DemoScene) -> StudentRoomSession {
        let hubClient = DemoHubClient()
        let session = StudentRoomSession(
            studentId: studentId,
            displayName: "Ada",
            joinLink: JoinLink(
                serverBaseURL: URL(string: "https://example.invalid")!,
                roomId: "demo",
                joinToken: "demo",
                sourceURL: nil
            ),
            isLocked: scene == .locked,
            currentQuestion: scene.question,
            hubClient: hubClient,
            pictureId: scene == .picture ? "demo-picture" : nil,
            loadPicture: { _ in DemoBoard.pictureData() }
        )
        if scene == .question || scene == .leftHanded {
            session.confidenceLevel = .green
        }
        Task { @MainActor in
            if scene.isTyping {
                await session.setInputMode(.type)
                session.updateText(DemoScene.typedAnswer)
            }
            switch scene {
            case .countdown:
                hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true, countdownSeconds: 60))
            case .timer:
                hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true, countdownSeconds: 120))
            case .pensDown:
                hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true))
            case .spotlight:
                let classmate = "demo-classmate"
                hubClient.onSpotlightChanged?(SpotlightChanged(studentId: classmate, displayName: "Ben", showName: true))
                for stroke in DemoBoard.strokes(paperColor: .blue) {
                    for batch in BoardReplay.strokeBatches(for: stroke, studentId: classmate, background: .squares) {
                        hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: classmate, change: .stroke(batch)))
                    }
                }
                for shape in DemoBoard.shapes(background: .squares, paperColor: .blue) {
                    hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: classmate, change: .shape(shape)))
                }
            default:
                break
            }
        }
        return session
    }

    /// The picture in the picture scene: blank axes, as a teacher might send
    /// for "sketch the graph". Drawn on the device (no image files in the app).
    static func pictureData() -> Data {
        #if canImport(UIKit)
        let size = CGSize(width: 800, height: 600)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let cg = context.cgContext
            cg.setStrokeColor(UIColor(white: 0.55, alpha: 1).cgColor)
            cg.setLineWidth(1)
            for step in stride(from: 100.0, through: 700.0, by: 50.0) {
                cg.move(to: CGPoint(x: step, y: 60)); cg.addLine(to: CGPoint(x: step, y: 540))
            }
            for step in stride(from: 60.0, through: 540.0, by: 40.0) {
                cg.move(to: CGPoint(x: 100, y: step)); cg.addLine(to: CGPoint(x: 700, y: step))
            }
            cg.strokePath()
            cg.setStrokeColor(UIColor.black.cgColor)
            cg.setLineWidth(3)
            cg.move(to: CGPoint(x: 90, y: 500)); cg.addLine(to: CGPoint(x: 710, y: 500))
            cg.move(to: CGPoint(x: 400, y: 550)); cg.addLine(to: CGPoint(x: 400, y: 50))
            cg.strokePath()
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 28, weight: .semibold)]
            ("x" as NSString).draw(at: CGPoint(x: 715, y: 480), withAttributes: attributes)
            ("y" as NSString).draw(at: CGPoint(x: 410, y: 30), withAttributes: attributes)
        }
        return image.pngData() ?? Data()
        #else
        return Data()
        #endif
    }

    /// A wave and a hand-written underline.
    static func strokes(paperColor: PaperColor) -> [DrawingStroke] {
        let wave = (0...40).map { index -> StrokePoint in
            let t = Double(index) / 40
            return StrokePoint(
                x: 0.25 + t * 0.5,
                y: 0.4 + sin(t * .pi * 3) * 0.07,
                pressure: 0.35 + 0.3 * sin(t * .pi)
            )
        }
        let underline = (0...20).map { index -> StrokePoint in
            let t = Double(index) / 20
            return StrokePoint(x: 0.3 + t * 0.4, y: 0.64 - sin(t * .pi) * 0.02, pressure: 0.5)
        }
        return [
            DrawingStroke(id: "demo-wave", points: wave, color: "#000000", lineWidth: 4, paperColor: paperColor),
            DrawingStroke(id: "demo-underline", points: underline, color: "#2563EB", lineWidth: 6, paperColor: paperColor),
        ]
    }

    /// y = x² sketched on the picture scene's axes: worked out on the
    /// picture (origin at 400, 500 of 800 x 600), then placed where the picture
    /// sits on a board of this shape.
    static func parabola(paperColor: PaperColor, boardAspect: Double) -> [DrawingStroke] {
        let picture = BoardPicture.rect(imageWidth: 800, imageHeight: 600, boardAspect: boardAspect)
        let curve = (0...50).map { index -> StrokePoint in
            let x = -1 + 2 * Double(index) / 50
            let px = 0.5 + x * 0.3
            let py = 0.833 - x * x * 0.6
            return StrokePoint(
                x: picture.minX + px * picture.width,
                y: picture.minY + py * picture.height,
                pressure: 0.45 + 0.15 * (1 - abs(x))
            )
        }
        return [DrawingStroke(id: "demo-parabola", points: curve, color: "#2563EB", lineWidth: 5, paperColor: paperColor)]
    }

    static func shapes(background: BackgroundType, paperColor: PaperColor) -> [WhiteboardShape] {
        [
            WhiteboardShape(
                shapeId: "demo-arrow",
                studentId: studentId,
                type: .arrow,
                points: [StrokePoint(x: 0.42, y: 0.8), StrokePoint(x: 0.6, y: 0.74)],
                color: "#E11D48",
                lineWidth: 6,
                backgroundType: background,
                paperColor: paperColor,
                isComplete: true
            ),
        ]
    }
}
