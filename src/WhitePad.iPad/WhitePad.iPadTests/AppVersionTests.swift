import XCTest
@testable import WhitePad_iPad

final class AppVersionTests: XCTestCase {
    func testFormatsVersionAndBuild() {
        XCTAssertEqual(AppVersion.format(version: "0.1.0", build: "1"), "v0.1.0 (1)")
    }

    func testLeavesOutAMissingBuildNumber() {
        XCTAssertEqual(AppVersion.format(version: "0.1.0", build: nil), "v0.1.0")
        XCTAssertEqual(AppVersion.format(version: "0.1.0", build: " "), "v0.1.0")
    }

    func testMissingVersion() {
        XCTAssertEqual(AppVersion.format(version: nil, build: "1"), "unknown version")
    }
}
