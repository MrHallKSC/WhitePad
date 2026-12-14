import CoreGraphics
import Foundation

/// Whole-stroke eraser: did the eraser, moving from one point to the next,
/// touch a stroke or shape? Worked out in board points (stroke points are
/// fractions of the board, and a board is wider than it is tall), with the
/// line's own width and the eraser's reach added. Same geometry as the web
/// app (`student/eraserHitTest.ts`).
enum EraserHitTest {
    /// How far from the tip of the Pencil the eraser reaches, in board points.
    static let reach: Double = 8
    /// Line width of the "just where I rub" eraser, in board points.
    static let areaEraserWidth: Double = 20

    private struct Pt {
        let x: Double
        let y: Double
    }

    private static func pixels(_ point: StrokePoint, _ size: CGSize) -> Pt {
        Pt(x: point.x * Double(size.width), y: point.y * Double(size.height))
    }

    private static func distance(_ p: Pt, toSegment a: Pt, _ b: Pt) -> Double {
        let dx = b.x - a.x
        let dy = b.y - a.y
        let lengthSquared = dx * dx + dy * dy
        var t = lengthSquared == 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared
        t = max(0, min(1, t))
        return hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
    }

    private static func cross(_ o: Pt, _ a: Pt, _ b: Pt) -> Double {
        (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
    }

    private static func segmentDistance(_ a1: Pt, _ a2: Pt, _ b1: Pt, _ b2: Pt) -> Double {
        let d1 = cross(b1, b2, a1)
        let d2 = cross(b1, b2, a2)
        let d3 = cross(a1, a2, b1)
        let d4 = cross(a1, a2, b2)
        if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)) {
            return 0
        }
        return min(
            distance(a1, toSegment: b1, b2),
            distance(a2, toSegment: b1, b2),
            distance(b1, toSegment: a1, a2),
            distance(b2, toSegment: a1, a2)
        )
    }

    /// A freehand stroke. Its curves stay within the lines joining its points.
    static func touches(
        stroke: DrawingStroke,
        from: StrokePoint,
        to: StrokePoint,
        size: CGSize,
        reach: Double = reach
    ) -> Bool {
        let points = stroke.points
        guard !points.isEmpty, !stroke.isEraser else { return false }
        // Pencil pressure makes a line up to 1.4 times its set width.
        let tolerance = reach + abs(stroke.lineWidth) * 1.4 / 2
        let a = pixels(from, size)
        let b = pixels(to, size)

        var minX = Double.infinity, minY = Double.infinity, maxX = -Double.infinity, maxY = -Double.infinity
        for point in points {
            let p = pixels(point, size)
            minX = min(minX, p.x)
            maxX = max(maxX, p.x)
            minY = min(minY, p.y)
            maxY = max(maxY, p.y)
        }
        if max(a.x, b.x) < minX - tolerance || min(a.x, b.x) > maxX + tolerance
            || max(a.y, b.y) < minY - tolerance || min(a.y, b.y) > maxY + tolerance {
            return false
        }

        if points.count == 1 {
            return distance(pixels(points[0], size), toSegment: a, b) <= tolerance
        }
        var previous = pixels(points[0], size)
        for point in points.dropFirst() {
            let current = pixels(point, size)
            if segmentDistance(a, b, previous, current) <= tolerance { return true }
            previous = current
        }
        return false
    }

    static func touches(
        shape: WhiteboardShape,
        from: StrokePoint,
        to: StrokePoint,
        size: CGSize,
        reach: Double = reach
    ) -> Bool {
        guard shape.points.count >= 2 else { return false }
        let tolerance = reach + shape.lineWidth / 2
        let a = pixels(from, size)
        let b = pixels(to, size)
        let start = pixels(shape.points[0], size)
        let end = pixels(shape.points[1], size)

        if shape.type == .circle {
            // The eraser's path touches the circle's line if it comes within
            // `tolerance` of the radius: nearest point inside, farthest outside.
            let radius = hypot(end.x - start.x, end.y - start.y)
            let nearest = distance(start, toSegment: a, b)
            let farthest = max(hypot(a.x - start.x, a.y - start.y), hypot(b.x - start.x, b.y - start.y))
            return nearest <= radius + tolerance && farthest >= radius - tolerance
        }

        return lines(of: shape.type, start: start, end: end, lineWidth: shape.lineWidth)
            .contains { segmentDistance(a, b, $0.0, $0.1) <= tolerance }
    }

    /// The straight lines a shape is drawn with (as BoardDrawing draws them).
    private static func lines(of type: DrawingTool, start: Pt, end: Pt, lineWidth: Double) -> [(Pt, Pt)] {
        switch type {
        case .line:
            return [(start, end)]
        case .rectangle:
            let topRight = Pt(x: end.x, y: start.y)
            let bottomLeft = Pt(x: start.x, y: end.y)
            return [(start, topRight), (topRight, end), (end, bottomLeft), (bottomLeft, start)]
        case .arrow:
            let headLength = max(15, lineWidth * 4)
            let angle = atan2(end.y - start.y, end.x - start.x)
            let head = { (turn: Double) in
                Pt(x: end.x - headLength * cos(angle + turn), y: end.y - headLength * sin(angle + turn))
            }
            return [(start, end), (end, head(-.pi / 6)), (end, head(.pi / 6))]
        case .axesL:
            return [(start, Pt(x: end.x, y: start.y)), (start, Pt(x: start.x, y: end.y))]
        case .axesCross:
            let dx = abs(end.x - start.x)
            let dy = abs(end.y - start.y)
            return [
                (Pt(x: start.x - dx, y: start.y), Pt(x: start.x + dx, y: start.y)),
                (Pt(x: start.x, y: start.y - dy), Pt(x: start.x, y: start.y + dy)),
            ]
        case .circle, .pen, .eraser:
            return []
        }
    }
}
