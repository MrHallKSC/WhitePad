import CoreGraphics
import XCTest
@testable import WhitePad_iPad

final class EraserHitTestTests: XCTestCase {
    private let size = CGSize(width: 1000, height: 500)

    /// Board points to the fractions stroke points are kept in.
    private func p(_ x: Double, _ y: Double) -> StrokePoint {
        StrokePoint(x: x / 1000, y: y / 500)
    }

    private func stroke(_ points: [StrokePoint], lineWidth: Double = 4, isEraser: Bool = false) -> DrawingStroke {
        DrawingStroke(id: "s", points: points, color: "#000000", lineWidth: lineWidth, isEraser: isEraser)
    }

    private func shape(_ type: DrawingTool, _ a: StrokePoint, _ b: StrokePoint) -> WhiteboardShape {
        WhiteboardShape(
            shapeId: "sh", studentId: "x", type: type, points: [a, b], color: "#000000", lineWidth: 4,
            backgroundType: .none, paperColor: .white, isComplete: true
        )
    }

    func testASweepAcrossALineCatchesItEvenBetweenItsPoints() {
        let line = stroke([p(100, 100), p(400, 100)])
        XCTAssertTrue(EraserHitTest.touches(stroke: line, from: p(250, 50), to: p(250, 150), size: size))
        XCTAssertFalse(EraserHitTest.touches(stroke: line, from: p(250, 50), to: p(250, 80), size: size))
    }

    func testReachesALittleWayPastTheTipAndTheLineWidth() {
        let line = stroke([p(100, 100), p(400, 100)])
        // Reach 8 + half of 4 × 1.4 = 10.8 points.
        XCTAssertTrue(EraserHitTest.touches(stroke: line, from: p(250, 110), to: p(250, 110), size: size))
        XCTAssertFalse(EraserHitTest.touches(stroke: line, from: p(250, 112), to: p(250, 112), size: size))
    }

    func testWorksInBoardPointsOnAWideBoard() {
        let line = stroke([p(0, 100), p(1000, 100)])
        XCTAssertFalse(EraserHitTest.touches(stroke: line, from: p(500, 120), to: p(500, 120), size: size))
    }

    func testCatchesADotButNotRubOutStrokes() {
        XCTAssertTrue(EraserHitTest.touches(stroke: stroke([p(300, 300)]), from: p(305, 305), to: p(305, 305), size: size))
        let rubOut = stroke([p(100, 100), p(400, 100)], lineWidth: 20, isEraser: true)
        XCTAssertFalse(EraserHitTest.touches(stroke: rubOut, from: p(250, 100), to: p(250, 100), size: size))
    }

    func testTouchesARectangleOnlyOnItsEdges() {
        let rect = shape(.rectangle, p(100, 100), p(300, 300))
        XCTAssertFalse(EraserHitTest.touches(shape: rect, from: p(200, 200), to: p(210, 210), size: size))
        XCTAssertTrue(EraserHitTest.touches(shape: rect, from: p(295, 200), to: p(305, 200), size: size))
    }

    func testTouchesACircleOnlyOnItsLine() {
        let circle = shape(.circle, p(500, 250), p(600, 250))
        XCTAssertFalse(EraserHitTest.touches(shape: circle, from: p(500, 250), to: p(520, 250), size: size))
        XCTAssertTrue(EraserHitTest.touches(shape: circle, from: p(500, 140), to: p(500, 160), size: size))
        XCTAssertTrue(EraserHitTest.touches(shape: circle, from: p(500, 250), to: p(500, 400), size: size))
    }

    func testTouchesAnArrowByItsHeadAndAxesByEitherLine() {
        let arrow = shape(.arrow, p(100, 100), p(300, 100))
        XCTAssertTrue(EraserHitTest.touches(shape: arrow, from: p(290, 115), to: p(290, 115), size: size))
        let axes = shape(.axesCross, p(500, 250), p(600, 150))
        XCTAssertTrue(EraserHitTest.touches(shape: axes, from: p(500, 340), to: p(500, 340), size: size))
        XCTAssertFalse(EraserHitTest.touches(shape: axes, from: p(560, 200), to: p(560, 200), size: size))
    }
}
