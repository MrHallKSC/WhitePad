import Foundation

@MainActor
final class AppRouter: ObservableObject {
    @Published var phase: SessionPhase = .idle

    private let deepLinkRouter = DeepLinkRouter()
    private var hubClient: WhiteboardHubClientProtocol?
    private let makeHubClient: @MainActor (URL, String?) -> WhiteboardHubClientProtocol
    /// School sign-in accounts (keychain in the app) and the server calls for them.
    let accounts: SchoolAccountStore
    let schoolSignIn: SchoolSignIn

    init(
        accounts: SchoolAccountStore = InMemorySchoolAccountStore(),
        schoolSignIn: SchoolSignIn? = nil,
        makeHubClient: (@MainActor (URL, String?) -> WhiteboardHubClientProtocol)? = nil,
        demoScene: DemoScene? = DemoScene.fromEnvironment()
    ) {
        self.accounts = accounts
        self.schoolSignIn = schoolSignIn ?? SchoolSignIn()
        self.makeHubClient = makeHubClient ?? { server, token in
            WhiteboardHubClient(serverBaseURL: server, accessToken: token)
        }

        // Screenshot runs in CI open straight onto a join screen or a sample
        // board (DemoMode.swift).
        switch demoScene {
        case nil, .join:
            break
        case .joinName:
            phase = .resolvingJoinLink(DemoScene.joinLink)
        case let scene?:
            phase = .joined(DemoBoard.session(for: scene))
        }
    }

    func handleIncomingURL(_ url: URL) {
        resolve(rawURL: url.absoluteString, preserveActiveSessionOnFailure: true)
    }

    func resolve(rawURL: String, preserveActiveSessionOnFailure: Bool = false) {
        do {
            let joinLink = try deepLinkRouter.parse(rawURL)
            if case .joined(let session) = phase {
                session.close()
                hubClient?.stop()
                hubClient = nil
            }
            phase = .resolvingJoinLink(joinLink)
        } catch let error as WhitePadError {
            if preserveActiveSessionOnFailure, case .joined = phase {
                return
            }
            phase = .failed(error)
        } catch {
            if preserveActiveSessionOnFailure, case .joined = phase {
                return
            }
            phase = .failed(.invalidJoinLink("Could not parse that join link."))
        }
    }

    @Published var signOutWarning: String?

    func signOut(server: URL) async {
        guard let account = accounts.account(for: server) else { return }
        accounts.remove(for: server)
        if case .joined(let session) = phase, session.joinLink.serverBaseURL == server { reset() }
        signOutWarning = nil
        if !(await schoolSignIn.revoke(account, server: server)) {
            signOutWarning = "Signed out on this iPad. The server could not confirm sign-out. Ask IT to revoke the session if needed."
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

    /// Joins the room. With a school account the server uses the account's
    /// name (whatever is typed), so no name is needed.
    func join(joinLink: JoinLink, displayName: String, account: SchoolAccount? = nil) async throws {
        var name = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
        if let account, name.isEmpty {
            name = account.name
        }
        guard !name.isEmpty else {
            throw WhitePadError.joinRejected("Please enter your name.")
        }

        if account == nil {
            guard name.count <= 50 else {
                throw WhitePadError.joinRejected("Names must be 50 characters or fewer.")
            }
        } else {
            name = String(name.prefix(50))
        }

        hubClient?.stop()

        let client = makeHubClient(joinLink.serverBaseURL, account?.token)
        hubClient = client

        do {
            let response = try await client.joinRoom(
                roomId: joinLink.roomId,
                joinToken: joinLink.joinToken,
                displayName: name
            )
            if response.signInRequired == true {
                throw WhitePadError.signInRequired(response.error ?? "Sign in with your school account to join.")
            }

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
