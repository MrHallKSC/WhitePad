import Foundation

struct JoinRoomResponse: Codable, Equatable {
    let success: Bool
    let studentId: String?
    let studentSessionToken: String?
    let displayName: String?
    let roomSettings: RoomSettings?
    let isLocked: Bool?
    let currentQuestion: String?
    /// Server 0.18.0+: the teacher's picture behind every board, if any.
    var currentPictureId: String? = nil
    /// Server 0.16.0+: seconds left before Pens down takes effect
    /// (roomSettings.isFrozen is already true while it runs).
    var freezeCountdownSeconds: Int? = nil
    /// Server 0.17.0+: the board the teacher is showing to the class, if any.
    var spotlight: SpotlightChanged? = nil
    /// The room's current join token (server 0.9.0+); changes when the teacher makes a new join code.
    let joinToken: String?
    let error: String?
    /// Server 0.14.0+ with school sign-in on: this student has to sign in to join.
    var signInRequired: Bool? = nil
    /// Server 0.23.0+: another device signed into the same account took this seat.
    var replaced: Bool? = nil
}
