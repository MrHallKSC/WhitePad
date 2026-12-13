import SwiftUI
import UIKit

/// The first screen: paste the class join link (or open it from a whitepad://
/// link, which skips this screen).
struct JoinLinkEntryView: View {
    @EnvironmentObject private var appRouter: AppRouter
    @State private var joinURLText = ""
    @FocusState private var isLinkFocused: Bool

    var errorMessage: String?

    private var hasLink: Bool {
        !joinURLText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        JoinScreenLayout {
            VStack(alignment: .leading, spacing: 8) {
                Text("Join your class")
                    .font(.title.bold())
                Text("Paste the join link your teacher shared.")
                    .font(.title3)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    TextField("Join link", text: $joinURLText)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .submitLabel(.go)
                        .focused($isLinkFocused)
                        .onSubmit(continueToRoom)
                        .joinFieldStyle()

                    Button(action: paste) {
                        Label("Paste", systemImage: "doc.on.clipboard")
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                }

                if let errorMessage, !hasLink {
                    JoinErrorText(message: errorMessage)
                }
            }

            Button(action: continueToRoom) {
                Text("Continue")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(!hasLink)

            ForEach(DeepLinkRouter.configuredServers.compactMap(DeepLinkRouter.origin), id: \.self) { server in
                if let account = appRouter.accounts.account(for: server) {
                    Button("Sign out of \(server.host ?? "WhitePad") as \(account.name)", role: .destructive) {
                        Task { await appRouter.signOut(server: server) }
                    }
                }
            }
            if let warning = appRouter.signOutWarning {
                JoinErrorText(message: warning)
            }

            Label {
                Text("Scanned the QR code with the Camera? It opens in Safari: copy the address from Safari's address bar and paste it here.")
            } icon: {
                Image(systemName: "qrcode")
            }
            .font(.callout)
            .foregroundStyle(.secondary)
        }
    }

    private func paste() {
        if let text = UIPasteboard.general.url?.absoluteString ?? UIPasteboard.general.string {
            joinURLText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private func continueToRoom() {
        guard hasLink else { return }
        isLinkFocused = false
        appRouter.resolve(rawURL: joinURLText.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

/// The join screens' frame: the WhitePad name over a card on a soft
/// background, centred, scrolling when the keyboard is up.
struct JoinScreenLayout<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                VStack(spacing: 28) {
                    WhitePadMark()

                    VStack(alignment: .leading, spacing: 24) {
                        content
                    }
                    .padding(36)
                    .frame(maxWidth: 560, alignment: .leading)
                    .background(
                        RoundedRectangle(cornerRadius: 28, style: .continuous)
                            .fill(Color(.secondarySystemGroupedBackground))
                            .shadow(color: .black.opacity(0.08), radius: 24, y: 10)
                    )

                    Text("WhitePad \(AppVersion.current)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
                .padding(32)
                .frame(maxWidth: .infinity, minHeight: proxy.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(
            LinearGradient(
                colors: [Color.indigo.opacity(0.16), Color(.systemGroupedBackground)],
                startPoint: .top,
                endPoint: .bottom
            )
            .ignoresSafeArea()
        )
        .toolbar(.hidden, for: .navigationBar)
    }
}

/// The app's name with a pencil badge.
struct WhitePadMark: View {
    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: "pencil.and.scribble")
                .font(.system(size: 28, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 56, height: 56)
                .background(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .fill(LinearGradient(
                            colors: [Color(red: 0.39, green: 0.4, blue: 0.95), Color(red: 0.22, green: 0.19, blue: 0.64)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        ))
                )
                .accessibilityHidden(true)
            Text("WhitePad")
                .font(.system(size: 40, weight: .bold, design: .rounded))
        }
        .accessibilityElement(children: .combine)
    }
}

struct JoinErrorText: View {
    let message: String

    var body: some View {
        Label(message, systemImage: "exclamationmark.circle.fill")
            .font(.subheadline)
            .foregroundStyle(.red)
    }
}

extension View {
    /// A large rounded text field on the join card.
    func joinFieldStyle() -> some View {
        font(.title3)
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Color(.tertiarySystemFill))
            )
    }
}
