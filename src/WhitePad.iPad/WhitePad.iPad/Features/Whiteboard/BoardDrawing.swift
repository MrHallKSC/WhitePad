import SwiftUI

/// Draws a board in a SwiftUI Canvas, the same way everywhere: the student's
/// own board (NativeWhiteboardView) and a classmate's board shown by the
/// teacher (SpotlightView). Points are normalised (0-1) to the canvas size.
enum BoardDrawing {
    /// Width, in points, of a typical student canvas: pen widths and the paper
    /// pattern are scaled by (drawn width / this) for a smaller copy of a
    /// board, as the web app does (`teacher/boardRender.ts`).
    static let referenceWidth = 1100.0

    /// The paper and its pattern. `scale` shrinks the pattern for a smaller copy of a board.
    static func drawPaper(
        in context: inout GraphicsContext,
        size: CGSize,
        background: BackgroundType,
        paperColor: PaperColor,
        scale: Double = 1
    ) {
        let paperRect = CGRect(origin: .zero, size: size)
        context.fill(Path(paperRect), with: .color(Color(hex: paperColor.hex)))

        guard background != .none else { return }

        var path = Path()
        let spacing = 35.0 * scale

        switch background {
        case .none:
            return
        case .dotted:
            var x = spacing
            while x < size.width {
                var y = spacing
                while y < size.height {
                    context.fill(
                        Path(ellipseIn: CGRect(x: x - 1.25, y: y - 1.25, width: 2.5, height: 2.5)),
                        with: .color(Color(hex: paperColor.dotHex))
                    )
                    y += spacing
                }
                x += spacing
            }
        case .lined:
            var y = spacing
            while y < size.height {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: size.width, y: y))
                y += spacing
            }
        case .squares:
            var x = spacing
            while x < size.width {
                path.move(to: CGPoint(x: x, y: 0))
                path.addLine(to: CGPoint(x: x, y: size.height))
                x += spacing
            }
            var y = spacing
            while y < size.height {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: size.width, y: y))
                y += spacing
            }
        }

        context.stroke(path, with: .color(Color(hex: paperColor.lineHex)), lineWidth: 0.7 * max(scale, 0.5))
    }

    static func draw(stroke: DrawingStroke, in context: inout GraphicsContext, size: CGSize, lineWidthScale: Double = 1) {
        // Same smoothing and pressure widths as the web renderer (StrokeGeometry).
        let shading = GraphicsContext.Shading.color(
            stroke.isEraser ? Color(hex: stroke.paperColor.hex) : Color(hex: stroke.color)
        )
        let baseWidth = abs(stroke.lineWidth) * lineWidthScale

        for segment in StrokeGeometry.segments(stroke.points) {
            let width = stroke.isEraser ? baseWidth : baseWidth * segment.widthFactor
            let start = denormalize(segment.start, size: size)

            if segment.isDot {
                let dot = CGRect(x: start.x - width / 2, y: start.y - width / 2, width: width, height: width)
                context.fill(Path(ellipseIn: dot), with: shading)
                continue
            }

            var path = Path()
            path.move(to: start)
            path.addQuadCurve(to: denormalize(segment.end, size: size), control: denormalize(segment.control, size: size))
            context.stroke(path, with: shading, style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
        }
    }

    static func draw(
        shape: WhiteboardShape,
        in context: inout GraphicsContext,
        size: CGSize,
        lineWidthScale: Double = 1,
        isPreview: Bool = false
    ) {
        let lineWidth = shape.lineWidth * lineWidthScale
        guard shape.points.count >= 2 else { return }

        var path = Path()
        let start = denormalize(shape.points[0], size: size)
        let end = denormalize(shape.points[1], size: size)

        switch shape.type {
        case .line:
            path.move(to: start)
            path.addLine(to: end)
        case .rectangle:
            path.addRect(CGRect(
                x: min(start.x, end.x),
                y: min(start.y, end.y),
                width: abs(end.x - start.x),
                height: abs(end.y - start.y)
            ))
        case .circle:
            let radius = hypot(end.x - start.x, end.y - start.y)
            path.addEllipse(in: CGRect(x: start.x - radius, y: start.y - radius, width: radius * 2, height: radius * 2))
        case .arrow:
            path.move(to: start)
            path.addLine(to: end)
            let headLength = max(15 * lineWidthScale, lineWidth * 4)
            let angle = atan2(end.y - start.y, end.x - start.x)
            path.move(to: end)
            path.addLine(to: CGPoint(
                x: end.x - headLength * cos(angle - .pi / 6),
                y: end.y - headLength * sin(angle - .pi / 6)
            ))
            path.move(to: end)
            path.addLine(to: CGPoint(
                x: end.x - headLength * cos(angle + .pi / 6),
                y: end.y - headLength * sin(angle + .pi / 6)
            ))
        case .axesL:
            path.move(to: start)
            path.addLine(to: CGPoint(x: end.x, y: start.y))
            path.move(to: start)
            path.addLine(to: CGPoint(x: start.x, y: end.y))
        case .axesCross:
            let dx = abs(end.x - start.x)
            let dy = abs(end.y - start.y)
            path.move(to: CGPoint(x: start.x - dx, y: start.y))
            path.addLine(to: CGPoint(x: start.x + dx, y: start.y))
            path.move(to: CGPoint(x: start.x, y: start.y - dy))
            path.addLine(to: CGPoint(x: start.x, y: start.y + dy))
        case .pen, .eraser:
            return
        }

        context.stroke(
            path,
            with: .color(Color(hex: shape.color).opacity(isPreview ? 0.55 : 1)),
            style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round, dash: isPreview ? [6, 6] : [])
        )
    }

    private static func denormalize(_ point: StrokePoint, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }

    private static func denormalize(_ point: StrokeGeometry.Point, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }
}
