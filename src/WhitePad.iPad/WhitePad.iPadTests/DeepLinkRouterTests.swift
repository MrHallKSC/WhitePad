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
}
