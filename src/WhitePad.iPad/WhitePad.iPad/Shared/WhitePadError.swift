enum WhitePadError: Error, Equatable {
    case invalidJoinLink(String)
    case connectionFailed(String)
    case joinRejected(String)
    /// The server wants a school sign-in first (or the saved one has run out).
    case signInRequired(String)
    case signInFailed(String)

    var message: String {
        switch self {
        case .invalidJoinLink(let message):
            return message
        case .connectionFailed(let message):
            return message
        case .joinRejected(let message):
            return message
        case .signInRequired(let message):
            return message
        case .signInFailed(let message):
            return message
        }
    }
}
