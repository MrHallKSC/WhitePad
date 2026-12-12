import Foundation

/// Decides which touch draws (palm rejection). Kept free of UIKit so the
/// rules can be unit-tested; DrawingInputView feeds it real touches.
///
/// - Only one touch draws at a time; extra fingers and palms are ignored.
/// - The Apple Pencil always wins: if a finger or palm is already drawing when
///   the Pencil touches down, that stroke is cancelled (it was almost
///   certainly the hand resting on the screen) and the Pencil takes over.
/// - Once the Pencil has been used, fingers stop drawing for the rest of the
///   session, so a resting hand can't leave marks between Pencil strokes.
///   Students without a Pencil keep drawing with a finger as before.
struct TouchArbiter<TouchID: Hashable> {
    enum Kind: Equatable, Sendable {
        case pencil
        case finger
    }

    enum Decision: Equatable, Sendable {
        /// Not a drawing touch: ignore it entirely.
        case ignore
        /// Start a stroke with this touch.
        case start
        /// Cancel the stroke in progress (discard it), then start with this touch.
        case cancelActiveAndStart
    }

    private(set) var activeTouch: TouchID?
    private(set) var activeKind: Kind?
    private(set) var isPencilOnly = false

    init(isPencilOnly: Bool = false) {
        self.isPencilOnly = isPencilOnly
    }

    mutating func touchBegan(_ touch: TouchID, kind: Kind) -> Decision {
        switch kind {
        case .pencil:
            isPencilOnly = true
            switch activeKind {
            case nil:
                begin(touch, kind: kind)
                return .start
            case .finger:
                begin(touch, kind: kind)
                return .cancelActiveAndStart
            case .pencil:
                return .ignore
            }

        case .finger:
            guard !isPencilOnly, activeTouch == nil else { return .ignore }
            begin(touch, kind: kind)
            return .start
        }
    }

    func isActive(_ touch: TouchID) -> Bool {
        activeTouch == touch
    }

    /// The touch lifted or was cancelled. Returns true if it was the drawing touch.
    @discardableResult
    mutating func touchEnded(_ touch: TouchID) -> Bool {
        guard activeTouch == touch else { return false }
        activeTouch = nil
        activeKind = nil
        return true
    }

    private mutating func begin(_ touch: TouchID, kind: Kind) {
        activeTouch = touch
        activeKind = kind
    }
}
