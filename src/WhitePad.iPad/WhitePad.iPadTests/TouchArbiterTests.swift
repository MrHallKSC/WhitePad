import XCTest
@testable import WhitePad_iPad

final class TouchArbiterTests: XCTestCase {
    func testFingerDrawsWhenNoPencilHasBeenUsed() {
        var arbiter = TouchArbiter<Int>()
        XCTAssertEqual(arbiter.touchBegan(1, kind: .finger), .start)
        XCTAssertTrue(arbiter.isActive(1))
        XCTAssertTrue(arbiter.touchEnded(1))
        XCTAssertEqual(arbiter.touchBegan(2, kind: .finger), .start, "fingers keep working without a Pencil")
    }

    func testOnlyOneTouchDrawsAtATime() {
        var arbiter = TouchArbiter<Int>()
        XCTAssertEqual(arbiter.touchBegan(1, kind: .finger), .start)
        XCTAssertEqual(arbiter.touchBegan(2, kind: .finger), .ignore, "second finger / palm")
        XCTAssertFalse(arbiter.touchEnded(2), "ignored touch lifting changes nothing")
        XCTAssertTrue(arbiter.isActive(1))
    }

    func testPencilTakesOverFromAPalmThatTouchedFirst() {
        var arbiter = TouchArbiter<Int>()
        XCTAssertEqual(arbiter.touchBegan(1, kind: .finger), .start) // palm lands first
        XCTAssertEqual(arbiter.touchBegan(2, kind: .pencil), .cancelActiveAndStart)
        XCTAssertTrue(arbiter.isActive(2))
        XCTAssertFalse(arbiter.touchEnded(1), "the palm lifting must not end the Pencil stroke")
        XCTAssertTrue(arbiter.isActive(2))
    }

    func testFingersStopDrawingOnceThePencilHasBeenUsed() {
        var arbiter = TouchArbiter<Int>()
        XCTAssertEqual(arbiter.touchBegan(1, kind: .pencil), .start)
        XCTAssertEqual(arbiter.touchBegan(2, kind: .finger), .ignore, "palm while writing")
        arbiter.touchEnded(1)
        XCTAssertEqual(arbiter.touchBegan(3, kind: .finger), .ignore, "hand resting between strokes")
        XCTAssertTrue(arbiter.isPencilOnly)
        XCTAssertEqual(arbiter.touchBegan(4, kind: .pencil), .start)
    }
}
