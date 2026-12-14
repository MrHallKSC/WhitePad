import Photos
import SwiftUI

/// Saves a picture of the student's board to the iPad's photo library
/// (More > Save Image to Photos). Asks only to add photos, never to read them.
enum BoardImageSaver {
    enum Outcome: Equatable {
        case saved
        /// The student (or the school's iPad settings) said no to adding photos.
        case notAllowed
        case failed
    }

    static func save(png: Data) async -> Outcome {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { return .notAllowed }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: png, options: nil)
            }
            return .saved
        } catch {
            return .failed
        }
    }

    /// The board as it looks on screen: paper, the teacher's picture and the
    /// ink (already drawn, `ink`), at the screen's resolution.
    @MainActor
    static func renderBoard(
        size: CGSize,
        scale: CGFloat,
        background: BackgroundType,
        paperColor: PaperColor,
        picture: ResolvedBoardPicture?,
        ink: CGImage?
    ) -> Data? {
        let view = Canvas { context, canvasSize in
            BoardDrawing.drawPaper(in: &context, size: canvasSize, background: background, paperColor: paperColor)
            if let picture {
                BoardDrawing.draw(picture: picture, in: &context, size: canvasSize)
            }
            if let ink {
                context.draw(Image(decorative: ink, scale: scale), in: CGRect(origin: .zero, size: canvasSize))
            }
        }
        .frame(width: size.width, height: size.height)
        return png(of: view, scale: scale)
    }

    /// The typed answer on the student's paper colour.
    @MainActor
    static func renderTypedAnswer(_ text: String, size: CGSize, scale: CGFloat, paperColor: PaperColor) -> Data? {
        let view = ZStack(alignment: .topLeading) {
            Color(hex: paperColor.hex)
            Text(text)
                .font(.system(size: 28))
                .lineSpacing(6)
                .foregroundStyle(Color(red: 0.07, green: 0.09, blue: 0.15))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(40)
        }
        .frame(width: size.width, height: size.height)
        return png(of: view, scale: scale)
    }

    @MainActor
    private static func png(of view: some View, scale: CGFloat) -> Data? {
        let renderer = ImageRenderer(content: view)
        renderer.scale = scale
        return renderer.uiImage?.pngData()
    }
}
