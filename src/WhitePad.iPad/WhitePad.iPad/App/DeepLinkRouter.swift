import Foundation

struct DeepLinkRouter {
    // Managed App Configuration replaces the standalone default. An empty or
    // malformed managed list never falls back to the public test server.
    static var configuredServers: [String] {
        guard let managed = UserDefaults.standard.dictionary(forKey: "com.apple.configuration.managed") else {
            return ["https://whiteboard.mrhall.dev"]
        }
        return managed["AllowedServers"] as? [String] ?? []
    }

    private let servers: [String]?
    init(allowedServers: [String]? = nil) { servers = allowedServers }

    static func origin(_ value: String) -> URL? {
        guard var parts = URLComponents(string: value),
              parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.percentEncodedHost?.contains("%") == false,
              parts.user == nil, parts.password == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.query == nil, parts.fragment == nil,
              (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.path = ""
        parts.scheme = "https"
        parts.host = host
        if parts.port == 443 { parts.port = nil }
        return parts.url
    }

    private func approved(_ value: String) throws -> URL {
        guard let server = Self.origin(value),
              (servers ?? Self.configuredServers).compactMap(Self.origin).contains(server) else {
            throw WhitePadError.invalidJoinLink("Use an approved HTTPS WhitePad server. Ask your teacher for the school link.")
        }
        return server
    }

    func parse(_ rawValue: String) throws -> JoinLink {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw WhitePadError.invalidJoinLink("Enter a valid WhitePad join URL.")
        }

        switch components.scheme?.lowercased() {
        case "https":
            return try parseWebJoinURL(url, components: components)
        case "whitepad":
            return try parseCustomScheme(components)
        default:
            throw WhitePadError.invalidJoinLink("WhitePad links must start with https:// or whitepad://.")
        }
    }

    private func parseWebJoinURL(_ url: URL, components: URLComponents) throws -> JoinLink {
        let roomId = queryValue(named: "roomId", in: components)
            ?? queryValue(named: "room", in: components)
        let token = queryValue(named: "token", in: components)

        guard let roomId, !roomId.isEmpty else {
            throw WhitePadError.invalidJoinLink("The join link is missing a room ID.")
        }

        guard let token, !token.isEmpty else {
            throw WhitePadError.invalidJoinLink("The join link is missing a room token.")
        }

        guard components.user == nil, components.password == nil,
              components.percentEncodedHost?.contains("%") == false,
              let scheme = components.scheme, let host = components.host else {
            throw WhitePadError.invalidJoinLink("The join link is missing a server host.")
        }

        var serverComponents = URLComponents()
        serverComponents.scheme = scheme
        serverComponents.host = host
        serverComponents.port = components.port

        guard let serverBaseURL = serverComponents.url else {
            throw WhitePadError.invalidJoinLink("The server address is not valid.")
        }

        return JoinLink(serverBaseURL: try approved(serverBaseURL.absoluteString), roomId: roomId, joinToken: token, sourceURL: url)
    }

    private func parseCustomScheme(_ components: URLComponents) throws -> JoinLink {
        let roomId = queryValue(named: "roomId", in: components)
            ?? queryValue(named: "room", in: components)
        let token = queryValue(named: "token", in: components)
        let server = queryValue(named: "server", in: components)

        guard components.host?.lowercased() == "join", components.user == nil, components.password == nil, components.port == nil else {
            throw WhitePadError.invalidJoinLink("The app link must use whitepad://join.")
        }

        guard let roomId, !roomId.isEmpty else {
            throw WhitePadError.invalidJoinLink("The app link is missing a room ID.")
        }

        guard let token, !token.isEmpty else {
            throw WhitePadError.invalidJoinLink("The app link is missing a room token.")
        }

        guard let server,
              let serverBaseURL = URL(string: server) else {
            throw WhitePadError.invalidJoinLink("The app link is missing a valid server address.")
        }

        return JoinLink(serverBaseURL: try approved(serverBaseURL.absoluteString), roomId: roomId, joinToken: token, sourceURL: components.url)
    }

    private func queryValue(named name: String, in components: URLComponents) -> String? {
        components.queryItems?.first { $0.name == name }?.value
    }
}
