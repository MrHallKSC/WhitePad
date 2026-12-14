import Foundation

/// The student's board as a list of strokes and shapes, with undo and redo.
///
/// `order` is what is on the board now, oldest first (drawn in that order).
/// Each undo step is either a stroke or shape that was added, or a sweep of
/// the eraser that took whole strokes and shapes off the board. An erase
/// remembers where each item was, so undoing it puts them back exactly where
/// they were. Same model as the web app (`student/boardHistory.ts`).
struct BoardHistory: Equatable, Sendable {
    /// An item the eraser took off, and its place in `order` when it was taken.
    struct ErasedItem: Equatable, Sendable {
        let id: String
        let index: Int
    }

    enum Action: Equatable, Sendable {
        case add(String)
        case erase([ErasedItem])
    }

    /// What an undo or redo did to the board.
    enum Change: Equatable, Sendable {
        case removed([String])
        case restored([String])
    }

    private(set) var order: [String] = []
    private(set) var undoStack: [Action] = []
    private(set) var redoStack: [Action] = []

    init() {}

    /// A board drawn in one go, one undo step per item (the demo board).
    init(drawn ids: [String]) {
        order = ids
        undoStack = ids.map { .add($0) }
    }

    var canUndo: Bool { !undoStack.isEmpty }
    var canRedo: Bool { !redoStack.isEmpty }
    /// Anything drawn, or anything to undo or redo.
    var hasInk: Bool { !order.isEmpty || canUndo || canRedo }

    /// Every stroke or shape id still needed (on the board or for undo/redo).
    var referencedIds: Set<String> {
        var ids = Set(order)
        for action in undoStack + redoStack {
            switch action {
            case .add(let id): ids.insert(id)
            case .erase(let items): items.forEach { ids.insert($0.id) }
            }
        }
        return ids
    }

    /// A new stroke or shape. Clears redo; returns the ids nothing refers to
    /// any more, so their points can be forgotten.
    @discardableResult
    mutating func add(_ id: String) -> Set<String> {
        let before = referencedIds
        order.append(id)
        undoStack.append(.add(id))
        redoStack = []
        return before.subtracting(referencedIds)
    }

    /// Takes one item off the board while the eraser is moving. Returns where
    /// it was (pass these to `commitErase`), or nil if it wasn't on the board.
    mutating func takeOff(_ id: String) -> ErasedItem? {
        guard let index = order.firstIndex(of: id) else { return nil }
        order.remove(at: index)
        return ErasedItem(id: id, index: index)
    }

    /// Puts back what a sweep took off, with no undo step (the touch was cancelled).
    mutating func putBack(_ items: [ErasedItem]) {
        for item in items.reversed() {
            order.insert(item.id, at: min(item.index, order.count))
        }
    }

    /// Ends an eraser sweep: one undo step for everything it took off.
    @discardableResult
    mutating func commitErase(_ items: [ErasedItem]) -> Set<String> {
        guard !items.isEmpty else { return [] }
        let before = referencedIds
        undoStack.append(.erase(items))
        redoStack = []
        return before.subtracting(referencedIds)
    }

    mutating func undo() -> Change? {
        guard let action = undoStack.popLast() else { return nil }
        redoStack.append(action)
        switch action {
        case .add(let id):
            if let index = order.lastIndex(of: id) { order.remove(at: index) }
            return .removed([id])
        case .erase(let items):
            // Back in the reverse of the order they came off: each lands
            // exactly where it was.
            for item in items.reversed() {
                order.insert(item.id, at: min(item.index, order.count))
            }
            return .restored(items.map(\.id))
        }
    }

    mutating func redo() -> Change? {
        guard let action = redoStack.popLast() else { return nil }
        undoStack.append(action)
        switch action {
        case .add(let id):
            order.append(id)
            return .restored([id])
        case .erase(let items):
            for item in items {
                if let index = order.firstIndex(of: item.id) { order.remove(at: index) }
            }
            return .removed(items.map(\.id))
        }
    }

    /// Restored items go to the end of the teacher's copy when resent. That
    /// only looks different if something drawn after them rubs out ink (the
    /// "just where I rub" eraser): then the whole board has to be replayed.
    func restoreNeedsReplay(_ restored: [String], isAreaEraser: (String) -> Bool) -> Bool {
        let restoredSet = Set(restored)
        guard let first = order.firstIndex(where: { restoredSet.contains($0) }) else { return false }
        return order[(first + 1)...].contains { !restoredSet.contains($0) && isAreaEraser($0) }
    }
}
