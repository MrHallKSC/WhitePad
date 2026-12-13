import XCTest
@testable import WhitePad_iPad

final class BoardReplayTests: XCTestCase {
    func testStartsWithClearThenBackground() {
        let commands = BoardReplay.commands(
            studentId: "student-1",
            background: .squares,
            paperColor: .buff,
            drawOrder: [],
            strokes: [],
            shapes: [],
            makeId: { "bg" }
        )

        XCTAssertEqual(commands, [
            .clearBoard,
            .strokeBatch(StrokeBatch(
                studentId: "student-1",
                strokeId: "student-1-background-bg",
                points: [],
                color: "#F4E4BC",
                lineWidth: 0,
                backgroundType: "squares",
                paperColor: "buff",
                isEraser: false,
                isComplete: true
            )),
        ])
    }

    func testFollowsDrawOrderAcrossStrokesAndShapesThenInProgress() {
        let pen = DrawingStroke(id: "pen", points: [StrokePoint(x: 0, y: 0)], color: "#000000", lineWidth: 4)
        let eraser = DrawingStroke(id: "eraser", points: [StrokePoint(x: 0.5, y: 0.5)], color: "#000000", lineWidth: 10, isEraser: true)
        let shape = Self.makeShape(id: "shape")
        let inProgress = StrokeBatch(studentId: "student-1", strokeId: "live", points: [StrokePoint(x: 1, y: 1)], isComplete: false)

        let commands = BoardReplay.commands(
            studentId: "student-1",
            background: .none,
            paperColor: .white,
            drawOrder: ["pen", "shape", "missing", "eraser"],
            strokes: [eraser, pen],
            shapes: [shape],
            inProgressBatches: [inProgress]
        )

        XCTAssertEqual(commands.count, 6)
        XCTAssertEqual(Array(commands.dropFirst(2)).map(Self.describe), [
            "stroke:pen:complete",
            "shape:shape",
            "stroke:eraser:complete",
            "stroke:live:open",
        ])

        guard case .strokeBatch(let eraserBatch) = commands[4] else { return XCTFail("expected eraser batch") }
        XCTAssertTrue(eraserBatch.isEraser)
        XCTAssertEqual(eraserBatch.color, "__WHITEPAD_ERASER__")
        XCTAssertEqual(eraserBatch.lineWidth, -10)
    }

    func testLongStrokesAreChunkedWithOnlyLastChunkComplete() {
        let points = (0..<450).map { StrokePoint(x: Double($0) / 450, y: 0) }
        let stroke = DrawingStroke(id: "long", points: points, color: "#FF0000", lineWidth: 2)

        let batches = BoardReplay.strokeBatches(for: stroke, studentId: "student-1", background: .lined)

        XCTAssertEqual(batches.map(\.points.count), [200, 200, 50])
        XCTAssertEqual(batches.map(\.isComplete), [false, false, true])
        XCTAssertEqual(batches.flatMap(\.points), points)
        XCTAssertTrue(batches.allSatisfy { $0.strokeId == "long" && $0.backgroundType == "lined" })
    }

    private static func describe(_ command: BoardReplayCommand) -> String {
        switch command {
        case .clearBoard: return "clear"
        case .strokeBatch(let batch): return "stroke:\(batch.strokeId):\(batch.isComplete ? "complete" : "open")"
        case .shape(let shape): return "shape:\(shape.shapeId)"
        }
    }

    private static func makeShape(id: String) -> WhiteboardShape {
        WhiteboardShape(
            shapeId: id,
            studentId: "student-1",
            type: .rectangle,
            points: [StrokePoint(x: 0, y: 0), StrokePoint(x: 1, y: 1)],
            color: "#000000",
            lineWidth: 4,
            backgroundType: .none,
            paperColor: .white,
            isComplete: true
        )
    }
}
