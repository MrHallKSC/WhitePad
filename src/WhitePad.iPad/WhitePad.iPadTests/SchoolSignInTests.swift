import XCTest
@testable import WhitePad_iPad

/// School sign-in (SchoolSignIn.swift, JoinScreenModel.swift) against a
/// scripted server. Sign-in off must leave joining exactly as before.
final class SchoolSignInTests: XCTestCase {
    private static let server = URL(string: "https://whitepad.example")!
    private static let link = JoinLink(serverBaseURL: server, roomId: "room-1", joinToken: "JOIN", sourceURL: nil)
    private static let attempt = SchoolSignInAttempt(
        server: server,
        verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk",
        challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        state: "STATE"
    )
    private static let account = SchoolAccount(
        token: "APP-TOKEN",
        expiresAt: Date().addingTimeInterval(86_400 * 30),
        name: "Ada Pupil",
        username: "ada@school.example"
    )

    // MARK: Sign-in pieces

    func testPkceChallengeMatchesTheRfcExample() throws {
        guard let challenge = SchoolSignIn.pkceChallenge(for: Self.attempt.verifier) else {
            throw XCTSkip("SHA-256 (CryptoKit) is Apple-only.")
        }
        XCTAssertEqual(challenge, Self.attempt.challenge)
    }

    func testStartURLAsksForTheAppRedirectWithPkce() throws {
        let components = try XCTUnwrap(URLComponents(url: Self.attempt.startURL, resolvingAgainstBaseURL: false))
        let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })

        XCTAssertEqual(components.host, "whitepad.example")
        XCTAssertEqual(components.path, "/auth/app/start")
        XCTAssertEqual(query["redirect_uri"], "whitepad://signin")
        XCTAssertEqual(query["code_challenge"], Self.attempt.challenge)
        XCTAssertEqual(query["code_challenge_method"], "S256")
        XCTAssertEqual(query["state"], "STATE")
    }

    func testCallbackNeedsTheSameStateAndACode() throws {
        XCTAssertEqual(try Self.attempt.code(fromCallback: URL(string: "whitepad://signin?code=C0DE&state=STATE")!), "C0DE")
        XCTAssertThrowsError(try Self.attempt.code(fromCallback: URL(string: "whitepad://signin?code=C0DE&state=OTHER")!))
        XCTAssertThrowsError(try Self.attempt.code(fromCallback: URL(string: "whitepad://signin?state=STATE")!))
        XCTAssertThrowsError(try Self.attempt.code(fromCallback: URL(string: "whitepad://join?code=C0DE&state=STATE")!))
    }

    func testRandomValuesAreUrlSafeAndLongEnoughForPkce() {
        let verifier = SchoolSignIn.randomURLSafe(bytes: 32)
        XCTAssertEqual(verifier.count, 43)
        XCTAssertTrue(verifier.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
        XCTAssertNotEqual(verifier, SchoolSignIn.randomURLSafe(bytes: 32))
    }

    func testReadsDotNetDates() throws {
        let date = try XCTUnwrap(SchoolSignIn.parseDate("2026-12-13T10:00:00.1234567+00:00"))
        XCTAssertEqual(date.timeIntervalSince1970, 1_797_156_000.123, accuracy: 0.001)
        XCTAssertNotNil(SchoolSignIn.parseDate("2026-12-13T10:00:00Z"))
        XCTAssertNil(SchoolSignIn.parseDate("soon"))
    }

    func testAccountsAreKeptPerServer() {
        onMainSync {
            let store = InMemorySchoolAccountStore()
            store.save(Self.account, for: URL(string: "https://WhitePad.example/join?roomId=x")!)

            XCTAssertEqual(store.account(for: Self.server), Self.account)
            XCTAssertNil(store.account(for: URL(string: "https://whitepad.example:8443")!))
            XCTAssertNil(store.account(for: URL(string: "https://other.example")!))
        }
    }

    func testHubClientSendsTheTokenOnlyWhenSignedIn() {
        onMainSync {
            let request = URLRequest(url: URL(string: "https://whitepad.example/hub/whiteboard")!)
            let signedIn = WhiteboardHubClient(serverBaseURL: Self.server, accessToken: "APP-TOKEN")
            let anonymous = WhiteboardHubClient(serverBaseURL: Self.server)

            XCTAssertEqual(signedIn.authorized(request).value(forHTTPHeaderField: "Authorization"), "Bearer APP-TOKEN")
            XCTAssertNil(anonymous.authorized(request).value(forHTTPHeaderField: "Authorization"))
        }
    }

    // MARK: Server calls

    func testSettingsCountAsOffWhenTheServerCantSay() async {
        await onMain {
            for server in [FakeServer(settings: nil), FakeServer(settings: "not json"), FakeServer(offline: true)] {
                let settings = await SchoolSignIn(load: server.load).settings(for: Self.server)
                XCTAssertEqual(settings, .off)
            }
            let entra = FakeServer(settings: #"{"staffCodeRequired":false,"schoolData":false,"auth":"entra","anonymousStudents":false}"#)
            let settings = await SchoolSignIn(load: entra.load).settings(for: Self.server)
            XCTAssertTrue(settings.isEnabled)
            XCTAssertFalse(settings.anonymousStudents)
        }
    }

    func testFinishPostsTheCodeAndVerifier() async throws {
        try await onMain {
            let server = FakeServer()
            let account = try await SchoolSignIn(load: server.load).finish(Self.attempt, code: "C0DE")

            XCTAssertEqual(account.token, "NEW-TOKEN")
            XCTAssertEqual(account.name, "Ada Pupil")
            let post = try XCTUnwrap(server.requests.first { $0.url?.path == "/auth/app/token" })
            XCTAssertEqual(post.httpMethod, "POST")
            XCTAssertEqual(post.httpBody.map { String(decoding: $0, as: UTF8.self) },
                           "code=C0DE&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        }
    }

    func testFinishFailsWhenTheServerRefusesTheCode() async {
        await onMain {
            let server = FakeServer(tokenStatus: 400)
            do {
                _ = try await SchoolSignIn(load: server.load).finish(Self.attempt, code: "C0DE")
                XCTFail("Expected sign-in to fail")
            } catch {
                XCTAssertEqual(error as? WhitePadError, .signInFailed("Sign-in didn't finish. Try again."))
            }
        }
    }

    // MARK: Join screen

    func testSignInOff_NameFormAsBefore_EvenWithASavedAccount() async {
        await onMain {
            let world = World(server: FakeServer(settings: nil))
            world.accounts.save(Self.account, for: Self.server)
            let model = world.model()

            await model.load()
            XCTAssertEqual(model.phase, .ready)
            XCTAssertTrue(model.canTypeName)
            XCTAssertFalse(model.canSignIn)
            XCTAssertNil(model.account)
            XCTAssertTrue(world.hub.calls.isEmpty, "Doesn't join until a name is typed")

            world.hub.joinResponses = [.joined(displayName: "Oliver")]
            await model.join(displayName: "  Oliver ")
            XCTAssertEqual(world.hub.calls, ["join:Oliver"])
            XCTAssertEqual(world.tokens, [nil], "No token sent to a server with sign-in off")
            XCTAssertTrue(world.isJoined)
        }
    }

    func testSignInOn_SavedAccountJoinsStraightAway() async {
        await onMain {
            let world = World(server: FakeServer(settings: Self.entraSettings(anonymous: true)))
            world.accounts.save(Self.account, for: Self.server)
            world.hub.joinResponses = [.joined(displayName: "Ada Pupil")]
            let model = world.model()

            await model.load()

            XCTAssertEqual(world.hub.calls, ["join:Ada Pupil"])
            XCTAssertEqual(world.tokens, ["APP-TOKEN"])
            XCTAssertTrue(world.isJoined)
        }
    }

    func testSignInOn_AccountTheServerNoLongerAcceptsIsForgotten() async {
        await onMain {
            let world = World(server: FakeServer(settings: Self.entraSettings(anonymous: true), signedIn: false))
            world.accounts.save(Self.account, for: Self.server)
            let model = world.model()

            await model.load()

            XCTAssertNil(model.account)
            XCTAssertNil(world.accounts.account(for: Self.server))
            XCTAssertTrue(model.canSignIn)
            XCTAssertTrue(model.canTypeName)
            XCTAssertTrue(world.hub.calls.isEmpty)
        }
    }

    func testSignInOn_ServerUnreachableForTheCheck_KeepsTheAccountAndTries() async {
        await onMain {
            let server = FakeServer(settings: Self.entraSettings(anonymous: false))
            server.meOffline = true
            let world = World(server: server)
            world.accounts.save(Self.account, for: Self.server)
            world.hub.joinResponses = [.joined(displayName: "Ada Pupil")]

            await world.model().load()

            XCTAssertEqual(world.tokens, ["APP-TOKEN"])
        }
    }

    func testSignInOn_SignInRequiredAtJoin_ForgetsTheAccount() async {
        await onMain {
            let world = World(server: FakeServer(settings: Self.entraSettings(anonymous: false)))
            world.accounts.save(Self.account, for: Self.server)
            var refused = JoinRoomResponse.failure("Sign in with your school account to join.")
            refused.signInRequired = true
            world.hub.joinResponses = [refused]
            let model = world.model()

            await model.load()

            XCTAssertNil(model.account)
            XCTAssertNil(world.accounts.account(for: Self.server))
            XCTAssertEqual(model.errorMessage, "Sign in with your school account to join.")
            XCTAssertTrue(model.canSignIn)
            XCTAssertFalse(model.canTypeName)
            XCTAssertFalse(world.isJoined)
        }
    }

    func testSignIn_FinishesSavesAndJoins() async throws {
        try await onMain {
            let world = World(server: FakeServer(settings: Self.entraSettings(anonymous: false)))
            world.hub.joinResponses = [.joined(displayName: "Ada Pupil")]
            let model = world.model()
            await model.load()

            let start = try XCTUnwrap(model.beginSignIn())
            XCTAssertEqual(start, Self.attempt.startURL)
            XCTAssertEqual(model.phase, .signingIn)

            await model.finishSignIn(callback: URL(string: "whitepad://signin?code=C0DE&state=STATE")!)

            XCTAssertEqual(world.accounts.account(for: Self.server)?.token, "NEW-TOKEN")
            XCTAssertEqual(world.tokens, ["NEW-TOKEN"])
            XCTAssertTrue(world.isJoined)
        }
    }

    func testSignIn_WrongStateIsRefused() async throws {
        try await onMain {
            let world = World(server: FakeServer(settings: Self.entraSettings(anonymous: true)))
            let model = world.model()
            await model.load()

            _ = try XCTUnwrap(model.beginSignIn())
            await model.finishSignIn(callback: URL(string: "whitepad://signin?code=C0DE&state=SOMEONE-ELSE")!)

            XCTAssertEqual(model.phase, .ready)
            XCTAssertNotNil(model.errorMessage)
            XCTAssertNil(world.accounts.account(for: Self.server))
            XCTAssertTrue(world.hub.calls.isEmpty)
        }
    }

    func testSignOut_ForgetsTheAccountOnThisIpad() async {
        await onMain {
            let server = FakeServer(settings: Self.entraSettings(anonymous: true))
            let world = World(server: server)
            world.accounts.save(Self.account, for: Self.server)
            world.hub.joinResponses = [.failure("Room not found")]
            let model = world.model()
            await model.load()
            XCTAssertEqual(model.account, Self.account)

            await model.signOut()
            XCTAssertEqual(server.requests.last?.url?.path, "/auth/app/signout")
            XCTAssertEqual(server.requests.last?.httpMethod, "POST")
            XCTAssertEqual(server.requests.last?.value(forHTTPHeaderField: "Authorization"), "Bearer APP-TOKEN")
            XCTAssertNil(model.errorMessage)

            XCTAssertNil(model.account)
            XCTAssertNil(world.accounts.account(for: Self.server))
            XCTAssertTrue(model.canSignIn)
        }
    }

    func testOfflineSignOutClearsLocalAccountAndReportsUnconfirmedRevocation() async {
        await onMain {
            let world = World(server: FakeServer(offline: true))
            world.accounts.save(Self.account, for: Self.server)
            await world.router.signOut(server: Self.server)
            XCTAssertNil(world.accounts.account(for: Self.server))
            XCTAssertNotNil(world.router.signOutWarning)
        }
    }

    // MARK: Helpers

    private static func entraSettings(anonymous: Bool) -> String {
        #"{"staffCodeRequired":false,"schoolData":false,"auth":"entra","anonymousStudents":\#(anonymous)}"#
    }

    @MainActor
    private final class World {
        let accounts = InMemorySchoolAccountStore()
        let hub = FakeHubClient()
        let router: AppRouter
        /// The sign-in token each hub client was made with.
        var tokens: [String?] = []

        init(server: FakeServer) {
            var made: (String?) -> Void = { _ in }
            let hub = self.hub
            router = AppRouter(
                accounts: accounts,
                schoolSignIn: SchoolSignIn(load: server.load),
                makeHubClient: { _, token in
                    made(token)
                    return hub
                }
            )
            made = { [unowned self] token in self.tokens.append(token) }
        }

        func model() -> JoinScreenModel {
            JoinScreenModel(joinLink: SchoolSignInTests.link, router: router, makeAttempt: { _ in SchoolSignInTests.attempt })
        }

        var isJoined: Bool {
            if case .joined = router.phase { return true }
            return false
        }
    }

    /// Answers the sign-in endpoints the way the server does.
    @MainActor
    private final class FakeServer {
        let settings: String?
        let offline: Bool
        let signedIn: Bool
        let tokenStatus: Int
        var meOffline = false
        var requests: [URLRequest] = []

        init(settings: String? = nil, offline: Bool = false, signedIn: Bool = true, tokenStatus: Int = 200) {
            self.settings = settings
            self.offline = offline
            self.signedIn = signedIn
            self.tokenStatus = tokenStatus
        }

        var load: SchoolSignIn.Loader {
            { request in try self.respond(to: request) }
        }

        private func respond(to request: URLRequest) throws -> (Data, URLResponse) {
            requests.append(request)
            if offline { throw URLError(.notConnectedToInternet) }
            let url = request.url!
            switch url.path {
            case "/api/room-settings":
                guard let settings else { return Self.reply(url, 404, "") }
                return Self.reply(url, 200, settings)
            case "/api/me":
                if meOffline { throw URLError(.timedOut) }
                let isBearer = request.value(forHTTPHeaderField: "Authorization") == "Bearer APP-TOKEN"
                return Self.reply(url, 200, #"{"signedIn":\#(isBearer && signedIn),"name":null,"username":null,"isTeacher":false}"#)
            case "/auth/app/signout":
                return Self.reply(url, 204, "")
            case "/auth/app/token":
                return Self.reply(url, tokenStatus,
                    #"{"token":"NEW-TOKEN","expiresAt":"2030-01-01T00:00:00.1234567+00:00","name":"Ada Pupil","username":"ada@school.example","isTeacher":false}"#)
            default:
                return Self.reply(url, 404, "")
            }
        }

        private static func reply(_ url: URL, _ status: Int, _ body: String) -> (Data, URLResponse) {
            (Data(body.utf8), HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
    }
}
