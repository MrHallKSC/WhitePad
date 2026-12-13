import Foundation

@MainActor
final class AppRouter: ObservableObject {
    @Published var phase: SessionPhase = .idle

    private let deepLinkRouter = DeepLinkRouter()
    private var hubClient: WhiteboardHubClient?

    init() {
        // Screenshot runs in CI open straight onto a sample board (DemoMode.swift).
        if let scene = DemoScene.fromEnvironment() {
            phase = .joined(DemoBoard.session(for: scene))
        }
    }

    func handleIncomingURL(_ url: URL) {
        resolve(rawURL: url.absoluteString)
    }

    func resolve(rawURL: String) {
        do {
            let joinLink = try deepLinkRouter.parse(rawURL)
            phase = .resolvingJoinLink(joinLink)
        } catch let error as WhitePadError {
            phase = .failed(error)
        } catch {
            phase = .failed(.invalidJoinLink("Could not parse that join link."))
        }
    }

    func reset() {
        if case .joined(let session) = phase {
            session.close()
        }
        hubClient?.stop()
        hubClient = nil
        phase = .idle
    }

    func join(joinLink: JoinLink, displayName: String) async throws {
        let trimmedName = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedName.isEmpty else {
            throw WhitePadError.joinRejected("Please enter your name.")
        }

        guard trimmedName.count <= 50 else {
            throw WhitePadError.joinRejected("Names must be 50 characters or fewer.")
        }

        hubClient?.stop()

        let client = WhiteboardHubClient(serverBaseURL: joinLink.serverBaseURL)
        hubClient = client

        do {
            let response = try await client.joinRoom(
                roomId: joinLink.roomId,
                joinToken: joinLink.joinToken,
                displayName: trimmedName
            )

            let roomSession = try StudentRoomSession.make(from: response, joinLink: joinLink, hubClient: client)
            client.startListening()
            phase = .joined(roomSession)
        } catch {
            client.stop()
            hubClient = nil
            throw error
        }
    }
}
