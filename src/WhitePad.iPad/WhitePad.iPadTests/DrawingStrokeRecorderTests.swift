import CoreGraphics
import XCTest
@testable import WhitePad_iPad

final class DrawingStrokeRecorderTests: XCTestCase {
    func testNormalizeClampsPointsToUnitCanvas() {
        XCTAssertEqual(
            DrawingStrokeRecorder.normalize(CGPoint(x: 50, y: 75), canvasSize: CGSize(width: 100, height: 150)),
            StrokePoint(x: 0.5, y: 0.5)
        )
        XCTAssertEqual(
            DrawingStrokeRecorder.normalize(CGPoint(x: -20, y: 300), canvasSize: CGSize(width: 100, height: 150)),
            StrokePoint(x: 0, y: 1)
        )
    }

    func testFirstPointImmediatelySendsInitialBatch() throws {
        var recorder = DrawingStrokeRecorder(
            studentId: "student-1",
            color: "#1266CC",
            lineWidth: 6,
            backgroundType: .squares,
            paperColor: .buff,
            batchInterval: 0.05
        )

        let batch = try XCTUnwrap(recorder.appendPoint(
            at: CGPoint(x: 10, y: 20),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: Date(timeIntervalSince1970: 1),
            makeStrokeId: { "stroke-1" }
        ))

        XCTAssertEqual(batch.studentId, "student-1")
        XCTAssertEqual(batch.strokeId, "student-1-stroke-1")
        XCTAssertEqual(batch.points, [StrokePoint(x: 0.1, y: 0.2)])
        XCTAssertEqual(batch.color, "#1266CC")
        XCTAssertEqual(batch.lineWidth, 6)
        XCTAssertEqual(batch.backgroundType, "squares")
        XCTAssertEqual(batch.paperColor, "buff")
        XCTAssertFalse(batch.isEraser)
        XCTAssertFalse(batch.isComplete)
    }

    func testEraserBatchUsesTeacherEraserContract() throws {
        var recorder = DrawingStrokeRecorder(
            studentId: "student-1",
            lineWidth: 8,
            paperColor: .buff,
            isEraser: true,
            batchInterval: 0.05
        )

        let batch = try XCTUnwrap(recorder.appendPoint(
            at: CGPoint(x: 40, y: 50),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: Date(timeIntervalSince1970: 1),
            makeStrokeId: { "stroke-1" }
        ))

        XCTAssertEqual(batch.color, "__WHITEPAD_ERASER__")
        XCTAssertEqual(batch.lineWidth, -8)
        XCTAssertEqual(batch.paperColor, "buff")
        XCTAssertTrue(batch.isEraser)
    }

    func testBatchIsHeldUntilIntervalElapses() throws {
        var recorder = DrawingStrokeRecorder(studentId: "student-1", batchInterval: 0.05)
        let start = Date(timeIntervalSince1970: 1)

        _ = recorder.appendPoint(
            at: CGPoint(x: 10, y: 10),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: start,
            makeStrokeId: { "stroke-1" }
        )

        let heldBatch = recorder.appendPoint(
            at: CGPoint(x: 20, y: 20),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: start.addingTimeInterval(0.01),
            makeStrokeId: { "unused" }
        )
        XCTAssertNil(heldBatch)

        let emittedBatch = try XCTUnwrap(recorder.appendPoint(
            at: CGPoint(x: 30, y: 30),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: start.addingTimeInterval(0.06),
            makeStrokeId: { "unused" }
        ))
        XCTAssertEqual(emittedBatch.points, [
            StrokePoint(x: 0.2, y: 0.2),
            StrokePoint(x: 0.3, y: 0.3)
        ])
        XCTAssertFalse(emittedBatch.isComplete)
    }

    func testDuplicateFinalPointStillSendsCompletionBatch() throws {
        var recorder = DrawingStrokeRecorder(studentId: "student-1", batchInterval: 0.05)
        let start = Date(timeIntervalSince1970: 1)

        _ = recorder.appendPoint(
            at: CGPoint(x: 10, y: 10),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            now: start,
            makeStrokeId: { "stroke-1" }
        )

        let completionBatch = try XCTUnwrap(recorder.appendPoint(
            at: CGPoint(x: 10, y: 10),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: true,
            now: start.addingTimeInterval(0.01),
            makeStrokeId: { "unused" }
        ))

        XCTAssertEqual(completionBatch.points, [])
        XCTAssertTrue(completionBatch.isComplete)
    }

    func testFinishStrokeReturnsLocalStrokeAndResetsRecorder() throws {
        var recorder = DrawingStrokeRecorder(studentId: "student-1")

        _ = recorder.appendPoint(
            at: CGPoint(x: 25, y: 50),
            canvasSize: CGSize(width: 100, height: 100),
            isComplete: false,
            makeStrokeId: { "stroke-1" }
        )

        let stroke = try XCTUnwrap(recorder.finishStroke())

        XCTAssertEqual(stroke.id, "student-1-stroke-1")
        XCTAssertEqual(stroke.points, [StrokePoint(x: 0.25, y: 0.5)])
        XCTAssertEqual(stroke.paperColor, .white)
        XCTAssertFalse(stroke.isEraser)
        XCTAssertNil(recorder.activeStrokeId)
        XCTAssertTrue(recorder.activePoints.isEmpty)
    }
}

final class DrawingStrokeRecorderReplayTests: XCTestCase {
    func testReplayBatchesResendOnlyPointsAlreadySent() throws {
        var recorder = DrawingStrokeRecorder(studentId: "student-1", color: "#1266CC", lineWidth: 6, batchInterval: 0.05)
        let size = CGSize(width: 100, height: 100)
        let start = Date(timeIntervalSince1970: 1_000)

        // First point is sent at once; the next two are still pending (inside the 50ms window).
        _ = recorder.appendPoint(at: CGPoint(x: 10, y: 10), canvasSize: size, isComplete: false, now: start, makeStrokeId: { "abc" })
        _ = recorder.appendPoint(at: CGPoint(x: 20, y: 20), canvasSize: size, isComplete: false, now: start.addingTimeInterval(0.01))
        _ = recorder.appendPoint(at: CGPoint(x: 30, y: 30), canvasSize: size, isComplete: false, now: start.addingTimeInterval(0.02))

        let replay = recorder.replayBatches(chunkSize: 200)

        XCTAssertEqual(replay.count, 1)
        let batch = try XCTUnwrap(replay.first)
        XCTAssertEqual(batch.strokeId, "student-1-abc")
        XCTAssertEqual(batch.points, [StrokePoint(x: 0.1, y: 0.1)])
        XCTAssertEqual(batch.color, "#1266CC")
        XCTAssertFalse(batch.isComplete)

        // The pending points still go out in the next live batch, so nothing is lost or doubled.
        let next = try XCTUnwrap(recorder.appendPoint(at: CGPoint(x: 40, y: 40), canvasSize: size, isComplete: false, now: start.addingTimeInterval(0.06)))
        XCTAssertEqual(next.points, [StrokePoint(x: 0.2, y: 0.2), StrokePoint(x: 0.3, y: 0.3), StrokePoint(x: 0.4, y: 0.4)])
    }

    func testReplayBatchesIsEmptyWithoutActiveStroke() {
        XCTAssertEqual(DrawingStrokeRecorder(studentId: "student-1").replayBatches(chunkSize: 200), [])
    }
}

final class DrawingStrokeRecorderPressureTests: XCTestCase {
    func testPointsKeepPencilPressure() throws {
        var recorder = DrawingStrokeRecorder(studentId: "student-1")
        let size = CGSize(width: 100, height: 100)
        let start = Date(timeIntervalSince1970: 1_000)

        _ = recorder.appendPoint(at: CGPoint(x: 10, y: 10), canvasSize: size, pressure: 0.2, isComplete: false, now: start)
        let batch = try XCTUnwrap(recorder.appendPoint(
            at: CGPoint(x: 20, y: 20), canvasSize: size, pressure: 0.9, isComplete: true, now: start.addingTimeInterval(0.01)
        ))

        XCTAssertEqual(batch.points.map(\.pressure), [0.9])
        XCTAssertEqual(recorder.finishStroke()?.points.map(\.pressure), [0.2, 0.9])
    }

    func testPressureIsClamped() {
        XCTAssertEqual(DrawingStrokeRecorder.normalize(.zero, canvasSize: CGSize(width: 10, height: 10), pressure: 3).pressure, 1)
        XCTAssertEqual(DrawingStrokeRecorder.normalize(.zero, canvasSize: CGSize(width: 10, height: 10), pressure: .nan).pressure, 0.5)
    }

    func testDropsPointsTooCloseTogether() {
        var recorder = DrawingStrokeRecorder(studentId: "student-1", minimumDistance: 1)
        let size = CGSize(width: 1000, height: 1000)
        let start = Date(timeIntervalSince1970: 1_000)

        for (index, x) in [100.0, 100.3, 100.6, 101.2, 101.4, 105].enumerated() {
            _ = recorder.appendPoint(at: CGPoint(x: x, y: 100), canvasSize: size, isComplete: false, now: start.addingTimeInterval(Double(index) * 0.001))
        }

        XCTAssertEqual(recorder.activePoints.map { ($0.x * 1000).rounded() / 1000 }, [0.1, 0.1012, 0.105].map { ($0 * 1000).rounded() / 1000 })
    }

    func testHasSentPointsOnceABatchHasGoneOut() {
        var recorder = DrawingStrokeRecorder(studentId: "student-1")
        XCTAssertFalse(recorder.hasSentPoints)
        _ = recorder.appendPoint(at: CGPoint(x: 10, y: 10), canvasSize: CGSize(width: 100, height: 100), isComplete: false)
        XCTAssertTrue(recorder.hasSentPoints, "the first point is sent straight away")
        recorder.reset()
        XCTAssertFalse(recorder.hasSentPoints)
    }
}
