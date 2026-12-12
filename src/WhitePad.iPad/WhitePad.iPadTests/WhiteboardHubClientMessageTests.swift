import XCTest
@testable import WhitePad_iPad

final class WhiteboardHubClientMessageTests: XCTestCase {
    func testDecodesStudentLockedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var received: StudentLocked?
            client.onStudentLocked = { received = $0 }

            try await client.handleIncomingRecord(#"{"type":1,"target":"studentLocked","arguments":[{"studentId":"student-1","isLocked":true}]}"#)

            XCTAssertEqual(received, StudentLocked(studentId: "student-1", isLocked: true))
        }
    }

    func testDecodesWaitingRoomStateChangedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var received: WaitingRoomStateChanged?
            client.onWaitingRoomStateChanged = { received = $0 }

            try await client.handleIncomingRecord(#"{"type":1,"target":"waitingRoomStateChanged","arguments":[{"waitingRoomEnabled":true,"waitingRoomUnlocked":false}]}"#)

            XCTAssertEqual(received, WaitingRoomStateChanged(waitingRoomEnabled: true, waitingRoomUnlocked: false))
        }
    }

    func testDecodesQuestionChangedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var received: QuestionChanged?
            client.onQuestionChanged = { received = $0 }

            try await client.handleIncomingRecord(#"{"type":1,"target":"questionChanged","arguments":[{"question":"Explain your answer"}]}"#)

            XCTAssertEqual(received, QuestionChanged(question: "Explain your answer"))
        }
    }

    func testDecodesKickedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var wasKicked = false
            client.onKicked = { wasKicked = true }

            try await client.handleIncomingRecord(#"{"type":1,"target":"kicked","arguments":[]}"#)

            XCTAssertTrue(wasKicked)
        }
    }

    func testDecodesResyncRequestedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var resyncCount = 0
            client.onResyncRequested = { resyncCount += 1 }

            try await client.handleIncomingRecord(#"{"type":1,"target":"resyncRequested","arguments":[]}"#)

            XCTAssertEqual(resyncCount, 1)
        }
    }

    func testDecodesBoardClearedMessage() async throws {
        try await onMain {
            let client = Self.makeClient()
            var received: BoardCleared?
            client.onBoardCleared = { received = $0 }

            try await client.handleIncomingRecord(#"{"type":1,"target":"boardCleared","arguments":[{"studentId":"student-1"}]}"#)

            XCTAssertEqual(received, BoardCleared(studentId: "student-1"))
        }
    }

    func testIgnoresCompletionMessages() async throws {
        try await onMain {
            let client = Self.makeClient()
            var wasKicked = false
            client.onKicked = { wasKicked = true }

            try await client.handleIncomingRecord(#"{"type":3,"invocationId":"1","result":{}}"#)

            XCTAssertFalse(wasKicked)
        }
    }

    @MainActor
    private static func makeClient() -> WhiteboardHubClient {
        WhiteboardHubClient(serverBaseURL: URL(string: "http://localhost:5173")!)
    }
}
