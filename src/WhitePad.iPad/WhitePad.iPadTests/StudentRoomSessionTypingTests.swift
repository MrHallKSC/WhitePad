import XCTest
@testable import WhitePad_iPad

/// Typed answers and "Pens down" (with and without the countdown).
final class StudentRoomSessionTypingTests: XCTestCase {
    // MARK: Typing

    func testTypingSendsTheWholeAnswerOnceTypingPauses() async {
        await onMain {
            let (session, hubClient, timer) = Self.makeSession()

            session.updateText("x")
            session.updateText("x =")
            session.updateText("x = 4")
            await timer.settle()
            XCTAssertEqual(hubClient.sendTextCalls, [], "nothing is sent while typing")
            XCTAssertEqual(timer.requested.last, StudentRoomSession.textSendDelay)

            await timer.fireAll()

            XCTAssertEqual(hubClient.sendTextCalls, ["x = 4"])
            XCTAssertEqual(session.text, "x = 4")

            // No change, nothing more to send.
            session.updateText("x = 4")
            await timer.fireAll()
            XCTAssertEqual(hubClient.sendTextCalls, ["x = 4"])
        }
    }

    func testTypedAnswerIsLimitedToTheServersMaximum() async {
        await onMain {
            let (session, _, _) = Self.makeSession()

            session.updateText(String(repeating: "a", count: StudentRoomSession.maxTextLength + 50))

            XCTAssertEqual(session.text.count, StudentRoomSession.maxTextLength)
        }
    }

    func testSwitchingModeTellsTheTeacherOnce() async {
        await onMain {
            let (session, hubClient, _) = Self.makeSession()

            await session.setInputMode(.type)
            await session.setInputMode(.type)
            XCTAssertEqual(session.inputMode, .type)

            await session.setInputMode(.draw)

            XCTAssertEqual(hubClient.setInputModeCalls, ["type", "draw"])
        }
    }

    func testLockedStudentCannotTypeOrSwitchMode() async {
        await onMain {
            let (session, hubClient, _) = Self.makeSession(isLocked: true)

            session.updateText("x")
            await session.setInputMode(.type)
            await session.clearText()

            XCTAssertEqual(session.text, "")
            XCTAssertEqual(session.inputMode, .draw)
            XCTAssertEqual(hubClient.log, [])
        }
    }

    func testClearWhileTypingEmptiesTheAnswerStraightAway() async {
        await onMain {
            let (session, hubClient, timer) = Self.makeSession()
            session.updateText("x = 4")
            await timer.fireAll()

            await session.clearText()

            XCTAssertEqual(session.text, "")
            XCTAssertEqual(hubClient.sendTextCalls, ["x = 4", ""])
        }
    }

    func testClearingTheDrawingSendsTheTypedAnswerAgain() async {
        await onMain {
            let (session, hubClient, timer) = Self.makeSession()
            session.updateText("x = 4")
            await timer.fireAll()

            await session.clearBoard()

            // The teacher's clear blanks their copy of the typed answer too.
            XCTAssertEqual(hubClient.log, ["text:x = 4", "clear", "text:x = 4"])
            XCTAssertEqual(session.text, "x = 4")
        }
    }

    func testTeacherClearingTheBoardAlsoClearsTheTypedAnswer() async {
        await onMain {
            let (session, hubClient, timer) = Self.makeSession()
            session.updateText("x = 4")

            hubClient.onBoardCleared?(BoardCleared(studentId: "student-1"))
            await timer.fireAll()

            XCTAssertEqual(session.text, "")
            XCTAssertEqual(session.boardClearRevision, 1)
            XCTAssertEqual(hubClient.sendTextCalls, [], "the pending send was dropped")
        }
    }

    func testReplaySendsTheBoardThenTheModeAndTypedAnswer() async {
        await onMain {
            let (session, hubClient, _) = Self.makeSession()
            await session.setInputMode(.type)
            session.updateText("x = 4")
            hubClient.log = []

            await session.replayBoard([.clearBoard])

            XCTAssertEqual(hubClient.log, ["clear", "mode:type", "text:x = 4"])
        }
    }

    func testReplayWithNoTypedAnswerSendsOnlyTheMode() async {
        await onMain {
            let (session, hubClient, _) = Self.makeSession()

            await session.replayBoard([.clearBoard])

            XCTAssertEqual(hubClient.log, ["clear", "mode:draw"])
        }
    }

    // MARK: Pens down

    func testPensDownStraightAwayBlocksInputAndPensUpLiftsIt() async {
        await onMain {
            let (session, hubClient, _) = Self.makeSession()

            hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true))
            XCTAssertTrue(session.isPensDown)
            XCTAssertTrue(session.isInputBlocked)
            XCTAssertNil(session.pensDownCountdownEndsAt)

            session.updateText("too late")
            XCTAssertEqual(session.text, "")

            hubClient.onRoomFrozen?(RoomFrozen(isFrozen: false))
            XCTAssertFalse(session.isPensDown)
            XCTAssertFalse(session.isInputBlocked)
        }
    }

    func testCountdownLetsTheStudentFinishThenPutsPensDown() async throws {
        try await onMain {
            let (session, hubClient, timer) = Self.makeSession()

            hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true, countdownSeconds: 10))
            await timer.settle()

            XCTAssertFalse(session.isPensDown)
            XCTAssertFalse(session.isInputBlocked)
            let endsAt = try XCTUnwrap(session.pensDownCountdownEndsAt)
            XCTAssertEqual(endsAt.timeIntervalSinceNow, 10, accuracy: 1)
            XCTAssertEqual(timer.requested, [10])

            session.updateText("just in time")
            XCTAssertEqual(session.text, "just in time")

            await timer.fireAll()

            XCTAssertTrue(session.isPensDown)
            XCTAssertNil(session.pensDownCountdownEndsAt)
        }
    }

    func testPensUpDuringTheCountdownCancelsIt() async {
        await onMain {
            let (session, hubClient, timer) = Self.makeSession()
            hubClient.onRoomFrozen?(RoomFrozen(isFrozen: true, countdownSeconds: 10))

            hubClient.onRoomFrozen?(RoomFrozen(isFrozen: false))
            await timer.fireAll()

            XCTAssertFalse(session.isPensDown)
            XCTAssertNil(session.pensDownCountdownEndsAt)
        }
    }

    func testJoiningDuringACountdownPicksUpTheTimeLeft() throws {
        try onMainSync {
            let response = JoinRoomResponse(
                success: true,
                studentId: "student-1",
                studentSessionToken: "TOKEN",
                displayName: "Oliver",
                roomSettings: RoomSettings(isLocked: false, isFrozen: true, maxStudents: 28),
                isLocked: false,
                currentQuestion: nil,
                freezeCountdownSeconds: 4,
                joinToken: nil,
                error: nil
            )

            let session = try StudentRoomSession.make(from: response, joinLink: Self.joinLink, hubClient: FakeHubClient())

            XCTAssertFalse(session.isPensDown)
            let endsAt = try XCTUnwrap(session.pensDownCountdownEndsAt)
            XCTAssertEqual(endsAt.timeIntervalSinceNow, 4, accuracy: 1)
        }
    }

    func testJoiningWhenPensAreDownStartsBlocked() throws {
        try onMainSync {
            let response = JoinRoomResponse(
                success: true,
                studentId: "student-1",
                studentSessionToken: "TOKEN",
                displayName: "Oliver",
                roomSettings: RoomSettings(isLocked: false, isFrozen: true, maxStudents: 28),
                isLocked: false,
                currentQuestion: nil,
                joinToken: nil,
                error: nil
            )

            let session = try StudentRoomSession.make(from: response, joinLink: Self.joinLink, hubClient: FakeHubClient())

            XCTAssertTrue(session.isPensDown)
            XCTAssertNil(session.pensDownCountdownEndsAt)
        }
    }

    // MARK: Helpers

    /// Stands in for the session's timers: each wait is held until fireAll().
    @MainActor
    final class ManualTimer {
        private var waiting: [(seconds: TimeInterval, continuation: CheckedContinuation<Void, Error>)] = []
        private(set) var requested: [TimeInterval] = []

        func wait(_ seconds: TimeInterval) async throws {
            requested.append(seconds)
            try await withCheckedThrowingContinuation { continuation in
                waiting.append((seconds, continuation))
            }
        }

        /// Lets newly started tasks run up to their wait.
        func settle() async {
            for _ in 0..<20 {
                await Task.yield()
            }
        }

        /// Ends every pending wait, then lets the woken tasks run.
        func fireAll() async {
            await settle()
            let pending = waiting
            waiting = []
            for item in pending {
                item.continuation.resume()
            }
            await settle()
        }
    }

    private static let joinLink = JoinLink(
        serverBaseURL: URL(string: "http://localhost:5173")!,
        roomId: "room-1",
        joinToken: "TOKEN",
        sourceURL: URL(string: "http://localhost:5173/join?roomId=room-1&token=TOKEN")!
    )

    @MainActor
    private static func makeSession(isLocked: Bool = false) -> (StudentRoomSession, FakeHubClient, ManualTimer) {
        let hubClient = FakeHubClient()
        let timer = ManualTimer()
        let session = StudentRoomSession(
            studentId: "student-1",
            displayName: "Oliver",
            joinLink: joinLink,
            isLocked: isLocked,
            currentQuestion: nil,
            hubClient: hubClient,
            studentSessionToken: "TOKEN-1",
            wait: { try await timer.wait($0) }
        )
        return (session, hubClient, timer)
    }
}
