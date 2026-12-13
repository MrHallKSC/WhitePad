import AuthenticationServices
import SwiftUI

/// The second screen, once the link is read: sign in and/or type a name, then join.
struct ParsedJoinLinkView: View {
    @EnvironmentObject private var appRouter: AppRouter
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @StateObject private var model: JoinScreenModel

    @State private var displayName = ""
    @FocusState private var isNameFocused: Bool

    init(joinLink: JoinLink, router: AppRouter) {
        _model = StateObject(wrappedValue: JoinScreenModel(joinLink: joinLink, router: router))
    }

    private var isBusy: Bool { model.phase != .ready }
    private var showsNameForm: Bool { model.canTypeName && model.account == nil }
    private var hasName: Bool { !displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Just the server's name: the room id and token mean nothing to students.
    private var serverName: String {
        model.joinLink.serverBaseURL.host() ?? model.joinLink.serverBaseURL.absoluteString
    }

    var body: some View {
        JoinScreenLayout {
            VStack(alignment: .leading, spacing: 8) {
                Text("Join your class")
                    .font(.title.bold())
                Label(serverName, systemImage: "link")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            if model.phase == .checking {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("Connecting…")
                        .font(.title3)
                        .foregroundStyle(.secondary)
                }
                .padding(.vertical, 8)
            } else {
                if model.settings.isEnabled {
                    schoolAccountSection
                }

                if showsNameForm {
                    if model.settings.isEnabled {
                        orDivider
                    }
                    nameSection
                }

                if let errorMessage = model.errorMessage {
                    JoinErrorText(message: errorMessage)
                }
            }

            Button {
                appRouter.reset()
            } label: {
                Label("Use a different link", systemImage: "arrow.uturn.backward")
                    .font(.callout)
            }
            .buttonStyle(.borderless)
            .disabled(isBusy && model.phase != .checking)
        }
        .task {
            await model.load()
            if showsNameForm && !model.settings.isEnabled {
                isNameFocused = true
            }
        }
    }

    @ViewBuilder
    private var schoolAccountSection: some View {
        if let account = model.account {
            VStack(alignment: .leading, spacing: 14) {
                Label {
                    Text("Signed in as **\(account.name)**")
                } icon: {
                    Image(systemName: "person.crop.circle.fill")
                }
                .font(.title3)

                Button {
                    Task { await model.join(displayName: "") }
                } label: {
                    joinLabel(model.phase == .joining ? "Joining…" : "Join as \(account.name)")
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(isBusy)

                Button("Not you? Sign out", role: .destructive) {
                    Task { await model.signOut() }
                }
                .buttonStyle(.borderless)
                .font(.callout)
                .disabled(isBusy)
            }
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Button {
                    signIn()
                } label: {
                    HStack(spacing: 10) {
                        if model.phase == .signingIn {
                            ProgressView()
                        } else {
                            Image(systemName: "person.crop.circle")
                        }
                        Text(model.phase == .signingIn ? "Signing in…" : "Sign in with your school account")
                    }
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(isBusy)

                if !model.canTypeName {
                    Text("Your teacher's WhitePad needs you to sign in to join.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var orDivider: some View {
        HStack(spacing: 12) {
            VStack { Divider() }
            Text("or type your name")
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize()
            VStack { Divider() }
        }
    }

    private var nameSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Your name")
                    .font(.headline)
                TextField("Type your name", text: $displayName)
                    .textInputAutocapitalization(.words)
                    .autocorrectionDisabled()
                    .textContentType(.name)
                    .submitLabel(.join)
                    .focused($isNameFocused)
                    .onSubmit(joinWithName)
                    .disabled(isBusy)
                    .joinFieldStyle()
                Text("Your teacher sees this name next to your board.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }

            // With sign-in on, signing in is the main button and this one is quieter.
            if model.settings.isEnabled {
                joinWithNameButton
                    .buttonStyle(.bordered)
            } else {
                joinWithNameButton
                    .buttonStyle(.borderedProminent)
            }
        }
    }

    private var joinWithNameButton: some View {
        Button(action: joinWithName) {
            joinLabel(model.phase == .joining ? "Joining…" : "Join")
        }
        .controlSize(.large)
        .disabled(isBusy || !hasName)
    }

    private func joinLabel(_ title: String) -> some View {
        HStack(spacing: 10) {
            if model.phase == .joining {
                ProgressView()
            }
            Text(title)
        }
        .font(.headline)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
    }

    private func joinWithName() {
        guard hasName, !isBusy else { return }
        isNameFocused = false
        Task { await model.join(displayName: displayName) }
    }

    /// Opens the server's sign-in page in Apple's sign-in sheet. It shares
    /// Safari's sign-ins, so a student already signed in to Microsoft there
    /// (or through the school's device management) isn't asked again.
    private func signIn() {
        guard let url = model.beginSignIn() else { return }
        Task {
            do {
                let callback = try await webAuthenticationSession.authenticate(
                    using: url,
                    callbackURLScheme: SchoolSignInAttempt.callbackScheme,
                    preferredBrowserSession: .ephemeral
                )
                await model.finishSignIn(callback: callback)
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                model.signInStopped()
            } catch {
                model.signInStopped(message: "Couldn't open the sign-in page. Check the connection and try again.")
            }
        }
    }
}
