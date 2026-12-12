import XCTest
@testable import WhitePad_iPad

/// Exercises the real WhiteboardHubClient (negotiate, handshake, join, resume,
/// keep-alive, dead-connection watchdog) against a real server behind a proxy
/// that can simulate Wi-Fi trouble. Run via `node IntegrationTests/harness.mjs`;
/// skipped when run without it.
final class HubClientIntegrationTests: XCTestCase {
    func testDroppedConnectionIsReportedAndSessionResumes() async throws {
        let env = try IntegrationEnvironment()
        try await onMain {
            let client = WhiteboardHubClient(serverBaseURL: env.server)
            defer { client.stop() }
            var lostCount = 0
            client.onConnectionLost = { lostCount += 1 }

            let joined = try await client.joinRoom(roomId: env.roomId, joinToken: env.joinToken, displayName: "Drop test")
            XCTAssertTrue(joined.success, joined.error ?? "")
            let studentId = try XCTUnwrap(joined.studentId)
            let token = try XCTUnwrap(joined.studentSessionToken)
            client.startListening()

            try await env.proxy("drop")
            try await waitUntil(timeout: 10) { lostCount == 1 }

            // Still offline: reconnecting fails rather than hanging.
            do {
                try await client.reconnect()
                XCTFail("reconnect should fail while the network is down")
            } catch {}

            try await env.proxy("restore")
            try await client.reconnect()
            let resumed = try await client.resumeSession(roomId: env.roomId, joinToken: env.joinToken, studentSessionToken: token)
            XCTAssertTrue(resumed.success, resumed.error ?? "")
            XCTAssertEqual(resumed.studentId, studentId)
            client.startListening()

            try await client.sendStrokeBatch(StrokeBatch(studentId: studentId, strokeId: "it-1", points: [StrokePoint(x: 0.5, y: 0.5)], isComplete: true))
            XCTAssertEqual(lostCount, 1, "stop() and reconnect() must not report a lost connection")
        }
    }

    func testSilentNetworkLossIsDetectedByWatchdog() async throws {
        let env = try IntegrationEnvironment()
        try await onMain {
            let client = WhiteboardHubClient(serverBaseURL: env.server)
            defer { client.stop() }
            var lostCount = 0
            client.onConnectionLost = { lostCount += 1 }

            let joined = try await client.joinRoom(roomId: env.roomId, joinToken: env.joinToken, displayName: "Silent test")
            XCTAssertTrue(joined.success, joined.error ?? "")
            client.startListening()

            // Sockets stay open but nothing gets through, like Wi-Fi going out of range.
            try await env.proxy("blackhole")
            defer { Task { try? await env.proxy("restore") } }

            let limit = WhiteboardHubClient.serverTimeout + 10
            try await waitUntil(timeout: limit) { lostCount == 1 }
        }
    }
}

private struct IntegrationEnvironment: Sendable {
    let server: URL
    let control: URL
    let roomId: String
    let joinToken: String

    init() throws {
        let env = ProcessInfo.processInfo.environment
        guard let server = env["WHITEPAD_IT_SERVER"].flatMap(URL.init(string:)),
              let control = env["WHITEPAD_IT_CONTROL"].flatMap(URL.init(string:)),
              let roomId = env["WHITEPAD_IT_ROOM"],
              let joinToken = env["WHITEPAD_IT_TOKEN"] else {
            throw XCTSkip("Run through IntegrationTests/harness.mjs to start a server.")
        }
        self.server = server
        self.control = control
        self.roomId = roomId
        self.joinToken = joinToken
    }

    func proxy(_ mode: String) async throws {
        var request = URLRequest(url: control.appendingPathComponent(mode))
        request.httpMethod = "POST"
        _ = try await URLSession.shared.data(for: request)
    }
}

@MainActor
private func waitUntil(timeout: TimeInterval, _ condition: @MainActor () -> Bool) async throws {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition() {
        if Date() > deadline {
            XCTFail("Timed out after \(Int(timeout))s")
            return
        }
        try await Task.sleep(nanoseconds: 100_000_000)
    }
}

private extension XCTestCase {
    // See WhitePad.iPadTests/MainActorTestSupport.swift for why tests hop like this.
    func onMain(_ body: @MainActor () async throws -> Void) async rethrows {
        try await body()
    }
}
