import XCTest
@testable import WhitePad_iPad

final class BoardHistoryTests: XCTestCase {
    private func drawn(_ ids: String...) -> BoardHistory {
        var history = BoardHistory()
        ids.forEach { history.add($0) }
        return history
    }

    private func erase(_ history: inout BoardHistory, _ ids: String...) -> Set<String> {
        let items = ids.compactMap { history.takeOff($0) }
        return history.commitErase(items)
    }

    func testUndoesAndRedoesDrawingOneItemAtATime() {
        var history = drawn("a", "b")
        XCTAssertEqual(history.undo(), .removed(["b"]))
        XCTAssertEqual(history.order, ["a"])
        XCTAssertEqual(history.redo(), .restored(["b"]))
        XCTAssertEqual(history.order, ["a", "b"])
    }

    func testErasingIsOneUndoStepThatPutsEverythingBackWhereItWas() {
        var history = drawn("a", "b", "c", "d")
        _ = erase(&history, "c", "a")
        XCTAssertEqual(history.order, ["b", "d"])

        XCTAssertEqual(history.undo(), .restored(["c", "a"]))
        XCTAssertEqual(history.order, ["a", "b", "c", "d"])
        XCTAssertEqual(history.redo(), .removed(["c", "a"]))
        XCTAssertEqual(history.order, ["b", "d"])
        _ = history.undo()
        XCTAssertEqual(history.order, ["a", "b", "c", "d"])
    }

    func testASweepThatTouchesNothingAddsNoUndoStep() {
        var history = drawn("a")
        let before = history
        _ = erase(&history)
        XCTAssertEqual(history, before)
    }

    func testDrawingAfterAnUndoClearsRedoAndDropsWhatOnlyRedoNeeded() {
        var history = drawn("a", "b")
        _ = erase(&history, "a")
        _ = history.undo() // the erase
        _ = history.undo() // "b"
        XCTAssertTrue(history.canRedo)
        XCTAssertEqual(history.add("c"), ["b"])
        XCTAssertFalse(history.canRedo)
        XCTAssertEqual(history.referencedIds, ["a", "c"])
    }

    func testKeepsAnErasedItemWhileItsEraseCanBeUndone() {
        var history = drawn("a", "b")
        XCTAssertEqual(erase(&history, "a"), [])
        XCTAssertTrue(history.referencedIds.contains("a"))

        var allGone = drawn("a")
        _ = erase(&allGone, "a")
        XCTAssertTrue(allGone.order.isEmpty)
        XCTAssertTrue(allGone.hasInk, "An erased board still keeps its shape: the erase can be undone")
        XCTAssertFalse(BoardHistory().hasInk)
    }

    func testACancelledSweepPutsItemsBackWithoutAnUndoStep() {
        var history = drawn("a", "b", "c")
        let items = ["b", "a"].compactMap { history.takeOff($0) }
        history.putBack(items)
        XCTAssertEqual(history.order, ["a", "b", "c"])
        XCTAssertEqual(history, drawn("a", "b", "c"))
    }

    func testReplaysTheBoardOnlyWhenALaterRubOutWouldBeLost() {
        let isAreaEraser = { (id: String) in id.hasPrefix("rub") }
        XCTAssertFalse(drawn("a", "b", "c").restoreNeedsReplay(["a"], isAreaEraser: isAreaEraser))
        XCTAssertTrue(drawn("a", "rub1", "c").restoreNeedsReplay(["a"], isAreaEraser: isAreaEraser))
        XCTAssertFalse(drawn("rub1", "a", "c").restoreNeedsReplay(["a"], isAreaEraser: isAreaEraser))
    }

    func testDemoBoardIsOneUndoStepPerItem() {
        let history = BoardHistory(drawn: ["a", "b"])
        XCTAssertEqual(history, drawn("a", "b"))
    }
}
