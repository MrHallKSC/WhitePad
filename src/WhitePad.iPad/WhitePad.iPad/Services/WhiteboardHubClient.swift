import Foundation

@MainActor
protocol WhiteboardHubClientProtocol: AnyObject {
    var onStudentLocked: ((StudentLocked) -> Void)? { get set }
    var onQuestionChanged: ((QuestionChanged) -> Void)? { get set }
    var onBoardCleared: ((BoardCleared) -> Void)? { get set }
    var onKicked: (() -> Void)? { get set }
    var onResyncRequested: (() -> Void)? { get set }
    /// The teacher put pens down (or up) for the whole room (server 0.16.0+).
    var onRoomFrozen: ((RoomFrozen) -> Void)? { get set }
    /// The teacher started or stopped showing a board to the class (server 0.17.0+).
    var onSpotlightChanged: ((SpotlightChanged) -> Void)? { get set }
    /// A classmate's board message, forwarded while their board is shown.
    var onClassmateBoard: ((ClassmateBoardMessage) -> Void)? { get set }
    /// The teacher reset this student's confidence ("Next question").
    var onConfidenceChanged: ((ConfidenceChanged) -> Void)? { get set }
    /// Called once when an open connection drops (not after stop()).
    var onConnectionLost: (() -> Void)? { get set }

    func joinRoom(roomId: String, joinToken: String, displayName: String) async throws -> JoinRoomResponse
    func resumeSession(roomId: String, joinToken: String, studentSessionToken: String) async throws -> JoinRoomResponse
    /// Drops any current socket and opens a fresh connection (negotiate + handshake).
    func reconnect() async throws
    func startListening()
    func setAnswered(_ hasAnswered: Bool) async throws
    func setConfidence(_ confidenceLevel: String) async throws
    func sendStrokeBatch(_ batch: StrokeBatch) async throws
    func sendShape(_ shape: WhiteboardShape) async throws
    func undoStroke(_ strokeId: String) async throws
    func clearBoard() async throws
    /// "draw" or "type" (server 0.16.0+).
    func setInputMode(_ inputMode: String) async throws
    /// The whole typed answer so far (server 0.16.0+).
    func sendText(_ text: String) async throws
    /// Asks for the board on screen (after joining or coming back during a spotlight).
    func requestSpotlightBoard() async throws
    /// The board's shape (width / height): server 0.19.0+ (older ones ignore it).
    func setBoardAspect(_ aspect: Double) async throws
    func stop()
}

@MainActor
final class WhiteboardHubClient: WhiteboardHubClientProtocol {
    private static let recordSeparator = "\u{1e}"
    /// Matches the SignalR JS client: ping every 15s, give up on the server
    /// after 30s of silence (it pings us every 15s).
    static let keepAliveInterval: TimeInterval = 15
    static let serverTimeout: TimeInterval = 30

    private let serverBaseURL: URL
    /// A school sign-in token (SchoolSignIn.swift), sent as a bearer token on
    /// every request so the server knows who this is. Nil when not signed in.
    private let accessToken: String?
    private let session: URLSession
    private let decoder = JSONDecoder()
    private var webSocketTask: URLSessionWebSocketTask?
    private var nextInvocationId = 1
    private var listenTask: Task<Void, Never>?
    private var keepAliveTask: Task<Void, Never>?
    private var watchdogTask: Task<Void, Never>?
    private var lastReceivedAt = Date()

    var onStudentLocked: ((StudentLocked) -> Void)?
    var onQuestionChanged: ((QuestionChanged) -> Void)?
    var onBoardCleared: ((BoardCleared) -> Void)?
    var onKicked: (() -> Void)?
    var onResyncRequested: (() -> Void)?
    var onRoomFrozen: ((RoomFrozen) -> Void)?
    var onSpotlightChanged: ((SpotlightChanged) -> Void)?
    var onClassmateBoard: ((ClassmateBoardMessage) -> Void)?
    var onConfidenceChanged: ((ConfidenceChanged) -> Void)?
    var onConnectionLost: (() -> Void)?

    init(serverBaseURL: URL, accessToken: String? = nil, session: URLSession = WhitePadNetwork.session) {
        self.serverBaseURL = serverBaseURL
        self.accessToken = accessToken
        self.session = session
    }

    func joinRoom(roomId: String, joinToken: String, displayName: String) async throws -> JoinRoomResponse {
        try await invokeForJoinResponse(target: "JoinRoomAsStudent", arguments: [roomId, joinToken, displayName])
    }

    func resumeSession(roomId: String, joinToken: String, studentSessionToken: String) async throws -> JoinRoomResponse {
        try await invokeForJoinResponse(target: "ResumeStudentSession", arguments: [roomId, joinToken, studentSessionToken])
    }

    func reconnect() async throws {
        stop()
        try await connect()
    }

    /// Only call while not listening: it reads the socket directly until the
    /// matching completion arrives.
    private func invokeForJoinResponse(target: String, arguments: [String]) async throws -> JoinRoomResponse {
        try await connect()

        let invocationId = String(nextInvocationId)
        nextInvocationId += 1

        let message = SignalRInvocationMessage(
            invocationId: invocationId,
            target: target,
            arguments: arguments
        )
        try await send(message)

        while true {
            let completion = try await receiveCompletion()
            guard completion.invocationId == invocationId else { continue }

            if let error = completion.error {
                throw WhitePadError.connectionFailed(error)
            }

            guard let result = completion.result else {
                throw WhitePadError.connectionFailed("The server returned an empty join response.")
            }

            return try decoder.decode(JoinRoomResponse.self, from: result)
        }
    }

    /// Closes the connection on purpose; onConnectionLost is not called.
    func stop() {
        listenTask?.cancel()
        listenTask = nil
        keepAliveTask?.cancel()
        keepAliveTask = nil
        watchdogTask?.cancel()
        watchdogTask = nil
        webSocketTask?.cancel(with: .goingAway, reason: nil)
        webSocketTask = nil
    }

    /// The connection died (error, close or server silence).
    private func connectionLost() {
        guard webSocketTask != nil else { return }
        stop()
        onConnectionLost?()
    }

    func startListening() {
        listenTask?.cancel()
        listenTask = Task { [weak self] in
            guard let self else { return }

            do {
                while !Task.isCancelled {
                    for record in try await receiveRecords() {
                        try await handleIncomingRecord(record)
                    }
                }
            } catch {
                if !Task.isCancelled {
                    connectionLost()
                }
            }
        }
    }

    func setAnswered(_ hasAnswered: Bool) async throws {
        try await sendInvocation(target: "SetAnswered", arguments: [JSONValue.bool(hasAnswered)])
    }

    func setConfidence(_ confidenceLevel: String) async throws {
        try await sendInvocation(target: "SetConfidence", arguments: [JSONValue.string(confidenceLevel)])
    }

    func sendStrokeBatch(_ batch: StrokeBatch) async throws {
        try await sendInvocation(target: "SendStrokeBatch", arguments: [batch])
    }

    func sendShape(_ shape: WhiteboardShape) async throws {
        try await sendInvocation(target: "SendShape", arguments: [shape])
    }

    func undoStroke(_ strokeId: String) async throws {
        try await sendInvocation(target: "UndoStroke", arguments: [JSONValue.string(strokeId)])
    }

    func clearBoard() async throws {
        try await sendInvocation(target: "ClearBoard")
    }

    func setInputMode(_ inputMode: String) async throws {
        try await sendInvocation(target: "SetInputMode", arguments: [JSONValue.string(inputMode)])
    }

    func sendText(_ text: String) async throws {
        try await sendInvocation(target: "SendText", arguments: [JSONValue.string(text)])
    }

    func requestSpotlightBoard() async throws {
        try await sendInvocation(target: "RequestSpotlightBoard")
    }

    func setBoardAspect(_ aspect: Double) async throws {
        try await sendInvocation(target: "SetBoardAspect", arguments: [JSONValue.number(aspect)])
    }

    private func connect() async throws {
        if webSocketTask != nil { return }

        let negotiateResponse = try await negotiate()
        let webSocketURL = try makeWebSocketURL(connectionToken: negotiateResponse.connectionToken)
        let task = session.webSocketTask(with: authorized(URLRequest(url: webSocketURL)))
        webSocketTask = task
        task.resume()

        lastReceivedAt = Date()
        startWatchdog()

        do {
            try await sendHandshake()
            try await receiveHandshake()
        } catch {
            stop() // Don't leave a half-open socket behind.
            throw error
        }
        startKeepAlive()
    }

    private func startKeepAlive() {
        keepAliveTask?.cancel()
        keepAliveTask = Task { [weak self] in
            let ping = #"{"type":6}"# + Self.recordSeparator
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(Self.keepAliveInterval * 1_000_000_000))
                guard !Task.isCancelled, let self else { return }
                // A failed ping is left to the watchdog / receive loop.
                try? await self.sendRaw(ping)
            }
        }
    }

    /// A dropped Wi-Fi link often leaves the socket hanging with no error, and
    /// a backgrounded app wakes with a dead socket: treat server silence as loss.
    private func startWatchdog() {
        watchdogTask?.cancel()
        watchdogTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled, let self else { return }
                if Date().timeIntervalSince(self.lastReceivedAt) > Self.serverTimeout {
                    self.connectionLost()
                    return
                }
            }
        }
    }

    private func negotiate() async throws -> NegotiateResponse {
        let url = try makeNegotiateURL()
        var request = authorized(URLRequest(url: url))
        request.httpMethod = "POST"
        request.setValue("XMLHttpRequest", forHTTPHeaderField: "X-Requested-With")
        request.httpBody = Data()

        let (data, response) = try await session.data(for: request)
        if (response as? HTTPURLResponse)?.statusCode == 401 {
            throw WhitePadError.signInRequired("Please sign in again to join this room.")
        }
        guard let httpResponse = response as? HTTPURLResponse,
              (200..<300).contains(httpResponse.statusCode) else {
            throw WhitePadError.connectionFailed("Could not reach the WhitePad server.")
        }

        return try decoder.decode(NegotiateResponse.self, from: data)
    }

    /// Adds the sign-in token, if there is one. A header, not the URL, so it
    /// stays out of server and proxy logs.
    func authorized(_ request: URLRequest) -> URLRequest {
        guard let accessToken else { return request }
        var request = request
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func sendHandshake() async throws {
        let handshake = #"{"protocol":"json","version":1}"# + Self.recordSeparator
        try await sendRaw(handshake)
    }

    private func receiveHandshake() async throws {
        while true {
            let records = try await receiveRecords()
            if records.contains(where: { $0 == "{}" }) {
                return
            }
        }
    }

    private func receiveCompletion() async throws -> SignalRCompletionMessage {
        while true {
            for record in try await receiveRecords() {
                guard let data = record.data(using: .utf8),
                      let envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      envelope["type"] as? Int == 3 else {
                    continue
                }

                return try decoder.decode(SignalRCompletionMessage.self, from: data)
            }
        }
    }

    private func send(_ message: SignalRInvocationMessage<String>) async throws {
        let data = try JSONEncoder().encode(message)
        guard let json = String(data: data, encoding: .utf8) else {
            throw WhitePadError.connectionFailed("Could not encode SignalR message.")
        }

        try await sendRaw(json + Self.recordSeparator)
    }

    private func sendInvocation<Argument: Encodable & Sendable>(target: String, arguments: [Argument]) async throws {
        try await sendRaw(makeInvocationRecord(target: target, arguments: arguments))
    }

    private func sendInvocation(target: String) async throws {
        try await sendRaw(makeInvocationRecord(target: target, arguments: [JSONValue]()))
    }

    func makeInvocationRecord<Argument: Encodable & Sendable>(target: String, arguments: [Argument]) throws -> String {
        let message = SignalRInvocationMessage<JSONValue>(
            target: target,
            arguments: arguments.map(JSONValue.encodable)
        )
        let data = try JSONEncoder().encode(message)
        guard let json = String(data: data, encoding: .utf8) else {
            throw WhitePadError.connectionFailed("Could not encode SignalR message.")
        }

        return json + Self.recordSeparator
    }

    func makeInvocationRecord(target: String) throws -> String {
        let message = SignalRInvocationMessage<JSONValue>(
            target: target,
            arguments: []
        )
        let data = try JSONEncoder().encode(message)
        guard let json = String(data: data, encoding: .utf8) else {
            throw WhitePadError.connectionFailed("Could not encode SignalR message.")
        }

        return json + Self.recordSeparator
    }

    private func sendRaw(_ message: String) async throws {
        guard let webSocketTask else {
            throw WhitePadError.connectionFailed("The SignalR connection is not open.")
        }

        try await webSocketTask.send(.string(message))
    }

    private func receiveRecords() async throws -> [String] {
        guard let webSocketTask else {
            throw WhitePadError.connectionFailed("The SignalR connection is not open.")
        }

        let message = try await webSocketTask.receive()
        lastReceivedAt = Date()
        let text: String

        switch message {
        case .string(let value):
            text = value
        case .data(let data):
            text = String(decoding: data, as: UTF8.self)
        @unknown default:
            throw WhitePadError.connectionFailed("The server sent an unsupported SignalR message.")
        }

        return text
            .split(separator: Character(Self.recordSeparator), omittingEmptySubsequences: true)
            .map(String.init)
    }

    private func makeNegotiateURL() throws -> URL {
        guard var components = URLComponents(url: serverBaseURL, resolvingAgainstBaseURL: false) else {
            throw WhitePadError.connectionFailed("The server address is not valid.")
        }

        components.path = "/hub/whiteboard/negotiate"
        components.queryItems = [
            URLQueryItem(name: "negotiateVersion", value: "1")
        ]

        guard let url = components.url else {
            throw WhitePadError.connectionFailed("Could not build the SignalR negotiate URL.")
        }

        return url
    }

    private func makeWebSocketURL(connectionToken: String) throws -> URL {
        guard var components = URLComponents(url: serverBaseURL, resolvingAgainstBaseURL: false) else {
            throw WhitePadError.connectionFailed("The server address is not valid.")
        }

        switch components.scheme?.lowercased() {
        case "http":
            components.scheme = "ws"
        case "https":
            components.scheme = "wss"
        default:
            throw WhitePadError.connectionFailed("WhitePad server links must use http or https.")
        }

        components.path = "/hub/whiteboard"
        components.queryItems = [
            URLQueryItem(name: "id", value: connectionToken)
        ]

        guard let url = components.url else {
            throw WhitePadError.connectionFailed("Could not build the SignalR WebSocket URL.")
        }

        return url
    }

    func handleIncomingRecord(_ record: String) async throws {
        guard let data = record.data(using: .utf8),
              let envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              envelope["type"] as? Int == 1 else {
            return
        }

        let message = try decoder.decode(SignalRClientInvocationMessage.self, from: data)

        switch message.target.lowercased() {
        case "studentlocked":
            if let payload = message.arguments.first {
                onStudentLocked?(try decoder.decode(StudentLocked.self, from: payload))
            }
        case "questionchanged":
            if let payload = message.arguments.first {
                onQuestionChanged?(try decoder.decode(QuestionChanged.self, from: payload))
            }
        case "boardcleared":
            if let payload = message.arguments.first {
                onBoardCleared?(try decoder.decode(BoardCleared.self, from: payload))
            }
        case "confidencechanged":
            if let payload = message.arguments.first, let changed = try? decoder.decode(ConfidenceChanged.self, from: payload) {
                onConfidenceChanged?(changed)
            }
        case "kicked":
            onKicked?()
        case "resyncrequested":
            onResyncRequested?()
        case "roomfrozen":
            if let payload = message.arguments.first {
                onRoomFrozen?(try decoder.decode(RoomFrozen.self, from: payload))
            }
        case "spotlightchanged":
            if let payload = message.arguments.first {
                onSpotlightChanged?(try decoder.decode(SpotlightChanged.self, from: payload))
            }
        // A spotlighted classmate's board. Decoded leniently: a message this
        // app doesn't understand is skipped, never a reason to drop the connection.
        case "receivestrokebatch":
            if let payload = message.arguments.first, let batch = try? decoder.decode(StrokeBatch.self, from: payload) {
                onClassmateBoard?(ClassmateBoardMessage(studentId: batch.studentId, change: .stroke(batch)))
            }
        case "receiveshape":
            if let payload = message.arguments.first, let shape = try? decoder.decode(WhiteboardShape.self, from: payload) {
                onClassmateBoard?(ClassmateBoardMessage(studentId: shape.studentId, change: .shape(shape)))
            }
        case "strokeundone":
            if let payload = message.arguments.first, let undone = try? decoder.decode(StrokeUndone.self, from: payload) {
                onClassmateBoard?(ClassmateBoardMessage(studentId: undone.studentId, change: .undo(strokeId: undone.strokeId)))
            }
        case "receivetext":
            if let payload = message.arguments.first, let update = try? decoder.decode(TextUpdate.self, from: payload) {
                onClassmateBoard?(ClassmateBoardMessage(studentId: update.studentId, change: .text(update.text ?? "")))
            }
        case "boardaspectchanged":
            if let payload = message.arguments.first,
               let changed = try? decoder.decode(BoardAspectChanged.self, from: payload) {
                onClassmateBoard?(ClassmateBoardMessage(studentId: changed.studentId, change: .aspect(changed.aspect)))
            }
        case "studentinputmodechanged":
            if let payload = message.arguments.first,
               let changed = try? decoder.decode(StudentInputModeChanged.self, from: payload) {
                let mode: InputMode = changed.inputMode == "type" ? .type : .draw
                onClassmateBoard?(ClassmateBoardMessage(studentId: changed.studentId, change: .inputMode(mode)))
            }
        default:
            return
        }
    }
}

private struct NegotiateResponse: Decodable {
    let connectionToken: String
}

private struct SignalRInvocationMessage<Argument: Encodable & Sendable>: Encodable {
    let type = 1
    var invocationId: String? = nil
    let target: String
    let arguments: [Argument]
}

private struct SignalRClientInvocationMessage: Decodable {
    let type: Int
    let target: String
    let arguments: [Data]

    private enum CodingKeys: String, CodingKey {
        case type
        case target
        case arguments
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        type = try container.decode(Int.self, forKey: .type)
        target = try container.decode(String.self, forKey: .target)

        var argumentsContainer = try container.nestedUnkeyedContainer(forKey: .arguments)
        var decodedArguments: [Data] = []
        while !argumentsContainer.isAtEnd {
            let argumentDecoder = try argumentsContainer.superDecoder()
            decodedArguments.append(try argumentDecoder.encodedData())
        }
        arguments = decodedArguments
    }
}

private struct SignalRCompletionMessage: Decodable {
    let type: Int
    let invocationId: String?
    let result: Data?
    let error: String?

    private enum CodingKeys: String, CodingKey {
        case type
        case invocationId
        case result
        case error
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        type = try container.decode(Int.self, forKey: .type)
        invocationId = try container.decodeIfPresent(String.self, forKey: .invocationId)
        error = try container.decodeIfPresent(String.self, forKey: .error)

        if container.contains(.result) {
            result = try container.superDecoder(forKey: .result).encodedData()
        } else {
            result = nil
        }
    }
}

private extension Decoder {
    func encodedData() throws -> Data {
        let value = try JSONValue(from: self)
        return try JSONEncoder().encode(value)
    }
}

private enum JSONValue: Codable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    static func encodable(_ value: some Encodable & Sendable) -> JSONValue {
        if let value = value as? JSONValue {
            return value
        }

        guard let data = try? JSONEncoder().encode(value),
              let decodedValue = try? JSONDecoder().decode(JSONValue.self, from: data) else {
            return .null
        }

        return decodedValue
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()

        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()

        switch self {
        case .string(let value):
            try container.encode(value)
        case .number(let value):
            try container.encode(value)
        case .bool(let value):
            try container.encode(value)
        case .object(let value):
            try container.encode(value)
        case .array(let value):
            try container.encode(value)
        case .null:
            try container.encodeNil()
        }
    }
}
