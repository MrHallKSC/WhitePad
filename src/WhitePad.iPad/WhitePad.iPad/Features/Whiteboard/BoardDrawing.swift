import SwiftUI
import UIKit

/// The teacher's picture, decoded and ready to draw.
struct ResolvedBoardPicture {
    let image: Image
    let size: CGSize
}

/// Decodes the teacher's picture once (off the main thread when prepared),
/// caches failed IDs to avoid retry loops, and releases the bitmap on removal.
@MainActor
final class BoardPictureImages {
    static let shared = BoardPictureImages()
    private var cached: (id: String, picture: ResolvedBoardPicture?)?
    private var latestPrepareId: String?

    func resolve(_ picture: BoardPicture?) -> ResolvedBoardPicture? {
        guard let picture else {
            cached = nil
            latestPrepareId = nil
            return nil
        }
        if let cached, cached.id == picture.id { return cached.picture }
        guard let uiImage = UIImage(data: picture.data) else {
            cached = (picture.id, nil)
            return nil
        }
        let resolved = ResolvedBoardPicture(image: Image(uiImage: uiImage), size: uiImage.size)
        cached = (picture.id, resolved)
        return resolved
    }

    func prepare(_ picture: BoardPicture?) async -> ResolvedBoardPicture? {
        guard let picture else {
            cached = nil
            latestPrepareId = nil
            return nil
        }
        let id = picture.id
        latestPrepareId = id
        if let cached, cached.id == id { return cached.picture }
        let data = picture.data
        let decoded: UIImage? = await Task.detached(priority: .userInitiated) {
            UIImage(data: data)?.preparingForDisplay()
        }.value
        guard !Task.isCancelled, latestPrepareId == id else { return nil }
        let resolved = decoded.map { ResolvedBoardPicture(image: Image(uiImage: $0), size: $0.size) }
        cached = (id, resolved)
        return resolved
    }
}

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
                    path.addEllipse(in: CGRect(x: x - 1.25, y: y - 1.25, width: 2.5, height: 2.5))
                    y += spacing
                }
                x += spacing
            }
            context.fill(path, with: .color(Color(hex: paperColor.dotHex)))
            return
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

    /// The teacher's picture, on the paper: multiplied in, so a white page
    /// takes on the paper colour and the pattern shows through.
    static func draw(picture: ResolvedBoardPicture, in context: inout GraphicsContext, size: CGSize) {
        let fraction = BoardPicture.rect(
            imageWidth: picture.size.width,
            imageHeight: picture.size.height,
            boardAspect: size.height > 0 ? size.width / size.height : 4.0 / 3.0
        )
        let rect = CGRect(
            x: fraction.minX * size.width,
            y: fraction.minY * size.height,
            width: fraction.width * size.width,
            height: fraction.height * size.height
        )
        var pictureContext = context
        pictureContext.blendMode = .multiply
        pictureContext.draw(picture.image, in: rect)
    }

    /// `erases`: the eraser takes ink away (drawing on a layer of ink over the
    /// teacher's picture) instead of painting the paper colour.
    static func draw(
        stroke: DrawingStroke,
        in context: inout GraphicsContext,
        size: CGSize,
        lineWidthScale: Double = 1,
        erases: Bool = false
    ) {
        // Same smoothing and pressure widths as the web renderer (StrokeGeometry).
        var context = context
        if stroke.isEraser && erases { context.blendMode = .clear }
        let shading = GraphicsContext.Shading.color(
            stroke.isEraser ? (erases ? .black : Color(hex: stroke.paperColor.hex)) : Color(hex: stroke.color)
        )
        let baseWidth = abs(stroke.lineWidth) * lineWidthScale

        var currentPath = Path()
        var currentWidth: Double?
        var lastEnd: CGPoint?

        func flush() {
            guard let width = currentWidth, !currentPath.isEmpty else { return }
            context.stroke(currentPath, with: shading, style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
            currentPath = Path()
            currentWidth = nil
            lastEnd = nil
        }

        for segment in StrokeGeometry.segments(stroke.points) {
            let width = stroke.isEraser ? baseWidth : baseWidth * segment.widthFactor
            let start = denormalize(segment.start, size: size)

            if segment.isDot {
                flush()
                let dot = CGRect(x: start.x - width / 2, y: start.y - width / 2, width: width, height: width)
                context.fill(Path(ellipseIn: dot), with: shading)
                continue
            }

            let end = denormalize(segment.end, size: size)
            let control = denormalize(segment.control, size: size)

            if let existingWidth = currentWidth, abs(existingWidth - width) <= 0.05 {
                if lastEnd != start {
                    currentPath.move(to: start)
                }
                currentPath.addQuadCurve(to: end, control: control)
                lastEnd = end
            } else {
                flush()
                currentWidth = width
                currentPath.move(to: start)
                currentPath.addQuadCurve(to: end, control: control)
                lastEnd = end
            }
        }
        flush()
    }

    /// CoreGraphics renderer for the offscreen committed-ink cache.
    static func draw(
        stroke: DrawingStroke,
        in cgContext: CGContext,
        size: CGSize,
        lineWidthScale: Double = 1,
        erases: Bool = true
    ) {
        cgContext.saveGState()
        defer { cgContext.restoreGState() }

        let cgColor: CGColor
        if stroke.isEraser && erases {
            cgContext.setBlendMode(.clear)
            cgColor = UIColor.black.cgColor
        } else {
            let hex = stroke.isEraser ? stroke.paperColor.hex : stroke.color
            let c = Color.hexComponents(hex)
            cgColor = UIColor(red: c.red, green: c.green, blue: c.blue, alpha: 1).cgColor
        }

        cgContext.setStrokeColor(cgColor)
        cgContext.setFillColor(cgColor)
        cgContext.setLineCap(.round)
        cgContext.setLineJoin(.round)

        let baseWidth = abs(stroke.lineWidth) * lineWidthScale
        var currentPath = CGMutablePath()
        var currentWidth: Double?
        var lastEnd: CGPoint?

        func flush() {
            guard let width = currentWidth, !currentPath.isEmpty else { return }
            cgContext.setLineWidth(width)
            cgContext.addPath(currentPath)
            cgContext.strokePath()
            currentPath = CGMutablePath()
            currentWidth = nil
            lastEnd = nil
        }

        for segment in StrokeGeometry.segments(stroke.points) {
            let width = stroke.isEraser ? baseWidth : baseWidth * segment.widthFactor
            let start = denormalize(segment.start, size: size)

            if segment.isDot {
                flush()
                let dot = CGRect(x: start.x - width / 2, y: start.y - width / 2, width: width, height: width)
                cgContext.fillEllipse(in: dot)
                continue
            }

            let end = denormalize(segment.end, size: size)
            let control = denormalize(segment.control, size: size)

            if let existingWidth = currentWidth, abs(existingWidth - width) <= 0.05 {
                if lastEnd != start {
                    currentPath.move(to: start)
                }
                currentPath.addQuadCurve(to: end, control: control)
                lastEnd = end
            } else {
                flush()
                currentWidth = width
                currentPath.move(to: start)
                currentPath.addQuadCurve(to: end, control: control)
                lastEnd = end
            }
        }
        flush()
    }

    static func draw(
        shape: WhiteboardShape,
        in context: inout GraphicsContext,
        size: CGSize,
        lineWidthScale: Double = 1,
        isPreview: Bool = false
    ) {
        let lineWidth = shape.lineWidth * lineWidthScale
        guard let path = shapePath(for: shape, size: size, lineWidthScale: lineWidthScale) else { return }

        context.stroke(
            path,
            with: .color(Color(hex: shape.color).opacity(isPreview ? 0.55 : 1)),
            style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round, dash: isPreview ? [6, 6] : [])
        )
    }

    /// CoreGraphics renderer for committed shapes on the offscreen ink cache.
    static func draw(
        shape: WhiteboardShape,
        in cgContext: CGContext,
        size: CGSize,
        lineWidthScale: Double = 1
    ) {
        guard let path = shapePath(for: shape, size: size, lineWidthScale: lineWidthScale) else { return }
        cgContext.saveGState()
        defer { cgContext.restoreGState() }

        let c = Color.hexComponents(shape.color)
        cgContext.setStrokeColor(UIColor(red: c.red, green: c.green, blue: c.blue, alpha: 1).cgColor)
        cgContext.setLineWidth(shape.lineWidth * lineWidthScale)
        cgContext.setLineCap(.round)
        cgContext.setLineJoin(.round)
        cgContext.addPath(path.cgPath)
        cgContext.strokePath()
    }

    private static func shapePath(for shape: WhiteboardShape, size: CGSize, lineWidthScale: Double) -> Path? {
        let lineWidth = shape.lineWidth * lineWidthScale
        guard shape.points.count >= 2 else { return nil }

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
            return nil
        }

        return path
    }

    private static func denormalize(_ point: StrokePoint, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }

    private static func denormalize(_ point: StrokeGeometry.Point, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }
}
