// swift-tools-version:6.0
//
// Builds the iPad app's non-UI code (models, hub client, routing) and its unit
// tests with SwiftPM (Swift 6.1 or later), so they can run on Linux and in
// Linux CI (`swift test` here). SwiftUI, Combine and CoreGraphics don't exist
// on Linux; LinuxSupport/ holds minimal stand-ins used only there.
//
// Don't mark XCTestCase classes @MainActor: Linux XCTest aborts on them. Wrap
// test bodies in onMainSync { } / await onMain { } instead
// (WhitePad.iPadTests/MainActorTestSupport.swift).
//
// The app itself is built from WhitePad.iPad.xcodeproj: open that in Xcode,
// not this file. When adding a non-UI source file to the app, add it to
// `appSources` below as well.
import PackageDescription

let appSources = [
    "WhitePad.iPad/App/AppRouter.swift",
    "WhitePad.iPad/App/DeepLinkRouter.swift",
    "WhitePad.iPad/Features/Join/JoinLink.swift",
    "WhitePad.iPad/Models/BoardReplay.swift",
    "WhitePad.iPad/Models/DrawingStroke.swift",
    "WhitePad.iPad/Models/DrawingStrokeRecorder.swift",
    "WhitePad.iPad/Models/HubMessages.swift",
    "WhitePad.iPad/Models/JoinRoomResponse.swift",
    "WhitePad.iPad/Models/RoomSettings.swift",
    "WhitePad.iPad/Models/StudentRoomSession.swift",
    "WhitePad.iPad/Models/StudentSession.swift",
    "WhitePad.iPad/Services/WhiteboardHubClient.swift",
    "WhitePad.iPad/Shared/SessionPhase.swift",
    "WhitePad.iPad/Shared/WhitePadError.swift",
    "LinuxSupport/Shims/LinuxShims.swift",
]

let linuxOnly = TargetDependencyCondition.when(platforms: [.linux])

let package = Package(
    name: "WhitePadiPadCore",
    targets: [
        // Stand-in for Apple's CoreGraphics: on Linux, Foundation already
        // provides CGFloat/CGPoint/CGSize/CGRect.
        .target(
            name: "CoreGraphics",
            path: "LinuxSupport/CoreGraphics"
        ),
        // Module name matches the app target so tests keep using
        // `@testable import WhitePad_iPad`.
        .target(
            name: "WhitePad_iPad",
            dependencies: [.target(name: "CoreGraphics", condition: linuxOnly)],
            path: ".",
            exclude: [
                "WhitePad.iPad.xcodeproj",
                "WhitePad.iPad/Info.plist",
                "WhitePad.iPad/WhitePadApp.swift",
                "WhitePad.iPad/App/AppRootView.swift",
                "WhitePad.iPad/Features/Join/JoinLinkEntryView.swift",
                "WhitePad.iPad/Features/Join/JoinedRoomView.swift",
                "WhitePad.iPad/Features/Join/ParsedJoinLinkView.swift",
                "WhitePad.iPad/Features/Whiteboard/NativeWhiteboardView.swift",
                "WhitePad.iPadTests",
                "LinuxSupport/CoreGraphics",
                "docs",
            ],
            sources: appSources
        ),
        .testTarget(
            name: "WhitePad_iPadTests",
            dependencies: [
                "WhitePad_iPad",
                .target(name: "CoreGraphics", condition: linuxOnly),
            ],
            path: "WhitePad.iPadTests"
        ),
    ]
)
