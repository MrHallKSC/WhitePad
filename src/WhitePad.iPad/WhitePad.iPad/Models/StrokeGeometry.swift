import Foundation

/// Smooth freehand stroke geometry, the same as the web app's
/// shared/utils/strokeRenderer.ts, so a stroke looks the same on the iPad, in
/// the browser and on the teacher's dashboard.
///
/// Segment k runs from the midpoint before point k to the midpoint after it,
/// bending through point k (a quadratic curve). Chained, these give a smooth
/// line instead of a jagged polyline. Each segment's width follows the
/// lightly smoothed pen pressure at point k.
enum StrokeGeometry {
    struct Point: Equatable, Sendable {
        let x: Double
        let y: Double
    }

    struct Segment: Equatable, Sendable {
        let start: Point
        let control: Point
        let end: Point
        /// Multiplier for the stroke's base width (1 at default pressure 0.5).
        let widthFactor: Double

        /// A single tap: draw it as a dot.
        var isDot: Bool { start == end && control == start }
    }

    /// Pressure 0...1 → width multiplier 0.6...1.4; 0.5 (no pressure data) → 1.
    static func pressureWidthFactor(_ pressure: Double) -> Double {
        let clamped = pressure.isFinite ? min(max(pressure, 0), 1) : 0.5
        return 0.6 + 0.8 * clamped
    }

    static func segments(_ points: [StrokePoint]) -> [Segment] {
        guard !points.isEmpty else { return [] }
        let last = points.count - 1

        return points.indices.map { k in
            let point = points[k]
            let previous = points[max(k - 1, 0)]
            let next = points[min(k + 1, last)]

            return Segment(
                start: k == 0 ? Point(x: point.x, y: point.y) : midpoint(previous, point),
                control: Point(x: point.x, y: point.y),
                end: k == last ? Point(x: point.x, y: point.y) : midpoint(point, next),
                widthFactor: pressureWidthFactor((previous.pressure + 2 * point.pressure + next.pressure) / 4)
            )
        }
    }

    private static func midpoint(_ a: StrokePoint, _ b: StrokePoint) -> Point {
        Point(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
    }
}
