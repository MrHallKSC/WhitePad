import SwiftUI

/// A classmate's board that the teacher is showing to the class. It covers the
/// student's own board (kept underneath) until the teacher stops showing it,
/// and updates live as the classmate draws or types.
struct SpotlightView: View {
    let spotlight: Spotlight
    let board: SpotlightBoard
    /// The teacher's picture, behind the classmate's ink too.
    var picture: BoardPicture? = nil

    private var title: String {
        spotlight.displayName.map { "\($0)'s answer" } ?? "Look at this answer"
    }

    var body: some View {
        ZStack {
            Color(red: 0.12, green: 0.11, blue: 0.29)
                .ignoresSafeArea()

            VStack(spacing: 14) {
                Label(title, systemImage: "rectangle.inset.filled.and.person.filled")
                    .font(.title2.weight(.bold))
                    .foregroundStyle(.white)

                GeometryReader { geometry in
                    let size = Self.fit(geometry.size)
                    boardView
                        .frame(width: size.width, height: size.height)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .shadow(color: .black.opacity(0.35), radius: 20, y: 10)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .padding(16)
        }
        // Touches stop here: the student's own board underneath can't be drawn on.
        .contentShape(Rectangle())
        .onTapGesture { }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(board.inputMode == .type && !board.text.isEmpty ? "\(title): \(board.text)" : title)
    }

    /// The largest 4:3 board that fits (boards are shown at the shape of an iPad screen).
    static func fit(_ available: CGSize) -> CGSize {
        let width = min(available.width, available.height * 4 / 3)
        return CGSize(width: max(width, 0), height: max(width * 3 / 4, 0))
    }

    @ViewBuilder
    private var boardView: some View {
        if board.inputMode == .type {
            GeometryReader { geometry in
                let scale = geometry.size.width / BoardDrawing.referenceWidth
                ZStack(alignment: .topLeading) {
                    Color(hex: board.paperColor.hex)
                    Text(board.text.isEmpty ? "Typing…" : board.text)
                        .font(.system(size: 40 * max(scale, 0.5)))
                        .lineSpacing(6 * scale)
                        .minimumScaleFactor(0.3)
                        .foregroundStyle(board.text.isEmpty
                            ? Color.black.opacity(0.35)
                            : Color(red: 0.07, green: 0.09, blue: 0.15))
                        .padding(32 * scale)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
        } else {
            let resolvedPicture = BoardPictureImages.shared.resolve(picture)
            Canvas { context, size in
                let scale = size.width / BoardDrawing.referenceWidth
                BoardDrawing.drawPaper(
                    in: &context,
                    size: size,
                    background: board.background,
                    paperColor: board.paperColor,
                    scale: scale
                )
                let lineWidthScale = max(0.5, scale)
                let drawInk = { (layer: inout GraphicsContext, erases: Bool) in
                    for id in board.drawOrder {
                        if let stroke = board.strokes[id] {
                            BoardDrawing.draw(stroke: stroke, in: &layer, size: size, lineWidthScale: lineWidthScale, erases: erases)
                        } else if let shape = board.shapes[id] {
                            BoardDrawing.draw(shape: shape, in: &layer, size: size, lineWidthScale: lineWidthScale)
                        }
                    }
                }
                if let resolvedPicture {
                    BoardDrawing.draw(picture: resolvedPicture, in: &context, size: size)
                    context.drawLayer { layer in drawInk(&layer, true) }
                } else {
                    drawInk(&context, false)
                }
            }
        }
    }
}
