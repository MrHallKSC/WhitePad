import XCTest
@testable import WhitePad_iPad

final class StudentRoomSessionTests: XCTestCase {
    func testJoinHonoursLockStateAndIgnoresLegacyWaitingRoomState() {
        onMainSync {
            let session = Self.makeSession(isLocked: true, waitingRoomEnabled: true, waitingRoomUnlocked: false)

            XCTAssertTrue(session.isLocked)
            XCTAssertFalse(session.isInWaitingRoomFlow)
            XCTAssertFalse(session.waitingRoomEnabled)
            XCTAssertTrue(session.waitingRoomUnlocked)
        }
    }

    func testLegacyWaitingRoomUpdatesDoNotEnterWaitingRoomFlow() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient, isLocked: true, waitingRoomEnabled: true, waitingRoomUnlocked: false)

            hubClient.onWaitingRoomStateChanged?(WaitingRoomStateChanged(waitingRoomEnabled: true, waitingRoomUnlocked: true))

            XCTAssertFalse(session.isInWaitingRoomFlow)
            XCTAssertFalse(session.waitingRoomEnabled)
            XCTAssertTrue(session.waitingRoomUnlocked)
        }
    }

    func testStudentLockedFalseClearsWaitingRoomFlow() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient, isLocked: true, waitingRoomEnabled: true, waitingRoomUnlocked: true)

            hubClient.onStudentLocked?(StudentLocked(studentId: "student-1", isLocked: false))

            XCTAssertFalse(session.isLocked)
            XCTAssertFalse(session.isInWaitingRoomFlow)
        }
    }

    func testJoinUnlockedStartsUnlocked() {
        onMainSync {
            XCTAssertFalse(Self.makeSession(isLocked: false).isLocked)
        }
    }

    func testLegacyWaitingRoomMessageDoesNotChangeLockState() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient, isLocked: true, waitingRoomEnabled: true, waitingRoomUnlocked: false)

            hubClient.onWaitingRoomStateChanged?(WaitingRoomStateChanged(waitingRoomEnabled: false, waitingRoomUnlocked: false))

            // Unlocking is the server's job (it sends StudentLocked); a lock-all
            // room must not be bypassed by a legacy waiting-room message.
            XCTAssertTrue(session.isLocked)
            XCTAssertFalse(session.isInWaitingRoomFlow)
            XCTAssertFalse(session.waitingRoomEnabled)
        }
    }

    func testQuestionChangeResetsAnsweredState() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)
            session.hasAnswered = true

            hubClient.onQuestionChanged?(QuestionChanged(question: "What is 2 + 2?"))

            XCTAssertEqual(session.currentQuestion, "What is 2 + 2?")
            XCTAssertFalse(session.hasAnswered)
        }
    }

    func testAnsweredFailureRollsBackState() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.setAnsweredError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.setAnswered(true)

            XCTAssertFalse(session.hasAnswered)
            XCTAssertEqual(session.statusMessage, "Could not update answered state.")
        }
    }

    func testConfidenceFailureRollsBackState() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.setConfidenceError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.setConfidence(.green)

            XCTAssertEqual(session.confidenceLevel, .none)
            XCTAssertEqual(session.statusMessage, "Could not update confidence.")
        }
    }

    func testKickedStopsHubClientAndMarksSessionKicked() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onKicked?()

            XCTAssertTrue(session.wasKicked)
            XCTAssertTrue(hubClient.didStop)
        }
    }

    func testBoardClearedForCurrentStudentIncrementsClearRevision() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onBoardCleared?(BoardCleared(studentId: "student-1"))

            XCTAssertEqual(session.boardClearRevision, 1)
        }
    }

    func testBoardClearedForDifferentStudentIsIgnored() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onBoardCleared?(BoardCleared(studentId: "student-2"))

            XCTAssertEqual(session.boardClearRevision, 0)
        }
    }

    func testSendStrokeBatchFailureSetsStatusMessage() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.sendStrokeBatchError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.sendStrokeBatch(StrokeBatch(
                studentId: "student-1",
                strokeId: "stroke-1",
                points: [StrokePoint(x: 0.1, y: 0.2)],
                isComplete: false
            ))

            XCTAssertEqual(session.statusMessage, "Could not send drawing to the teacher.")
        }
    }

    func testSendShapeFailureSetsStatusMessage() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.sendShapeError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.sendShape(WhiteboardShape(
                shapeId: "shape-1",
                studentId: "student-1",
                type: .line,
                points: [StrokePoint(x: 0.1, y: 0.2), StrokePoint(x: 0.5, y: 0.6)],
                color: "#000000",
                lineWidth: 4,
                backgroundType: .none,
                paperColor: .white,
                isComplete: true
            ))

            XCTAssertEqual(session.statusMessage, "Could not send shape to the teacher.")
        }
    }

    func testUndoStrokeFailureSetsStatusMessage() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.undoStrokeError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.undoStroke("stroke-1")

            XCTAssertEqual(session.statusMessage, "Could not undo on the teacher view.")
        }
    }

    func testClearBoardFailureSetsStatusMessage() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.clearBoardError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)

            await session.clearBoard()

            XCTAssertEqual(session.statusMessage, "Could not clear the teacher view.")
        }
    }

    func testResyncRequestedBumpsResyncRevision() {
        onMainSync {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onResyncRequested?()
            hubClient.onResyncRequested?()

            XCTAssertEqual(session.resyncRevision, 2)
        }
    }

    func testReplayBoardSendsCommandsInOrder() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)
            let commands: [BoardReplayCommand] = [
                .clearBoard,
                .strokeBatch(StrokeBatch(studentId: "student-1", strokeId: "s1", points: [StrokePoint(x: 0, y: 0)], isComplete: true)),
                .shape(Self.makeShape(id: "shape-1")),
                .strokeBatch(StrokeBatch(studentId: "student-1", strokeId: "s2", points: [StrokePoint(x: 1, y: 1)], isComplete: true)),
            ]

            await session.replayBoard(commands)

            XCTAssertEqual(hubClient.sent, commands)
            XCTAssertNil(session.statusMessage)
        }
    }

    func testReplayBoardStopsAtFirstFailure() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.sendShapeError = WhitePadError.connectionFailed("offline")
            let session = Self.makeSession(hubClient: hubClient)
            let afterFailure = StrokeBatch(studentId: "student-1", strokeId: "s2", points: [StrokePoint(x: 1, y: 1)], isComplete: true)

            await session.replayBoard([.clearBoard, .shape(Self.makeShape(id: "shape-1")), .strokeBatch(afterFailure)])

            XCTAssertEqual(hubClient.sent, [.clearBoard])
            XCTAssertEqual(session.statusMessage, "Could not resend your board to the teacher.")
        }
    }

    private static func makeShape(id: String) -> WhiteboardShape {
        WhiteboardShape(
            shapeId: id,
            studentId: "student-1",
            type: .line,
            points: [StrokePoint(x: 0, y: 0), StrokePoint(x: 1, y: 1)],
            color: "#000000",
            lineWidth: 4,
            backgroundType: .none,
            paperColor: .white,
            isComplete: true
        )
    }

    @MainActor
    private static func makeSession(
        hubClient: FakeHubClient = FakeHubClient(),
        isLocked: Bool = false,
        waitingRoomEnabled: Bool = false,
        waitingRoomUnlocked: Bool = false,
        currentQuestion: String? = nil
    ) -> StudentRoomSession {
        StudentRoomSession(
            studentId: "student-1",
            displayName: "Oliver",
            joinLink: JoinLink(
                serverBaseURL: URL(string: "http://localhost:5173")!,
                roomId: "room-1",
                joinToken: "TOKEN",
                sourceURL: URL(string: "http://localhost:5173/join?roomId=room-1&token=TOKEN")!
            ),
            isLocked: isLocked,
            waitingRoomEnabled: waitingRoomEnabled,
            waitingRoomUnlocked: waitingRoomUnlocked,
            currentQuestion: currentQuestion,
            hubClient: hubClient
        )
    }
}

@MainActor
final class FakeHubClient: WhiteboardHubClientProtocol {
    var onStudentLocked: ((StudentLocked) -> Void)?
    var onWaitingRoomStateChanged: ((WaitingRoomStateChanged) -> Void)?
    var onQuestionChanged: ((QuestionChanged) -> Void)?
    var onBoardCleared: ((BoardCleared) -> Void)?
    var onKicked: (() -> Void)?
    var onResyncRequested: (() -> Void)?
    var onConnectionLost: (() -> Void)?

    /// Scripted results for the reconnect flow, consumed in order. A nil
    /// reconnect entry means success; an empty queue means success / failure response.
    var reconnectErrors: [Error?] = []
    var resumeResponses: [JoinRoomResponse] = []
    var joinResponses: [JoinRoomResponse] = []
    /// Connection calls in order, e.g. "reconnect", "resume:TOKEN", "join:Oliver".
    var calls: [String] = []
    var startListeningCount = 0
    var setAnsweredCalls: [Bool] = []
    var setConfidenceCalls: [String] = []

    /// Board messages that were sent successfully, in order.
    var sent: [BoardReplayCommand] = []
    var didStop = false
    var setAnsweredError: Error?
    var setConfidenceError: Error?
    var sendStrokeBatchError: Error?
    var sendShapeError: Error?
    var undoStrokeError: Error?
    var clearBoardError: Error?

    func startListening() {
        startListeningCount += 1
    }

    func joinRoom(roomId: String, joinToken: String, displayName: String) async throws -> JoinRoomResponse {
        calls.append("join:\(displayName)")
        return joinResponses.isEmpty ? .failure("Room not found") : joinResponses.removeFirst()
    }

    func resumeSession(roomId: String, joinToken: String, studentSessionToken: String) async throws -> JoinRoomResponse {
        calls.append("resume:\(studentSessionToken)")
        return resumeResponses.isEmpty ? .failure("Student session expired") : resumeResponses.removeFirst()
    }

    func reconnect() async throws {
        calls.append("reconnect")
        if !reconnectErrors.isEmpty, let error = reconnectErrors.removeFirst() {
            throw error
        }
    }

    func joinFromWaitingRoom() async throws {}

    func setAnswered(_ hasAnswered: Bool) async throws {
        if let setAnsweredError {
            throw setAnsweredError
        }
        setAnsweredCalls.append(hasAnswered)
    }

    func setConfidence(_ confidenceLevel: String) async throws {
        if let setConfidenceError {
            throw setConfidenceError
        }
        setConfidenceCalls.append(confidenceLevel)
    }

    func sendStrokeBatch(_ batch: StrokeBatch) async throws {
        if let sendStrokeBatchError {
            throw sendStrokeBatchError
        }
        sent.append(.strokeBatch(batch))
    }

    func sendShape(_ shape: WhiteboardShape) async throws {
        if let sendShapeError {
            throw sendShapeError
        }
        sent.append(.shape(shape))
    }

    func undoStroke(_ strokeId: String) async throws {
        if let undoStrokeError {
            throw undoStrokeError
        }
    }

    func clearBoard() async throws {
        if let clearBoardError {
            throw clearBoardError
        }
        sent.append(.clearBoard)
    }

    func stop() {
        didStop = true
    }
}

extension JoinRoomResponse {
    static func joined(
        studentId: String = "student-1",
        displayName: String = "Oliver",
        token: String = "TOKEN-2",
        isLocked: Bool = false,
        question: String? = nil
    ) -> JoinRoomResponse {
        JoinRoomResponse(
            success: true,
            studentId: studentId,
            studentSessionToken: token,
            displayName: displayName,
            roomSettings: nil,
            isLocked: isLocked,
            waitingRoomEnabled: false,
            waitingRoomUnlocked: true,
            currentQuestion: question,
            error: nil
        )
    }

    static func failure(_ error: String) -> JoinRoomResponse {
        JoinRoomResponse(
            success: false,
            studentId: nil,
            studentSessionToken: nil,
            displayName: nil,
            roomSettings: nil,
            isLocked: nil,
            waitingRoomEnabled: nil,
            waitingRoomUnlocked: nil,
            currentQuestion: nil,
            error: error
        )
    }
}
