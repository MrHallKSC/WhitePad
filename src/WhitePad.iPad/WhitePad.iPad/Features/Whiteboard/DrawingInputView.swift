import SwiftUI
import UIKit

/// One input sample, in the input view's coordinates.
struct DrawingInputSample: Equatable {
    let location: CGPoint
    /// 0...1. Apple Pencil: force relative to its maximum (the same scale
    /// Safari reports to the web app). Fingers report no force: 0.5.
    let pressure: Double
}

enum DrawingInputEvent {
    case began(DrawingInputSample)
    /// All samples since the last event (the Pencil reports up to 240 a
    /// second, more than one per frame), plus predicted samples to draw ahead
    /// of the tip. Predicted samples are for display only.
    case moved([DrawingInputSample], predicted: [DrawingInputSample])
    case ended(DrawingInputSample)
    /// Throw the stroke in progress away (a palm that started before the Pencil).
    case cancelled
}

extension DrawingInputEvent {
    /// The latest real (not predicted) sample, if the event has one.
    var lastSample: DrawingInputSample? {
        switch self {
        case .began(let sample), .ended(let sample): return sample
        case .moved(let samples, _): return samples.last
        case .cancelled: return nil
        }
    }
}

/// Drawing input from UIKit touches: Apple Pencil pressure, full-rate
/// (coalesced) and predicted touches, and palm rejection (TouchArbiter).
struct DrawingInputView: UIViewRepresentable {
    let onEvent: (DrawingInputEvent) -> Void

    func makeUIView(context: Context) -> DrawingInputUIView {
        let view = DrawingInputUIView()
        view.onEvent = onEvent
        return view
    }

    func updateUIView(_ view: DrawingInputUIView, context: Context) {
        view.onEvent = onEvent
    }
}

final class DrawingInputUIView: UIView {
    var onEvent: ((DrawingInputEvent) -> Void)?
    private var arbiter = TouchArbiter<ObjectIdentifier>()
    private weak var activeTouch: UITouch?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isMultipleTouchEnabled = true // See every touch, so palms can be told apart.
        backgroundColor = .clear
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not used")
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            let kind: TouchArbiter<ObjectIdentifier>.Kind = touch.type == .pencil ? .pencil : .finger
            switch arbiter.touchBegan(ObjectIdentifier(touch), kind: kind) {
            case .ignore:
                continue
            case .cancelActiveAndStart:
                onEvent?(.cancelled)
                fallthrough
            case .start:
                activeTouch = touch
                onEvent?(.began(sample(touch)))
            }
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let activeTouch, touches.contains(activeTouch) else { return }

        let coalesced = event?.coalescedTouches(for: activeTouch) ?? [activeTouch]
        let predicted = event?.predictedTouches(for: activeTouch) ?? []
        onEvent?(.moved(coalesced.map(sample), predicted: predicted.map(sample)))
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        finish(touches)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        // The system took the touch (e.g. a system gesture): keep what was drawn.
        finish(touches)
    }

    private func finish(_ touches: Set<UITouch>) {
        for touch in touches where arbiter.touchEnded(ObjectIdentifier(touch)) {
            activeTouch = nil
            onEvent?(.ended(sample(touch)))
        }
    }

    private func sample(_ touch: UITouch) -> DrawingInputSample {
        let pressure: Double
        if touch.type == .pencil, touch.maximumPossibleForce > 0 {
            pressure = Double(min(max(touch.force / touch.maximumPossibleForce, 0), 1))
        } else {
            pressure = 0.5
        }
        return DrawingInputSample(location: touch.preciseLocation(in: self), pressure: pressure)
    }
}
