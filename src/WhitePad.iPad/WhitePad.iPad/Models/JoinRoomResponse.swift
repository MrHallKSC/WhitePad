import Foundation

struct JoinRoomResponse: Codable, Equatable {
    let success: Bool
    let studentId: String?
    let studentSessionToken: String?
    let displayName: String?
    let roomSettings: RoomSettings?
    let isLocked: Bool?
    let currentQuestion: String?
    /// The room's current join token (server 0.9.0+); changes when the teacher makes a new join code.
    let joinToken: String?
    let error: String?
}
