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

    func testIgnoresMessagesItDoesNotKnow() async throws {
        try await onMain {
            let client = Self.makeClient()
            var lockedCalls = 0
            client.onStudentLocked = { _ in lockedCalls += 1 }

            // e.g. the old waitingRoomStateChanged from a server before 0.7.1
            try await client.handleIncomingRecord(#"{"type":1,"target":"waitingRoomStateChanged","arguments":[{"waitingRoomEnabled":true,"waitingRoomUnlocked":false}]}"#)

            XCTAssertEqual(lockedCalls, 0)
        }
    }

    func testJoinResponseFromAnOlderServerStillDecodes() throws {
        let json = #"{"success":true,"studentId":"s1","studentSessionToken":"t","displayName":"Ana","isLocked":false,"waitingRoomEnabled":false,"waitingRoomUnlocked":true,"currentQuestion":null}"#
        let response = try JSONDecoder().decode(JoinRoomResponse.self, from: Data(json.utf8))
        XCTAssertTrue(response.success)
        XCTAssertEqual(response.displayName, "Ana")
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

    func testDecodesRoomFrozenMessage_WithAndWithoutACountdown() async throws {
        try await onMain {
            let client = Self.makeClient()
            var received: [RoomFrozen] = []
            client.onRoomFrozen = { received.append($0) }

            try await client.handleIncomingRecord(#"{"type":1,"target":"RoomFrozen","arguments":[{"isFrozen":true,"countdownSeconds":10}]}"#)
            try await client.handleIncomingRecord(#"{"type":1,"target":"roomFrozen","arguments":[{"isFrozen":false}]}"#)

            XCTAssertEqual(received, [RoomFrozen(isFrozen: true, countdownSeconds: 10), RoomFrozen(isFrozen: false)])
        }
    }

    func testJoinResponseReadsTheFreezeCountdown_AndOlderServersWithout() throws {
        let decoder = JSONDecoder()
        let current = try decoder.decode(JoinRoomResponse.self, from: Data(#"""
            {"success":true,"studentId":"s","displayName":"Oliver","isLocked":false,
             "roomSettings":{"isLocked":false,"isFrozen":true,"freezeCountdownEndsAt":"2026-12-13T09:00:10Z","maxStudents":28},
             "freezeCountdownSeconds":7}
            """#.utf8))
        XCTAssertEqual(current.roomSettings?.isFrozen, true)
        XCTAssertEqual(current.freezeCountdownSeconds, 7)

        let older = try decoder.decode(JoinRoomResponse.self, from: Data(#"{"success":true,"studentId":"s","displayName":"Oliver"}"#.utf8))
        XCTAssertNil(older.freezeCountdownSeconds)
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

    func testDecodesClassmateStrokeBatchAndSkipsMalformedLenientMessages() async throws {
        try await onMain {
            let client = Self.makeClient()
            var messages: [ClassmateBoardMessage] = []
            client.onClassmateBoard = { messages.append($0) }

            let valid = ##"{"type":1,"target":"ReceiveStrokeBatch","arguments":[{"studentId":"s2","strokeId":"st1","points":[{"x":0.1,"y":0.2,"pressure":0.5}],"color":"#000000","lineWidth":4,"backgroundType":"none","paperColor":"white","isEraser":false,"isComplete":true}]}"##
            try await client.handleIncomingRecord(valid)

            // Malformed classmate payload is skipped leniently without throwing.
            try await client.handleIncomingRecord(#"{"type":1,"target":"ReceiveStrokeBatch","arguments":[{"bad":true}]}"#)
            // SignalR keep-alive ping (type 6) is ignored.
            try await client.handleIncomingRecord(#"{"type":6}"#)

            XCTAssertEqual(messages.count, 1)
            XCTAssertEqual(messages.first?.studentId, "s2")
        }
    }

    @MainActor
    private static func makeClient() -> WhiteboardHubClient {
        WhiteboardHubClient(serverBaseURL: URL(string: "http://localhost:5173")!)
    }
}
