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
    "WhitePad.iPad/App/DemoMode.swift",
    "WhitePad.iPad/Features/Join/JoinLink.swift",
    "WhitePad.iPad/Features/Join/JoinScreenModel.swift",
    "WhitePad.iPad/Models/BoardHistory.swift",
    "WhitePad.iPad/Models/BoardReplay.swift",
    "WhitePad.iPad/Models/DrawingStroke.swift",
    "WhitePad.iPad/Models/DrawingStrokeRecorder.swift",
    "WhitePad.iPad/Models/EraserHitTest.swift",
    "WhitePad.iPad/Models/HubMessages.swift",
    "WhitePad.iPad/Models/JoinRoomResponse.swift",
    "WhitePad.iPad/Models/RoomSettings.swift",
    "WhitePad.iPad/Models/SchoolSignIn.swift",
    "WhitePad.iPad/Models/SpotlightBoard.swift",
    "WhitePad.iPad/Models/StudentRoomSession.swift",
    "WhitePad.iPad/Models/StrokeGeometry.swift",
    "WhitePad.iPad/Models/TouchArbiter.swift",
    "WhitePad.iPad/Services/WhiteboardHubClient.swift",
    "WhitePad.iPad/Shared/AppVersion.swift",
    "WhitePad.iPad/Shared/SessionPhase.swift",
    "WhitePad.iPad/Shared/WhitePadError.swift",
    "LinuxSupport/Shims/LinuxShims.swift",
]

// The CoreGraphics stand-in only exists on Linux: on macOS it would shadow
// Apple's real CoreGraphics module.
#if os(Linux)
let linuxTargets: [Target] = [
    // On Linux, Foundation already provides CGFloat/CGPoint/CGSize/CGRect.
    .target(name: "CoreGraphics", path: "LinuxSupport/CoreGraphics"),
]
let platformDependencies: [Target.Dependency] = ["CoreGraphics"]
#else
let linuxTargets: [Target] = []
let platformDependencies: [Target.Dependency] = []
#endif

let package = Package(
    name: "WhitePadiPadCore",
    // macOS lets CI run these tests, incl. the integration tests, on Apple's networking stack.
    platforms: [.macOS(.v14), .iOS(.v17)],
    targets: linuxTargets + [
        // Module name matches the app target so tests keep using
        // `@testable import WhitePad_iPad`.
        .target(
            name: "WhitePad_iPad",
            dependencies: platformDependencies,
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
                "WhitePad.iPad/Features/Whiteboard/DrawingInputView.swift",
                "WhitePad.iPad/Features/Whiteboard/WhiteboardChrome.swift",
                "WhitePad.iPad/Services/KeychainSchoolAccountStore.swift",
                "CHANGELOG.md",
                "WhitePad.iPadTests",
                "LinuxSupport/CoreGraphics",
                "docs",
                "IntegrationTests",
            ],
            sources: appSources
        ),
        .testTarget(
            name: "WhitePad_iPadTests",
            dependencies: ["WhitePad_iPad"] + platformDependencies,
            path: "WhitePad.iPadTests"
        ),
        // Real server behind a proxy that simulates Wi-Fi trouble; run with
        // `node IntegrationTests/harness.mjs`. A plain `swift test` skips them.
        // Needs Apple's URLSession or a libcurl built with WebSocket support.
        .testTarget(
            name: "WhitePad_iPadIntegrationTests",
            dependencies: ["WhitePad_iPad"] + platformDependencies,
            path: "IntegrationTests",
            exclude: ["harness.mjs"]
        ),
    ]
)
