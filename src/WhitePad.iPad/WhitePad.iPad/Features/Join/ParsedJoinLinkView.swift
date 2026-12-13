import AuthenticationServices
import SwiftUI

struct ParsedJoinLinkView: View {
    @EnvironmentObject private var appRouter: AppRouter
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @StateObject private var model: JoinScreenModel

    @State private var displayName = ""

    init(joinLink: JoinLink, router: AppRouter) {
        _model = StateObject(wrappedValue: JoinScreenModel(joinLink: joinLink, router: router))
    }

    private var isBusy: Bool { model.phase != .ready }

    var body: some View {
        List {
            Section("Parsed Join Link") {
                LabeledContent("Server", value: model.joinLink.serverBaseURL.absoluteString)
                LabeledContent("Room ID", value: model.joinLink.roomId)
                LabeledContent("Token", value: model.joinLink.joinToken)
            }

            if model.phase == .checking {
                Section {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text("Checking the server…")
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                if model.settings.isEnabled {
                    schoolAccountSection
                }

                if model.canTypeName && model.account == nil {
                    nameSection
                }

                if let errorMessage = model.errorMessage {
                    Section {
                        Text(errorMessage)
                            .foregroundStyle(.red)
                    }
                }
            }

            Section {
                Button("Parse Another Link") {
                    appRouter.reset()
                }
                .disabled(isBusy && model.phase != .checking)
            }
        }
        .navigationTitle("Ready to Join")
        .task {
            await model.load()
        }
    }

    @ViewBuilder
    private var schoolAccountSection: some View {
        Section("School account") {
            if let account = model.account {
                LabeledContent("Signed in as", value: account.name)

                Button {
                    Task { await model.join(displayName: "") }
                } label: {
                    Text(model.phase == .joining ? "Joining..." : "Join as \(account.name)")
                }
                .disabled(isBusy)

                Button("Sign out", role: .destructive) {
                    model.signOut()
                }
                .disabled(isBusy)
            } else {
                Button {
                    signIn()
                } label: {
                    Label(model.phase == .signingIn ? "Signing in..." : "Sign in with school account",
                          systemImage: "person.crop.circle")
                }
                .disabled(isBusy)

                if !model.canTypeName {
                    Text("Your teacher's WhitePad needs you to sign in to join.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var nameSection: some View {
        Section(model.settings.isEnabled ? "Or type your name" : "Join Room") {
            TextField("Your name", text: $displayName)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .disabled(isBusy)

            Button {
                Task { await model.join(displayName: displayName) }
            } label: {
                Text(model.phase == .joining ? "Joining..." : "Join Session")
            }
            .disabled(isBusy || displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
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
                    callbackURLScheme: SchoolSignInAttempt.callbackScheme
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
