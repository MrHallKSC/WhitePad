import Foundation

struct JoinLink: Equatable, Identifiable {
    var id: String { "\(serverBaseURL.absoluteString)|\(roomId)|\(joinToken)" }
    let serverBaseURL: URL
    let roomId: String
    let joinToken: String
    let sourceURL: URL?

    /// The same room with a different join token (the teacher made a new join code).
    func withJoinToken(_ token: String) -> JoinLink {
        JoinLink(serverBaseURL: serverBaseURL, roomId: roomId, joinToken: token, sourceURL: sourceURL)
    }
}
