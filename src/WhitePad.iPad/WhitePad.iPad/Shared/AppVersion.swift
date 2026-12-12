import Foundation

/// The iPad app's own version: MARKETING_VERSION in WhitePad.iPad.xcodeproj
/// (the number the App Store / TestFlight shows), with CURRENT_PROJECT_VERSION
/// as the build number. Versioned separately from the server and web app.
enum AppVersion {
    static var current: String {
        format(
            version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String,
            build: Bundle.main.infoDictionary?["CFBundleVersion"] as? String
        )
    }

    /// e.g. "v0.1.0 (1)"; "v0.1.0" without a build number.
    static func format(version: String?, build: String?) -> String {
        let version = version?.trimmingCharacters(in: .whitespaces) ?? ""
        guard !version.isEmpty else { return "unknown version" }
        let build = build?.trimmingCharacters(in: .whitespaces) ?? ""
        return build.isEmpty ? "v\(version)" : "v\(version) (\(build))"
    }
}
