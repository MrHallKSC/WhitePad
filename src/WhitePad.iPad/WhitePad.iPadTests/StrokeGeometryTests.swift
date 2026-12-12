import XCTest
@testable import WhitePad_iPad

/// Mirrors src/WhitePad.Web/src/shared/utils/__tests__/strokeRenderer.test.ts,
/// so the iPad and web renderers stay in step.
final class StrokeGeometryTests: XCTestCase {
    func testPressureWidthFactorMapsDefaultToOneAndClamps() {
        XCTAssertEqual(StrokeGeometry.pressureWidthFactor(0.5), 1, accuracy: 1e-9)
        XCTAssertEqual(StrokeGeometry.pressureWidthFactor(0), 0.6, accuracy: 1e-9)
        XCTAssertEqual(StrokeGeometry.pressureWidthFactor(1), 1.4, accuracy: 1e-9)
        XCTAssertEqual(StrokeGeometry.pressureWidthFactor(7), 1.4, accuracy: 1e-9)
        XCTAssertEqual(StrokeGeometry.pressureWidthFactor(.nan), 1, accuracy: 1e-9)
    }

    func testSegmentsRunThroughMidpointsAndEndOnRealPoints() {
        let segments = StrokeGeometry.segments([
            StrokePoint(x: 0, y: 0), StrokePoint(x: 0.2, y: 0), StrokePoint(x: 0.2, y: 0.2),
        ])

        XCTAssertEqual(segments.count, 3)
        XCTAssertEqual(segments[0].start, .init(x: 0, y: 0))
        XCTAssertEqual(segments[0].end, .init(x: 0.1, y: 0))
        XCTAssertEqual(segments[1].start, .init(x: 0.1, y: 0))
        XCTAssertEqual(segments[1].control, .init(x: 0.2, y: 0))
        XCTAssertEqual(segments[1].end, .init(x: 0.2, y: 0.1))
        XCTAssertEqual(segments[2].start, .init(x: 0.2, y: 0.1))
        XCTAssertEqual(segments[2].end, .init(x: 0.2, y: 0.2))
        XCTAssertFalse(segments.contains(where: \.isDot))
    }

    func testPressureIsSmoothedWithNeighbours() {
        let segments = StrokeGeometry.segments([
            StrokePoint(x: 0, y: 0, pressure: 0), StrokePoint(x: 0.5, y: 0, pressure: 1), StrokePoint(x: 1, y: 0, pressure: 0),
        ])
        XCTAssertEqual(segments[1].widthFactor, 1, accuracy: 1e-9) // (0 + 2*1 + 0) / 4 = 0.5
    }

    func testSinglePointIsADot() {
        let segments = StrokeGeometry.segments([StrokePoint(x: 0.5, y: 0.5)])
        XCTAssertEqual(segments.count, 1)
        XCTAssertTrue(segments[0].isDot)
        XCTAssertTrue(StrokeGeometry.segments([]).isEmpty)
    }
}
