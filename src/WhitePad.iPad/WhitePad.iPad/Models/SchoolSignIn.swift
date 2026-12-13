import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

// School (Microsoft) sign-in for the iPad app, against the WhitePad server.
// The server runs the Microsoft sign-in itself; the app only opens its page
// in Apple's sign-in sheet and swaps the result for a token (server:
// Auth/AppSignIn.cs). Servers with sign-in off (the default, e.g. the test
// server) never show any of this: the app asks for a name as before.

/// What a server says about sign-in (/api/room-settings).
struct ServerSignInSettings: Decodable, Equatable {
    /// "none", "entra" or "dev".
    let auth: String
    /// Whether students may join with a typed name instead of signing in.
    let anonymousStudents: Bool

    var isEnabled: Bool { auth != "none" }

    /// Sign-in off: what a server that predates sign-in, or can't be asked, gets.
    static let off = ServerSignInSettings(auth: "none", anonymousStudents: true)
}

/// A signed-in school account on one server, kept in the keychain.
struct SchoolAccount: Codable, Equatable {
    let token: String
    let expiresAt: Date
    let name: String
    let username: String?

    func isExpired(now: Date = Date()) -> Bool {
        // A little early, so it doesn't run out halfway through joining.
        expiresAt.timeIntervalSince(now) < 60
    }
}

/// Where accounts are kept: one per server.
@MainActor
protocol SchoolAccountStore: AnyObject {
    func account(for server: URL) -> SchoolAccount?
    func save(_ account: SchoolAccount, for server: URL)
    func remove(for server: URL)
}

@MainActor
final class InMemorySchoolAccountStore: SchoolAccountStore {
    private(set) var accounts: [String: SchoolAccount] = [:]

    func account(for server: URL) -> SchoolAccount? { accounts[SchoolSignIn.serverKey(server)] }
    func save(_ account: SchoolAccount, for server: URL) { accounts[SchoolSignIn.serverKey(server)] = account }
    func remove(for server: URL) { accounts[SchoolSignIn.serverKey(server)] = nil }
}

/// One sign-in attempt: the PKCE verifier and the state that must come back.
struct SchoolSignInAttempt: Equatable {
    static let callbackScheme = "whitepad"
    static let redirectURI = "whitepad://signin"

    let server: URL
    let verifier: String
    let challenge: String
    let state: String

    /// A fresh attempt; nil only where SHA-256 isn't available (Linux tests).
    static func make(server: URL) -> SchoolSignInAttempt? {
        let verifier = SchoolSignIn.randomURLSafe(bytes: 32)
        guard let challenge = SchoolSignIn.pkceChallenge(for: verifier) else { return nil }
        return SchoolSignInAttempt(server: server, verifier: verifier, challenge: challenge, state: SchoolSignIn.randomURLSafe(bytes: 16))
    }

    /// The page the sign-in sheet opens.
    var startURL: URL {
        var components = URLComponents(url: server.appendingPathComponent("auth/app/start"), resolvingAgainstBaseURL: false)!
        components.queryItems = [
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
        ]
        return components.url!
    }

    /// The code from the URL the sheet finished on, if it is the answer to this attempt.
    func code(fromCallback url: URL) throws -> String {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == Self.callbackScheme,
              components.host?.lowercased() == "signin" else {
            throw WhitePadError.signInFailed("Sign-in didn't finish. Try again.")
        }
        let items = components.queryItems ?? []
        guard items.first(where: { $0.name == "state" })?.value == state,
              let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else {
            throw WhitePadError.signInFailed("Sign-in didn't finish. Try again.")
        }
        return code
    }
}

// WhitePad API calls never need to follow redirects. Keep credentials on
// the approved server and separate from browser cookies in the sign-in sheet.
final class WhitePadNetwork: NSObject, URLSessionTaskDelegate {
    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: WhitePadNetwork(), delegateQueue: nil)
    }()

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// Talks to the server's sign-in endpoints.
@MainActor
final class SchoolSignIn {
    typealias Loader = @MainActor (URLRequest) async throws -> (Data, URLResponse)

    private let load: Loader
    private let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            if let date = SchoolSignIn.parseDate(text) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Not a date: \(text)"))
        }
        return decoder
    }()

    init(load: Loader? = nil) {
        self.load = load ?? { request in try await WhitePadNetwork.session.data(for: request) }
    }

    /// Whether the server has sign-in on. Any failure (an older server, no
    /// network) counts as off, so joining works exactly as it did before.
    func settings(for server: URL) async -> ServerSignInSettings {
        var request = URLRequest(url: server.appendingPathComponent("api/room-settings"))
        request.timeoutInterval = 10
        guard let (data, response) = try? await load(request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let settings = try? decoder.decode(ServerSignInSettings.self, from: data) else {
            return .off
        }
        return settings
    }

    /// Swaps the code from the sign-in sheet for an account.
    func finish(_ attempt: SchoolSignInAttempt, code: String) async throws -> SchoolAccount {
        var request = URLRequest(url: attempt.server.appendingPathComponent("auth/app/token"))
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Self.formBody(["code": code, "code_verifier": attempt.verifier])

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await load(request)
        } catch {
            throw WhitePadError.signInFailed("Couldn't reach the WhitePad server to finish signing in.")
        }
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let token = try? decoder.decode(TokenResponse.self, from: data) else {
            throw WhitePadError.signInFailed("Sign-in didn't finish. Try again.")
        }
        return SchoolAccount(token: token.token, expiresAt: token.expiresAt, name: token.name, username: token.username)
    }

    func revoke(_ account: SchoolAccount, server: URL) async -> Bool {
        var request = URLRequest(url: server.appendingPathComponent("auth/app/signout"))
        request.httpMethod = "POST"
        request.timeoutInterval = 10
        request.setValue("Bearer " + account.token, forHTTPHeaderField: "Authorization")
        guard let (_, response) = try? await load(request),
              let http = response as? HTTPURLResponse else { return false }
        return http.statusCode == 204 || http.statusCode == 401
    }

    /// Whether the server still accepts the account (nil if it can't be asked).
    func isSignedIn(_ account: SchoolAccount, server: URL) async -> Bool? {
        var request = URLRequest(url: server.appendingPathComponent("api/me"))
        request.timeoutInterval = 10
        request.setValue("Bearer \(account.token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await load(request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let me = try? decoder.decode(MeResponse.self, from: data) else {
            return nil
        }
        return me.signedIn
    }

    private struct TokenResponse: Decodable {
        let token: String
        let expiresAt: Date
        let name: String
        let username: String?
    }

    private struct MeResponse: Decodable {
        let signedIn: Bool
    }

    // MARK: Helpers

    /// Accounts are kept per server: scheme, host and port.
    nonisolated static func serverKey(_ server: URL) -> String {
        var components = URLComponents()
        components.scheme = server.scheme?.lowercased()
        components.host = server.host?.lowercased()
        components.port = server.port
        return components.string ?? server.absoluteString
    }

    nonisolated static func randomURLSafe(bytes count: Int) -> String {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<count).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
        return base64URL(Data(bytes))
    }

    nonisolated static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// PKCE S256: base64url(SHA-256(verifier)). Apple platforms only.
    nonisolated static func pkceChallenge(for verifier: String) -> String? {
        #if canImport(CryptoKit)
        return base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        #else
        return nil
        #endif
    }

    nonisolated static func formBody(_ fields: [String: String]) -> Data {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        let body = fields.sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }
            .joined(separator: "&")
        return Data(body.utf8)
    }

    /// .NET writes dates like 2026-12-13T10:00:00.1234567+00:00.
    nonisolated static func parseDate(_ text: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFraction.date(from: text) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        if let date = plain.date(from: text) { return date }
        // More than three fraction digits: drop the extras and try again.
        if let dot = text.firstIndex(of: "."),
           let end = text[dot...].firstIndex(where: { !$0.isNumber && $0 != "." }) {
            let digits = text[text.index(after: dot)..<end].prefix(3)
            return withFraction.date(from: text[..<dot] + "." + digits + text[end...])
        }
        return nil
    }
}
