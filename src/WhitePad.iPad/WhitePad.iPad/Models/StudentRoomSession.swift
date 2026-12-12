import Foundation

@MainActor
final class StudentRoomSession: ObservableObject {
    /// Can change if the student has to rejoin after a long disconnect.
    @Published private(set) var studentId: String
    @Published private(set) var displayName: String
    let joinLink: JoinLink
    private let hubClient: WhiteboardHubClientProtocol
    private var studentSessionToken: String?
    private let sleep: @MainActor (TimeInterval) async throws -> Void
    private var reconnectTask: Task<Void, Never>?
    private var isClosed = false

    @Published var isLocked: Bool
    @Published var isInWaitingRoomFlow: Bool
    @Published var waitingRoomEnabled: Bool
    @Published var waitingRoomUnlocked: Bool
    @Published var currentQuestion: String?
    @Published var hasAnswered = false
    @Published var confidenceLevel: ConfidenceLevel = .none
    @Published var wasKicked = false
    @Published var statusMessage: String?
    @Published var boardClearRevision = 0
    /// Bumped when the teacher asks for a redraw (ResyncRequested); the
    /// whiteboard view answers by calling replayBoard with its current board.
    @Published var resyncRevision = 0
    /// True while the connection is down and being restored.
    @Published private(set) var isReconnecting = false
    /// Set when the room can't be rejoined (it ended, or the join link expired).
    @Published private(set) var endedReason: String?

    init(
        studentId: String,
        displayName: String,
        joinLink: JoinLink,
        isLocked: Bool,
        waitingRoomEnabled: Bool,
        waitingRoomUnlocked: Bool,
        currentQuestion: String?,
        hubClient: WhiteboardHubClientProtocol,
        studentSessionToken: String? = nil,
        sleep: @escaping @MainActor (TimeInterval) async throws -> Void = { seconds in
            try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        }
    ) {
        self.studentId = studentId
        self.displayName = displayName
        self.studentSessionToken = studentSessionToken
        self.sleep = sleep
        self.joinLink = joinLink
        self.isLocked = isLocked
        self.isInWaitingRoomFlow = false
        self.waitingRoomEnabled = false
        self.waitingRoomUnlocked = true
        self.currentQuestion = currentQuestion
        self.hubClient = hubClient

        wireHubEvents()
    }

    /// Builds the session from a successful join response.
    static func make(
        from response: JoinRoomResponse,
        joinLink: JoinLink,
        hubClient: WhiteboardHubClientProtocol
    ) throws -> StudentRoomSession {
        guard response.success else {
            throw WhitePadError.joinRejected(response.error ?? "Failed to join room.")
        }

        guard let studentId = response.studentId,
              let displayName = response.displayName else {
            throw WhitePadError.connectionFailed("The server accepted the join but did not return student details.")
        }

        return StudentRoomSession(
            studentId: studentId,
            displayName: displayName,
            joinLink: joinLink,
            isLocked: response.isLocked ?? false,
            waitingRoomEnabled: response.waitingRoomEnabled ?? false,
            waitingRoomUnlocked: response.waitingRoomUnlocked ?? false,
            currentQuestion: response.currentQuestion,
            hubClient: hubClient,
            studentSessionToken: response.studentSessionToken
        )
    }

    /// Same schedule as the web app: right away, 1s, 2s, 5s, then every 10s.
    nonisolated static func reconnectDelay(attempt: Int) -> TimeInterval {
        let delays: [TimeInterval] = [0, 1, 2, 5]
        return attempt < delays.count ? delays[attempt] : 10
    }

    /// Restores the connection after it drops: resumes the same student if the
    /// server still holds the seat (60s grace period), otherwise rejoins under
    /// the same name. Keeps trying until it works, the student is kicked, or the
    /// room turns out to be gone. Then asks the view to redraw the board.
    func handleConnectionLost() async {
        guard !wasKicked, !isClosed, endedReason == nil, !isReconnecting else { return }
        isReconnecting = true
        defer { isReconnecting = false }

        var attempt = 0
        while !wasKicked && !isClosed {
            do {
                try await sleep(Self.reconnectDelay(attempt: attempt))
            } catch {
                return
            }
            guard !wasKicked && !isClosed else { return }
            attempt += 1

            let response: JoinRoomResponse
            do {
                try await hubClient.reconnect()
                response = try await restoreSession()
            } catch {
                continue // Still offline; try again.
            }

            if wasKicked || isClosed {
                hubClient.stop()
                return
            }

            guard response.success,
                  let newStudentId = response.studentId,
                  let newDisplayName = response.displayName else {
                hubClient.stop()
                endedReason = response.error ?? "This room is no longer available."
                return
            }

            let isSameStudent = newStudentId == studentId
            studentId = newStudentId
            displayName = newDisplayName
            studentSessionToken = response.studentSessionToken
            isLocked = response.isLocked ?? false
            if response.currentQuestion != currentQuestion {
                currentQuestion = response.currentQuestion
                hasAnswered = false
            }
            hubClient.startListening()

            if !isSameStudent {
                // A new seat starts blank on the teacher's side: send our state again.
                if hasAnswered { try? await hubClient.setAnswered(true) }
                if confidenceLevel != .none { try? await hubClient.setConfidence(confidenceLevel.rawValue) }
            }

            resyncRevision += 1
            return
        }
    }

    /// The student left the room: stop reconnecting and close the connection.
    func close() {
        isClosed = true
        reconnectTask?.cancel()
        reconnectTask = nil
        hubClient.stop()
    }

    private func restoreSession() async throws -> JoinRoomResponse {
        if let studentSessionToken {
            let resumed = try await hubClient.resumeSession(
                roomId: joinLink.roomId,
                joinToken: joinLink.joinToken,
                studentSessionToken: studentSessionToken
            )
            if resumed.success { return resumed }
        }

        return try await hubClient.joinRoom(
            roomId: joinLink.roomId,
            joinToken: joinLink.joinToken,
            displayName: displayName
        )
    }

    func joinFromWaitingRoom() async {
        isInWaitingRoomFlow = false
        waitingRoomEnabled = false
        waitingRoomUnlocked = true
        isLocked = false
    }

    func setAnswered(_ value: Bool) async {
        hasAnswered = value

        do {
            try await hubClient.setAnswered(value)
        } catch {
            hasAnswered.toggle()
            statusMessage = "Could not update answered state."
        }
    }

    func setConfidence(_ level: ConfidenceLevel) async {
        let previous = confidenceLevel
        confidenceLevel = level

        do {
            try await hubClient.setConfidence(level.rawValue)
        } catch {
            confidenceLevel = previous
            statusMessage = "Could not update confidence."
        }
    }

    func sendStrokeBatch(_ batch: StrokeBatch) async {
        do {
            try await hubClient.sendStrokeBatch(batch)
        } catch {
            statusMessage = "Could not send drawing to the teacher."
        }
    }

    func sendShape(_ shape: WhiteboardShape) async {
        do {
            try await hubClient.sendShape(shape)
        } catch {
            statusMessage = "Could not send shape to the teacher."
        }
    }

    func undoStroke(_ strokeId: String) async {
        do {
            try await hubClient.undoStroke(strokeId)
        } catch {
            statusMessage = "Could not undo on the teacher view."
        }
    }

    /// Sends the replay in order, stopping at the first failure so the
    /// teacher never sees half a board drawn out of order.
    func replayBoard(_ commands: [BoardReplayCommand]) async {
        do {
            for command in commands {
                switch command {
                case .clearBoard:
                    try await hubClient.clearBoard()
                case .strokeBatch(let batch):
                    try await hubClient.sendStrokeBatch(batch)
                case .shape(let shape):
                    try await hubClient.sendShape(shape)
                }
            }
        } catch {
            statusMessage = "Could not resend your board to the teacher."
        }
    }

    func clearBoard() async {
        do {
            try await hubClient.clearBoard()
        } catch {
            statusMessage = "Could not clear the teacher view."
        }
    }

    private func wireHubEvents() {
        hubClient.onStudentLocked = { [weak self] message in
            self?.applyStudentLocked(message)
        }

        hubClient.onWaitingRoomStateChanged = { [weak self] message in
            self?.applyWaitingRoomStateChanged(message)
        }

        hubClient.onQuestionChanged = { [weak self] message in
            self?.currentQuestion = message.question
            self?.hasAnswered = false
        }

        hubClient.onBoardCleared = { [weak self] message in
            guard let self, message.studentId == self.studentId else { return }
            self.boardClearRevision += 1
        }

        hubClient.onResyncRequested = { [weak self] in
            self?.resyncRevision += 1
        }

        hubClient.onConnectionLost = { [weak self] in
            guard let self, self.reconnectTask == nil else { return }
            self.reconnectTask = Task { [weak self] in
                await self?.handleConnectionLost()
                self?.reconnectTask = nil
            }
        }

        hubClient.onKicked = { [weak self] in
            self?.wasKicked = true
            self?.hubClient.stop()
        }
    }

    private func applyStudentLocked(_ message: StudentLocked) {
        guard message.studentId == studentId else { return }

        if message.isLocked {
            isLocked = true
            return
        }

        isLocked = false
        isInWaitingRoomFlow = false
    }

    private func applyWaitingRoomStateChanged(_ message: WaitingRoomStateChanged) {
        waitingRoomEnabled = false
        waitingRoomUnlocked = true
        isInWaitingRoomFlow = false
        // Lock state comes only from the join response and StudentLocked: the
        // server sends StudentLocked itself when this legacy message unlocks anyone.
    }
}
