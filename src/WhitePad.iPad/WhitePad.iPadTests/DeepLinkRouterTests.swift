import XCTest
@testable import WhitePad_iPad

final class DeepLinkRouterTests: XCTestCase {
    private let router = DeepLinkRouter(allowedServers: [
        "https://localhost:5173", "https://whitepad.local:5001", "https://192.168.1.20:5173"
    ])

    func testParsesWebJoinLinkWithRoomId() throws {
        let link = try router.parse("https://localhost:5173/join?roomId=room-123&token=ABC123")

        XCTAssertEqual(link.serverBaseURL.absoluteString, "https://localhost:5173")
        XCTAssertEqual(link.roomId, "room-123")
        XCTAssertEqual(link.joinToken, "ABC123")
    }

    func testParsesLegacyRoomQueryName() throws {
        let link = try router.parse("https://whitepad.local:5001/join?room=legacy-room&token=TOKEN")

        XCTAssertEqual(link.serverBaseURL.absoluteString, "https://whitepad.local:5001")
        XCTAssertEqual(link.roomId, "legacy-room")
        XCTAssertEqual(link.joinToken, "TOKEN")
    }

    func testParsesCustomSchemeJoinLink() throws {
        let link = try router.parse("whitepad://join?roomId=room-123&token=ABC123&server=https%3A%2F%2F192.168.1.20%3A5173")

        XCTAssertEqual(link.serverBaseURL.absoluteString, "https://192.168.1.20:5173")
        XCTAssertEqual(link.roomId, "room-123")
        XCTAssertEqual(link.joinToken, "ABC123")
    }

    func testBothLinkFormatsRequireAnExactApprovedHTTPSOrigin() throws {
        let restricted = DeepLinkRouter(allowedServers: ["https://board.example"])
        let path = "/join?roomId=room&token=ABC"
        XCTAssertNoThrow(try restricted.parse("https://BOARD.example:443" + path))
        XCTAssertThrowsError(try DeepLinkRouter(allowedServers: []).parse("https://board.example" + path))
        for address in ["http://board.example", "https://board.example.other", "https://name@board.example",
                        "https://board.example:8443", "https://other.example"] {
            XCTAssertThrowsError(try restricted.parse(address + path))
            XCTAssertThrowsError(try restricted.parse("whitepad://join?roomId=room&token=ABC&server=" + address))
        }
        XCTAssertThrowsError(try restricted.parse("whitepad://join?roomId=room&token=ABC&server=https://board.example/path"))
    }

    func testRejectsMissingRoomId() {
        XCTAssertThrowsError(try router.parse("https://localhost:5173/join?token=ABC123")) { error in
            XCTAssertEqual((error as? WhitePadError)?.message, "The join link is missing a room ID.")
        }
    }

    func testRejectsMissingToken() {
        XCTAssertThrowsError(try router.parse("https://localhost:5173/join?roomId=room-123")) { error in
            XCTAssertEqual((error as? WhitePadError)?.message, "The join link is missing a room token.")
        }
    }

    func testRejectsCustomSchemeWithoutServer() {
        XCTAssertThrowsError(try router.parse("whitepad://join?roomId=room-123&token=ABC123")) { error in
            XCTAssertEqual((error as? WhitePadError)?.message, "The app link is missing a valid server address.")
        }
    }

    func testIncomingDeepLinksProtectActiveSessionAndCloseOnRoomSwitch() async throws {
        try await onMain {
            let hubClient = FakeHubClient()
            hubClient.joinResponses = [.joined(studentId: "s1", displayName: "Ada", token: "TOK1")]
            let appRouter = AppRouter(
                makeHubClient: { _, _ in hubClient },
                demoScene: nil
            )
            let initialLink = JoinLink(
                serverBaseURL: URL(string: "https://whiteboard.mrhall.dev")!,
                roomId: "room-1",
                joinToken: "OLDTOK",
                sourceURL: URL(string: "https://whiteboard.mrhall.dev/join?roomId=room-1&token=OLDTOK")!
            )
            try await appRouter.join(joinLink: initialLink, displayName: "Ada")
            guard case .joined = appRouter.phase else { return XCTFail("Expected joined phase") }

            // Malformed or unapproved external URL leaves the active board intact and running.
            appRouter.handleIncomingURL(URL(string: "whitepad://join?roomId=bad&token=x&server=https://evil.example")!)
            guard case .joined = appRouter.phase else { return XCTFail("Invalid deep link should not disrupt active room") }
            XCTAssertFalse(hubClient.didStop)

            // A valid join link cleanly stops the previous session/socket before switching.
            appRouter.handleIncomingURL(URL(string: "https://whiteboard.mrhall.dev/join?roomId=room-2&token=NEWTOK")!)
            guard case .resolvingJoinLink(let nextLink) = appRouter.phase else {
                return XCTFail("Expected resolvingJoinLink after valid deep link")
            }
            XCTAssertEqual(nextLink.roomId, "room-2")
            XCTAssertTrue(hubClient.didStop)
        }
    }
}
