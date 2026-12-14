import XCTest
@testable import WhitePad_iPad

final class StudentRoomSessionReconnectTests: XCTestCase {
    // MARK: Building the session from the join response

    func testMakeFromJoinResponseHonoursLockAndKeepsSessionToken() async throws {
        try await onMain {
            let hubClient = FakeHubClient()
            let session = try StudentRoomSession.make(
                from: .joined(token: "TOKEN-1", isLocked: true, question: "2 + 2?"),
                joinLink: Self.joinLink,
                hubClient: hubClient
            )

            XCTAssertTrue(session.isLocked)
            XCTAssertEqual(session.currentQuestion, "2 + 2?")

            // The token is used when the connection drops.
            hubClient.resumeResponses = [.joined()]
            await session.handleConnectionLost()
            XCTAssertEqual(hubClient.calls, ["reconnect", "resume:TOKEN-1"])
        }
    }

    func testMakeFromFailedJoinResponseThrows() throws {
        try onMainSync {
            XCTAssertThrowsError(try StudentRoomSession.make(
                from: .failure("Room is full"),
                joinLink: Self.joinLink,
                hubClient: FakeHubClient()
            ))
        }
    }

    // MARK: Retry schedule

    func testReconnectDelayMatchesWebSchedule() {
        XCTAssertEqual((0..<7).map(StudentRoomSession.reconnectDelay(attempt:)), [0, 1, 2, 5, 10, 10, 10])
    }

    // MARK: Reconnect flow

    func testConnectionLostResumesSameStudentAndRequestsRedraw() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.resumeResponses = [.joined(studentId: "student-1", isLocked: true)]
            let (session, _) = Self.makeSession(hubClient: hubClient)
            session.confidenceLevel = .green

            hubClient.onConnectionLost?()
            await Self.waitUntil { session.resyncRevision == 1 }

            XCTAssertEqual(hubClient.calls, ["reconnect", "resume:TOKEN-1"])
            XCTAssertEqual(hubClient.startListeningCount, 1)
            XCTAssertFalse(session.isReconnecting)
            XCTAssertEqual(session.studentId, "student-1")
            XCTAssertTrue(session.isLocked, "lock state comes from the server on resume")
            XCTAssertEqual(hubClient.setConfidenceCalls, [], "same seat: the server kept the confidence level")
        }
    }

    func testExpiredSessionRejoinsUnderSameNameAndResendsState() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.resumeResponses = [.failure("Student session expired")]
            hubClient.joinResponses = [.joined(studentId: "student-9", displayName: "Oliver", token: "TOKEN-9")]
            let (session, _) = Self.makeSession(hubClient: hubClient)
            session.confidenceLevel = .amber
            session.hasAnswered = true

            await session.handleConnectionLost()

            XCTAssertEqual(hubClient.calls, ["reconnect", "resume:TOKEN-1", "join:Oliver"])
            XCTAssertEqual(session.studentId, "student-9")
            XCTAssertEqual(hubClient.setConfidenceCalls, ["amber"])
            XCTAssertEqual(hubClient.setAnsweredCalls, [true])
            XCTAssertEqual(session.resyncRevision, 1)

            // The new token is used next time.
            hubClient.calls = []
            hubClient.resumeResponses = [.joined(studentId: "student-9", token: "TOKEN-9")]
            await session.handleConnectionLost()
            XCTAssertEqual(hubClient.calls, ["reconnect", "resume:TOKEN-9"])
        }
    }

    func testANewJoinCodeFromTheServerIsUsedForLaterRejoins() async {
        await onMain {
            let hubClient = FakeHubClient()
            // The teacher made a new join code; resuming still works and tells us the new one.
            hubClient.resumeResponses = [.joined(studentId: "student-1", token: "TOKEN-1", joinToken: "NEWCODE2")]
            let (session, _) = Self.makeSession(hubClient: hubClient)
            let originalToken = session.joinLink.joinToken

            await session.handleConnectionLost()
            XCTAssertEqual(session.joinLink.joinToken, "NEWCODE2")
            XCTAssertEqual(session.joinLink.roomId, Self.joinLink.roomId)

            // Later the seat has expired: the rejoin uses the new code, not the old link's.
            hubClient.joinTokensUsed = []
            hubClient.resumeResponses = [.failure("Student session expired")]
            hubClient.joinResponses = [.joined(studentId: "student-3", token: "TOKEN-3")]
            await session.handleConnectionLost()

            XCTAssertEqual(hubClient.joinTokensUsed, ["NEWCODE2", "NEWCODE2"])
            XCTAssertNotEqual(originalToken, "NEWCODE2")
            XCTAssertEqual(session.joinLink.joinToken, "NEWCODE2", "a response without joinToken (older server) keeps the current one")
        }
    }

    func testKeepsRetryingWhileOfflineUsingTheSchedule() async {
        await onMain {
            let hubClient = FakeHubClient()
            let offline = WhitePadError.connectionFailed("offline")
            hubClient.reconnectErrors = [offline, offline, offline, offline, nil]
            hubClient.resumeResponses = [.joined()]
            let (session, delays) = Self.makeSession(hubClient: hubClient)

            await session.handleConnectionLost()

            XCTAssertEqual(delays.values, [0, 1, 2, 5, 10])
            XCTAssertEqual(hubClient.calls.filter { $0 == "reconnect" }.count, 5)
            XCTAssertEqual(session.resyncRevision, 1)
            XCTAssertNil(session.endedReason)
        }
    }

    func testRevocationEndsReconnectWithoutReplayingWork() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.reconnectErrors = [WhitePadError.signInRequired("Sign in again")]
            let (session, _) = Self.makeSession(hubClient: hubClient)
            await session.handleConnectionLost()
            XCTAssertEqual(session.endedReason, "Sign in again")
            XCTAssertTrue(session.needsSignIn)
            XCTAssertEqual(hubClient.calls.filter { $0 == "reconnect" }.count, 1)
            XCTAssertTrue(hubClient.didStop)
            XCTAssertEqual(session.resyncRevision, 0)
        }
    }

    func testRoomGoneEndsSessionWithoutRedraw() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.resumeResponses = [.failure("Room not found")]
            hubClient.joinResponses = [.failure("Room not found")]
            let (session, _) = Self.makeSession(hubClient: hubClient)

            await session.handleConnectionLost()

            XCTAssertEqual(session.endedReason, "Room not found")
            XCTAssertTrue(hubClient.didStop)
            XCTAssertEqual(hubClient.startListeningCount, 0)
            XCTAssertEqual(session.resyncRevision, 0)
            XCTAssertFalse(session.isReconnecting)
        }
    }

    func testQuestionChangedWhileOfflineResetsAnswered() async {
        await onMain {
            let hubClient = FakeHubClient()
            hubClient.resumeResponses = [.joined(question: "New question")]
            let (session, _) = Self.makeSession(hubClient: hubClient, question: "Old question")
            session.hasAnswered = true

            await session.handleConnectionLost()

            XCTAssertEqual(session.currentQuestion, "New question")
            XCTAssertFalse(session.hasAnswered)
        }
    }

    func testCloseStopsRetrying() async {
        await onMain {
            let hubClient = FakeHubClient()
            let offline = WhitePadError.connectionFailed("offline")
            hubClient.reconnectErrors = Array(repeating: offline, count: 100)
            var session: StudentRoomSession?
            var sleeps = 0
            session = StudentRoomSession(
                studentId: "student-1",
                displayName: "Oliver",
                joinLink: Self.joinLink,
                isLocked: false,
                currentQuestion: nil,
                hubClient: hubClient,
                studentSessionToken: "TOKEN-1",
                sleep: { _ in
                    sleeps += 1
                    if sleeps == 3 { session?.close() }
                }
            )

            await session?.handleConnectionLost()

            XCTAssertEqual(hubClient.calls.filter { $0 == "reconnect" }.count, 2)
            XCTAssertTrue(hubClient.didStop)
            XCTAssertEqual(session?.isReconnecting, false)
        }
    }

    func testKickedStudentDoesNotReconnect() async {
        await onMain {
            let hubClient = FakeHubClient()
            let (session, _) = Self.makeSession(hubClient: hubClient)
            hubClient.onKicked?()

            await session.handleConnectionLost()

            XCTAssertEqual(hubClient.calls, [])
        }
    }

    func testReplacedSessionStopsWithoutFallingBackToJoin() async {
        await onMain {
            let hubClient = FakeHubClient()
            var replaced = JoinRoomResponse.failure("You joined this room on another device.")
            replaced.replaced = true
            hubClient.resumeResponses = [replaced]
            let (session, _) = Self.makeSession(hubClient: hubClient)

            await session.handleConnectionLost()

            XCTAssertEqual(hubClient.calls, ["reconnect", "resume:TOKEN-1"])
            XCTAssertTrue(hubClient.didStop)
            XCTAssertEqual(session.endedReason, "You joined this room on another device.")
        }
    }

    // MARK: Helpers

    @MainActor
    final class Delays {
        var values: [TimeInterval] = []
    }

    private static let joinLink = JoinLink(
        serverBaseURL: URL(string: "http://localhost:5173")!,
        roomId: "room-1",
        joinToken: "TOKEN",
        sourceURL: URL(string: "http://localhost:5173/join?roomId=room-1&token=TOKEN")!
    )

    @MainActor
    private static func makeSession(
        hubClient: FakeHubClient,
        question: String? = nil
    ) -> (StudentRoomSession, Delays) {
        let delays = Delays()
        let session = StudentRoomSession(
            studentId: "student-1",
            displayName: "Oliver",
            joinLink: joinLink,
            isLocked: false,
            currentQuestion: question,
            hubClient: hubClient,
            studentSessionToken: "TOKEN-1",
            sleep: { delays.values.append($0) }
        )
        return (session, delays)
    }

    /// Lets the reconnect Task started by onConnectionLost run.
    @MainActor
    private static func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<1_000 where !condition() {
            await Task.yield()
        }
    }
}
