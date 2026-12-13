import Foundation

/// The join screen's state: asks the server whether school sign-in is on,
/// joins straight away with a saved school account, and otherwise offers
/// signing in and/or typing a name. With sign-in off (the default, e.g. the
/// test server) it is the plain name form, as before.
@MainActor
final class JoinScreenModel: ObservableObject {
    enum Phase: Equatable {
        /// Asking the server about sign-in.
        case checking
        /// Showing the sign-in button and/or the name form.
        case ready
        case signingIn
        case joining
    }

    let joinLink: JoinLink
    @Published private(set) var phase: Phase = .checking
    @Published private(set) var settings: ServerSignInSettings = .off
    /// The signed-in account for this server, when sign-in is on.
    @Published private(set) var account: SchoolAccount?
    @Published var errorMessage: String?

    private let router: AppRouter
    private let makeAttempt: (URL) -> SchoolSignInAttempt?
    private var attempt: SchoolSignInAttempt?
    private var hasLoaded = false

    init(
        joinLink: JoinLink,
        router: AppRouter,
        makeAttempt: @escaping (URL) -> SchoolSignInAttempt? = SchoolSignInAttempt.make
    ) {
        self.joinLink = joinLink
        self.router = router
        self.makeAttempt = makeAttempt
    }

    private var server: URL { joinLink.serverBaseURL }

    /// Students may type a name (sign-in off, or the server allows it).
    var canTypeName: Bool { !settings.isEnabled || settings.anonymousStudents }
    /// Offer "Sign in with school account".
    var canSignIn: Bool { settings.isEnabled && account == nil }

    /// Call once when the screen appears.
    func load() async {
        guard !hasLoaded else { return }
        hasLoaded = true

        settings = await router.schoolSignIn.settings(for: server)
        if settings.isEnabled, let saved = router.accounts.account(for: server) {
            let stillValid = saved.isExpired() ? false : await router.schoolSignIn.isSignedIn(saved, server: server)
            if stillValid == false {
                // Run out or no longer accepted: sign in again.
                router.accounts.remove(for: server)
            } else {
                account = saved
            }
        }

        phase = .ready
        if account != nil {
            await join(displayName: "")
        }
    }

    /// Starts signing in: the page for the sign-in sheet to open.
    func beginSignIn() -> URL? {
        guard let attempt = makeAttempt(server) else {
            errorMessage = "Signing in isn't available on this device."
            return nil
        }
        self.attempt = attempt
        errorMessage = nil
        phase = .signingIn
        return attempt.startURL
    }

    /// The sign-in sheet finished on `callback`: swap it for an account and join.
    func finishSignIn(callback: URL) async {
        guard let attempt else { return }
        self.attempt = nil
        do {
            let code = try attempt.code(fromCallback: callback)
            let signedIn = try await router.schoolSignIn.finish(attempt, code: code)
            router.accounts.save(signedIn, for: server)
            account = signedIn
            phase = .ready
            await join(displayName: "")
        } catch {
            phase = .ready
            errorMessage = (error as? WhitePadError)?.message ?? "Sign-in didn't finish. Try again."
        }
    }

    /// The sheet was closed, or couldn't open.
    func signInStopped(message: String? = nil) {
        attempt = nil
        phase = .ready
        errorMessage = message
    }

    /// Forget the account on this iPad (Microsoft may still remember the
    /// student in the sign-in sheet; it offers to switch account there).
    func signOut() async {
        account = nil
        await router.signOut(server: server)
        errorMessage = router.signOutWarning
    }

    func join(displayName: String) async {
        guard phase == .ready else { return }
        phase = .joining
        errorMessage = nil
        do {
            try await router.join(joinLink: joinLink, displayName: displayName, account: account)
            // The router moves on to the whiteboard.
        } catch WhitePadError.signInRequired(let message) {
            // The saved account wasn't accepted (or sign-in is required and there is none).
            if account != nil {
                router.accounts.remove(for: server)
                account = nil
            }
            phase = .ready
            errorMessage = message
        } catch let error as WhitePadError {
            phase = .ready
            errorMessage = error.message
        } catch {
            phase = .ready
            errorMessage = "Failed to join room. Please check the link and try again."
        }
    }
}
