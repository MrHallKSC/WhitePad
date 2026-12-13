import XCTest
@testable import WhitePad_iPad

/// Board shape (BoardShape, and the session keeping it): the same rules as the
/// web app's shared/boardShape.ts.
final class BoardShapeTests: XCTestCase {
    func testFitFillsAnAreaOfTheSameShape() {
        let rect = BoardShape.fit(area: CGSize(width: 1180, height: 820), aspect: 1180.0 / 820.0)
        XCTAssertEqual(rect, CGRect(x: 0, y: 0, width: 1180, height: 820))
    }

    func testALandscapeBoardOnAPortraitScreenHasMarginsAboveAndBelow() {
        let rect = BoardShape.fit(area: CGSize(width: 820, height: 1180), aspect: 1180.0 / 820.0)
        XCTAssertEqual(rect.width, 820)
        XCTAssertEqual(rect.height, 820 * 820 / 1180, accuracy: 1e-9)
        XCTAssertEqual(rect.minX, 0)
        XCTAssertEqual(rect.midY, 590, accuracy: 1e-9)
    }

    func testAPortraitBoardOnALandscapeScreenHasMarginsAtTheSides() {
        let rect = BoardShape.fit(area: CGSize(width: 1200, height: 600), aspect: 0.75)
        XCTAssertEqual(rect, CGRect(x: 375, y: 0, width: 450, height: 600))
        XCTAssertEqual(BoardShape.fit(area: .zero, aspect: 1.5), .zero)
    }

    func testAnEmptyBoardFollowsTheScreenAndOneWithInkKeepsItsShape() {
        XCTAssertEqual(BoardShape.next(current: nil, screenAspect: 1.44, boardHasInk: false), 1.44)
        XCTAssertEqual(BoardShape.next(current: 1.44, screenAspect: 0.69, boardHasInk: false), 0.69)
        XCTAssertEqual(BoardShape.next(current: 1.44, screenAspect: 0.69, boardHasInk: true), 1.44)
        XCTAssertEqual(BoardShape.next(current: nil, screenAspect: 1.33, boardHasInk: true), 1.33)
        XCTAssertEqual(BoardShape.next(current: 1.33, screenAspect: .nan, boardHasInk: false), 1.33)
        XCTAssertEqual(BoardShape.next(current: 1.33, screenAspect: 10, boardHasInk: false), 1.33)
    }

    func testTheSessionSendsItsShapeAndKeepsItOnceThereIsInk() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)

            session.updateBoardShape(screen: CGSize(width: 1180, height: 820), boardHasInk: false)
            XCTAssertEqual(session.boardAspect ?? 0, 1180.0 / 820.0, accuracy: 1e-9)

            // Rotated with a drawing on the board: the shape stays.
            session.updateBoardShape(screen: CGSize(width: 820, height: 1180), boardHasInk: true)
            XCTAssertEqual(session.boardAspect ?? 0, 1180.0 / 820.0, accuracy: 1e-9)

            // Cleared: it takes the portrait shape.
            session.updateBoardShape(screen: CGSize(width: 820, height: 1180), boardHasInk: false)
            XCTAssertEqual(session.boardAspect ?? 0, 820.0 / 1180.0, accuracy: 1e-9)

            for _ in 0..<50 { await Task.yield() }
            XCTAssertEqual(hubClient.setBoardAspectCalls.count, 2)
        }
    }

    func testAShownBoardKeepsItsShape() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient)
            hubClient.onSpotlightChanged?(SpotlightChanged(studentId: "student-2", boardAspect: 0.75))
            XCTAssertEqual(session.spotlightBoard.aspect, 0.75)

            hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: "student-2", change: .aspect(1.44)))
            hubClient.onClassmateBoard?(ClassmateBoardMessage(studentId: "student-2", change: .clear))
            XCTAssertEqual(session.spotlightBoard.aspect, 1.44)
        }
    }

    @MainActor
    private static func makeSession(hubClient: FakeHubClient) -> StudentRoomSession {
        StudentRoomSession(
            studentId: "student-1", displayName: "Oliver",
            joinLink: JoinLink(serverBaseURL: URL(string: "https://example.test")!, roomId: "room", joinToken: "join", sourceURL: nil),
            isLocked: false, currentQuestion: nil, hubClient: hubClient, studentSessionToken: "TOKEN-1"
        )
    }
}
