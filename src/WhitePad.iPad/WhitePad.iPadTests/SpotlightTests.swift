import XCTest
@testable import WhitePad_iPad

/// Spotlight: a classmate's board, shown by the teacher on every screen.
final class SpotlightTests: XCTestCase {
    // MARK: Board

    func testStrokeBatchesForTheSameStrokeAreJoined() {
        var board = SpotlightBoard()
        board.apply(.stroke(Self.batch("s1", points: [StrokePoint(x: 0.1, y: 0.1)], isComplete: false)))
        board.apply(.stroke(Self.batch("s1", points: [StrokePoint(x: 0.2, y: 0.2)], isComplete: true)))
        board.apply(.stroke(Self.batch("s2", points: [StrokePoint(x: 0.3, y: 0.3)])))

        XCTAssertEqual(board.drawOrder, ["s1", "s2"])
        XCTAssertEqual(board.strokes["s1"]?.points.count, 2)
    }

    func testEmptyBatchOnlyChangesThePage() {
        var board = SpotlightBoard()
        board.apply(.stroke(Self.batch("bg", points: [], background: "squares", paper: "yellow")))

        XCTAssertEqual(board.background, .squares)
        XCTAssertEqual(board.paperColor, .yellow)
        XCTAssertEqual(board.drawOrder, [])
    }

    func testEraserBatchesAreRecognised() {
        var board = SpotlightBoard()
        board.apply(.stroke(Self.batch("e1", points: [StrokePoint(x: 0.1, y: 0.1)], color: "__WHITEPAD_ERASER__", lineWidth: -20)))

        XCTAssertEqual(board.strokes["e1"]?.isEraser, true)
        XCTAssertEqual(board.strokes["e1"]?.lineWidth, 20)
    }

    func testUndoAndClearAndTyping() {
        var board = SpotlightBoard()
        board.apply(.stroke(Self.batch("s1", points: [StrokePoint(x: 0.1, y: 0.1)])))
        board.apply(.shape(Self.shape("sh1")))
        board.apply(.undo(strokeId: "s1"))
        XCTAssertEqual(board.drawOrder, ["sh1"])

        board.apply(.inputMode(.type))
        board.apply(.text("x = 4"))
        XCTAssertEqual(board.inputMode, .type)
        XCTAssertEqual(board.text, "x = 4")

        board.apply(.clear)
        XCTAssertEqual(board.drawOrder, [])
        XCTAssertEqual(board.text, "")
        XCTAssertEqual(board.inputMode, .type, "a clear keeps the mode")
    }

    // MARK: Session

    func testWatchingAClassmatesBoardBlocksInputAndBuildsTheirBoard() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: "student-2", displayName: nil, showName: false))
            XCTAssertTrue(session.isWatchingSpotlight)
            XCTAssertTrue(session.isInputBlocked)
            XCTAssertNil(session.spotlight?.displayName)

            hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: "student-2", change: .text("x = 4")))
            hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: "student-3", change: .text("not shown")))
            XCTAssertEqual(session.spotlightBoard.text, "x = 4")

            // The teacher's clear of that board reaches the class; it isn't ours to clear.
            hubClient.onBoardCleared?(BoardCleared(studentId: "student-2"))
            XCTAssertEqual(session.spotlightBoard.text, "")
            XCTAssertEqual(session.boardClearRevision, 0)

            // Started by the teacher: the server already asked for the board.
            await Task.yield()
            XCTAssertEqual(hubClient.requestSpotlightBoardCount, 0)

            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: nil, displayName: nil, showName: false))
            XCTAssertFalse(session.isWatchingSpotlight)
            XCTAssertFalse(session.isInputBlocked)
        }
    }

    func testOwnBoardSpotlightedDoesNotBlockDrawing() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: "student-1", displayName: "Oliver", showName: true))

            XCTAssertTrue(session.isOwnBoardSpotlighted)
            XCTAssertFalse(session.isWatchingSpotlight)
            XCTAssertFalse(session.isInputBlocked)
        }
    }

    func testANewSpotlightStartsWithABlankBoard() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)
            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: "student-2"))
            hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: "student-2", change: .text("x = 4")))

            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: "student-3"))

            XCTAssertEqual(session.spotlightBoard, SpotlightBoard())
        }
    }

    func testJoiningDuringASpotlightAsksForTheBoard() async throws {
        try await onMain {
            let hubClient = FakeHubClient()
            var response = JoinRoomResponse.joined()
            response.spotlight = SpotlightChanged(studentId: "student-2", displayName: "Ada", showName: true)

            let session = try StudentRoomSession.make(from: response, joinLink: Self.joinLink, hubClient: hubClient)
            for _ in 0..<5 { await Task.yield() }

            XCTAssertEqual(session.spotlight?.displayName, "Ada")
            XCTAssertEqual(hubClient.requestSpotlightBoardCount, 1)
        }
    }

    func testReconnectingDuringASpotlightAsksForTheBoardAgain() async {
        await onMain {
            let hubClient = FakeHubClient()
            var resumed = JoinRoomResponse.joined(studentId: "student-1")
            resumed.spotlight = SpotlightChanged(studentId: "student-2")
            hubClient.resumeResponses = [resumed]
            let session = StudentRoomSession(
                studentId: "student-1", displayName: "Oliver", joinLink: Self.joinLink, isLocked: false,
                currentQuestion: nil, hubClient: hubClient, studentSessionToken: "TOKEN-1", sleep: { _ in }
            )

            await session.handleConnectionLost()
            for _ in 0..<5 { await Task.yield() }

            XCTAssertTrue(session.isWatchingSpotlight)
            XCTAssertEqual(hubClient.requestSpotlightBoardCount, 1)
        }
    }

    // MARK: Hub messages

    func testDecodesSpotlightAndClassmateBoardMessages() async throws {
        try await onMain {
            let client = WhiteboardHubClient(serverBaseURL: URL(string: "http://localhost:5173")!)
            var spotlights: [SpotlightChanged] = []
            var board: [ClassmateBoardMessage] = []
            client.onSpotlightChanged = { spotlights.append($0) }
            client.onClassmateBoard = { board.append($0) }

            try await client.handleIncomingRecord(#"{"type":1,"target":"spotlightChanged","arguments":[{"studentId":"s2","displayName":null,"showName":false}]}"#)
            try await client.handleIncomingRecord(#"{"type":1,"target":"ReceiveText","arguments":[{"studentId":"s2","text":"x = 4"}]}"#)
            try await client.handleIncomingRecord(#"{"type":1,"target":"StudentInputModeChanged","arguments":[{"studentId":"s2","inputMode":"type"}]}"#)
            try await client.handleIncomingRecord(#"{"type":1,"target":"StrokeUndone","arguments":[{"studentId":"s2","strokeId":"k"}]}"#)
            try await client.handleIncomingRecord(##"{"type":1,"target":"ReceiveStrokeBatch","arguments":[{"studentId":"s2","strokeId":"k","points":[{"x":0.1,"y":0.2,"pressure":0.5}],"color":"#000000","lineWidth":4,"backgroundType":"none","paperColor":"white","isEraser":false,"isComplete":true}]}"##)
            // Something this app can't read is skipped, not a dropped connection.
            try await client.handleIncomingRecord(#"{"type":1,"target":"ReceiveShape","arguments":[{"studentId":"s2","shapeId":"x","type":"hexagon"}]}"#)

            XCTAssertEqual(spotlights, [SpotlightChanged(studentId: "s2", displayName: nil, showName: false)])
            XCTAssertEqual(board.map(\.change), [.text("x = 4"), .inputMode(.type), .undo(strokeId: "k"), .stroke(StrokeBatch(
                studentId: "s2", strokeId: "k", points: [StrokePoint(x: 0.1, y: 0.2, pressure: 0.5)], isComplete: true
            ))])
        }
    }

    // MARK: Helpers

    private static func batch(
        _ id: String, points: [StrokePoint], color: String = "#000000", lineWidth: Double = 4,
        background: String = "none", paper: String = "white", isComplete: Bool = true
    ) -> StrokeBatch {
        StrokeBatch(studentId: "student-2", strokeId: id, points: points, color: color, lineWidth: lineWidth,
                    backgroundType: background, paperColor: paper, isComplete: isComplete)
    }

    private static func shape(_ id: String) -> WhiteboardShape {
        WhiteboardShape(shapeId: id, studentId: "student-2", type: .line,
                        points: [StrokePoint(x: 0, y: 0), StrokePoint(x: 1, y: 1)], color: "#000000", lineWidth: 4,
                        backgroundType: .none, paperColor: .white, isComplete: true)
    }

    private static let joinLink = JoinLink(
        serverBaseURL: URL(string: "http://localhost:5173")!,
        roomId: "room-1",
        joinToken: "TOKEN",
        sourceURL: URL(string: "http://localhost:5173/join?roomId=room-1&token=TOKEN")!
    )

    @MainActor
    private static func makeSession(hubClient: FakeHubClient) -> StudentRoomSession {
        StudentRoomSession(
            studentId: "student-1", displayName: "Oliver", joinLink: joinLink, isLocked: false,
            currentQuestion: nil, hubClient: hubClient, studentSessionToken: "TOKEN-1"
        )
    }
}
