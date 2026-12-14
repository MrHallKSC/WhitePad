import Foundation

@MainActor
final class StudentRoomSession: ObservableObject {
    /// Can change if the student has to rejoin after a long disconnect.
    @Published private(set) var studentId: String
    @Published private(set) var displayName: String
    /// Follows the server's join token, so a rejoin after a long drop still works
    /// when the teacher has made a new join code.
    private(set) var joinLink: JoinLink
    private let hubClient: WhiteboardHubClientProtocol
    private var studentSessionToken: String?
    private let sleep: @MainActor (TimeInterval) async throws -> Void
    /// Timers for the typed answer and the Pens down countdown (separate from
    /// `sleep`, the reconnect back-off, so tests can drive each on its own).
    private let wait: @MainActor (TimeInterval) async throws -> Void
    private var reconnectTask: Task<Void, Never>?
    private var textSendTask: Task<Void, Never>?
    private var countdownTask: Task<Void, Never>?
    private var pictureTask: Task<Void, Never>?
    /// Fetches the teacher's picture (a plain GET; tests pass their own).
    typealias PictureLoader = @MainActor (URL) async throws -> Data
    private let loadPicture: PictureLoader
    /// The typed answer as the teacher has it (nil: not known, send it again).
    private var lastSentText: String?

    /// Typed answers are sent a moment after typing pauses, whole each time.
    nonisolated static let textSendDelay: TimeInterval = 0.3
    nonisolated static let maxTextLength = 2000
    /// Caps picture downloads (server hard cap is 3 MiB; 5 MiB leaves room for encoding overhead).
    nonisolated static let maxPictureBytes = 5 * 1024 * 1024
    nonisolated static let pictureTimeout: TimeInterval = 15
    private var isClosed = false
    private(set) var needsSignIn = false

    /// Validates that a picture ID is a single safe ASCII path segment (no `/`, `..`, `?`, `#`).
    nonisolated static func isValidPictureId(_ id: String) -> Bool {
        !id.isEmpty && id.count <= 128 && id.utf8.allSatisfy { byte in
            (byte >= 0x30 && byte <= 0x39)
                || (byte >= 0x41 && byte <= 0x5A)
                || (byte >= 0x61 && byte <= 0x7A)
                || byte == 0x2D
                || byte == 0x5F
        }
    }

    /// Ensures a fetched picture is HTTP 200, JPEG/PNG, non-empty, and within `maxPictureBytes`.
    nonisolated static func validatedPictureData(_ data: Data, response: URLResponse) throws -> Data {
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        guard !data.isEmpty, data.count <= maxPictureBytes else {
            throw URLError(.cannotDecodeContentData)
        }
        let mime = http.mimeType?.lowercased()
            ?? http.value(forHTTPHeaderField: "Content-Type")?
                .split(separator: ";", maxSplits: 1)
                .first?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
        guard mime == "image/jpeg" || mime == "image/png" else {
            throw URLError(.cannotDecodeContentData)
        }
        return data
    }

    @Published var isLocked: Bool
    /// "Pens down" for the whole room is in force (after any countdown).
    @Published private(set) var isPensDown = false
    /// While a Pens down countdown runs: when it ends, on this iPad's clock.
    @Published private(set) var pensDownCountdownEndsAt: Date?
    /// Drawing on the board or typing the answer.
    @Published private(set) var inputMode: InputMode = .draw
    /// The typed answer (kept when switching back to drawing).
    @Published private(set) var text = ""
    /// The board the teacher is showing to the class (maybe this student's own).
    @Published private(set) var spotlight: Spotlight?
    /// Observed only by `SpotlightView`, so classmate stroke batches don't
    /// re-evaluate `NativeWhiteboardView` underneath.
    let spotlightBoardStore = SpotlightBoardStore()
    /// That board, built from the messages forwarded while it is shown.
    var spotlightBoard: SpotlightBoard { spotlightBoardStore.board }
    /// This board's shape (BoardShape): the screen's while the board is empty,
    /// kept once there is ink. Sent to the server for the teacher's tile.
    @Published private(set) var boardAspect: Double?
    @Published var currentQuestion: String?
    /// The teacher's picture behind the board (with the question), by id...
    @Published private(set) var pictureId: String?
    /// ...and once it has loaded. Drawn under the ink; the eraser leaves it alone.
    @Published private(set) var picture: BoardPicture?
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
        currentQuestion: String?,
        hubClient: WhiteboardHubClientProtocol,
        studentSessionToken: String? = nil,
        isFrozen: Bool = false,
        freezeCountdownSeconds: Int = 0,
        spotlight: SpotlightChanged? = nil,
        pictureId: String? = nil,
        loadPicture: PictureLoader? = nil,
        sleep: @escaping @MainActor (TimeInterval) async throws -> Void = { seconds in
            try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        },
        wait: @escaping @MainActor (TimeInterval) async throws -> Void = { seconds in
            try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        }
    ) {
        self.studentId = studentId
        self.displayName = displayName
        self.studentSessionToken = studentSessionToken
        self.sleep = sleep
        self.wait = wait
        self.joinLink = joinLink
        self.isLocked = isLocked
        self.currentQuestion = currentQuestion
        self.hubClient = hubClient
        self.loadPicture = loadPicture ?? { url in
            var request = URLRequest(url: url, timeoutInterval: Self.pictureTimeout)
            request.setValue("image/jpeg, image/png", forHTTPHeaderField: "Accept")
            let (data, response) = try await WhitePadNetwork.session.data(for: request)
            return try Self.validatedPictureData(data, response: response)
        }

        wireHubEvents()
        applyPicture(pictureId)
        applyPensDown(isFrozen: isFrozen, countdownSeconds: freezeCountdownSeconds)
        applySpotlight(spotlight, fetchBoard: true)
    }

    /// Watching a classmate's board that the teacher is showing to the class.
    var isWatchingSpotlight: Bool {
        guard let spotlight else { return false }
        return spotlight.studentId != studentId
    }

    /// This student's board is the one on everyone's screen.
    var isOwnBoardSpotlighted: Bool { spotlight?.studentId == studentId }

    /// Locked (this student or everyone), pens down, or watching a classmate's
    /// board on screen: no drawing or typing.
    var isInputBlocked: Bool { isLocked || isPensDown || isWatchingSpotlight }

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
            currentQuestion: response.currentQuestion,
            hubClient: hubClient,
            studentSessionToken: response.studentSessionToken,
            isFrozen: response.roomSettings?.isFrozen ?? false,
            freezeCountdownSeconds: response.freezeCountdownSeconds ?? 0,
            spotlight: response.spotlight,
            pictureId: response.currentPictureId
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
            } catch WhitePadError.signInRequired(let message) {
                hubClient.stop()
                needsSignIn = true
                endedReason = message
                return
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

            if let token = response.joinToken, token != joinLink.joinToken {
                joinLink = joinLink.withJoinToken(token)
            }
            let isSameStudent = newStudentId == studentId
            studentId = newStudentId
            displayName = newDisplayName
            studentSessionToken = response.studentSessionToken
            isLocked = response.isLocked ?? false
            applyPensDown(
                isFrozen: response.roomSettings?.isFrozen ?? false,
                countdownSeconds: response.freezeCountdownSeconds ?? 0
            )
            if response.currentQuestion != currentQuestion || response.currentPictureId != pictureId {
                currentQuestion = response.currentQuestion
                hasAnswered = false
            }
            // Loads it again if it failed before (e.g. the connection dropped mid-way).
            applyPicture(response.currentPictureId, reload: picture == nil)
            hubClient.startListening()
            // Board messages sent while offline were lost: fetch the board on screen again.
            applySpotlight(response.spotlight, fetchBoard: true)

            if !isSameStudent {
                // A new seat starts blank on the teacher's side: send our state again.
                if hasAnswered { try? await hubClient.setAnswered(true) }
                if confidenceLevel != .none { try? await hubClient.setConfidence(confidenceLevel.rawValue) }
            }

            // The server keeps it, but a new seat (or a rotation while offline) needs it again.
            if let boardAspect { try? await hubClient.setBoardAspect(boardAspect) }

            resyncRevision += 1
            return
        }
    }

    /// The student left the room: stop reconnecting and close the connection.
    func close() {
        isClosed = true
        reconnectTask?.cancel()
        reconnectTask = nil
        textSendTask?.cancel()
        countdownTask?.cancel()
        pictureTask?.cancel()
        hubClient.stop()
    }

    private func restoreSession() async throws -> JoinRoomResponse {
        if let studentSessionToken {
            let resumed = try await hubClient.resumeSession(
                roomId: joinLink.roomId,
                joinToken: joinLink.joinToken,
                studentSessionToken: studentSessionToken
            )
            if resumed.success || resumed.replaced == true { return resumed }
        }

        return try await hubClient.joinRoom(
            roomId: joinLink.roomId,
            joinToken: joinLink.joinToken,
            displayName: displayName
        )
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
    /// teacher never sees half a board drawn out of order. Then drawing or
    /// typing, and the typed answer (the replay's clear blanked the teacher's copy).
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
            try await hubClient.setInputMode(inputMode.rawValue)
            lastSentText = text
            if !text.isEmpty {
                try await hubClient.sendText(text)
            }
        } catch {
            lastSentText = nil
            statusMessage = "Could not resend your board to the teacher."
        }
    }

    /// Clears the drawing on the teacher's side. Their clear also blanks the
    /// typed answer, which the student keeps, so it is sent again.
    func clearBoard() async {
        do {
            try await hubClient.clearBoard()
            if !text.isEmpty {
                lastSentText = text
                try await hubClient.sendText(text)
            }
        } catch {
            statusMessage = "Could not clear the teacher view."
        }
    }

    // MARK: - Board shape

    /// The screen's size changed (shown, rotated): an empty board takes the
    /// new shape; one with ink keeps its own and is fitted onto the screen.
    func updateBoardShape(screen: CGSize, boardHasInk: Bool) {
        guard screen.width > 0, screen.height > 0 else { return }
        let next = BoardShape.next(current: boardAspect, screenAspect: screen.width / screen.height, boardHasInk: boardHasInk)
        guard let next, next != boardAspect else { return }
        boardAspect = next
        Task { [weak self] in
            try? await self?.hubClient.setBoardAspect(next)
        }
    }

    // MARK: - Typing

    func setInputMode(_ mode: InputMode) async {
        guard !isInputBlocked, mode != inputMode else { return }
        inputMode = mode
        do {
            try await hubClient.setInputMode(mode.rawValue)
        } catch {
            statusMessage = "Could not switch between drawing and typing."
        }
    }

    /// The student edited the typed answer: keep it, and send it once typing pauses.
    func updateText(_ newText: String) {
        guard !isInputBlocked else { return }
        let limited = String(newText.prefix(Self.maxTextLength))
        guard limited != text else { return }
        text = limited
        textSendTask?.cancel()
        textSendTask = Task { [weak self] in
            guard let self else { return }
            do {
                try await self.wait(Self.textSendDelay)
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            self.textSendTask = nil
            await self.sendPendingText()
        }
    }

    /// Clear while typing: empties the typed answer only.
    func clearText() async {
        guard !isInputBlocked else { return }
        textSendTask?.cancel()
        textSendTask = nil
        text = ""
        lastSentText = ""
        do {
            try await hubClient.sendText("")
        } catch {
            lastSentText = nil
            statusMessage = "Could not clear the teacher view."
        }
    }

    private func sendPendingText() async {
        // Offline: the replay after reconnecting sends it.
        guard text != lastSentText, !isReconnecting else { return }
        let sending = text
        lastSentText = sending
        do {
            try await hubClient.sendText(sending)
        } catch {
            lastSentText = nil // Try again on the next change.
        }
    }

    // MARK: - Spotlight

    /// Follows the board the teacher is showing. A new board starts blank and
    /// fills in as its student replays it; fetchBoard asks for that replay
    /// (needed after joining or reconnecting, not when the teacher starts it,
    /// as the server asks for it then).
    private func applySpotlight(_ message: SpotlightChanged?, fetchBoard: Bool) {
        let next = Spotlight(message)
        if next?.studentId != spotlight?.studentId {
            spotlightBoardStore.board = SpotlightBoard()
        }
        if next != nil, let aspect = message?.boardAspect {
            spotlightBoardStore.board.apply(.aspect(aspect))
        }
        spotlight = next

        if fetchBoard, let next, next.studentId != studentId {
            Task { [weak self] in
                try? await self?.hubClient.requestSpotlightBoard()
            }
        }
    }

    private func applyClassmateBoard(_ message: ClassmateBoardMessage) {
        guard let spotlight, message.studentId == spotlight.studentId, spotlight.studentId != studentId else { return }
        spotlightBoardStore.board.apply(message.change)
    }

    // MARK: - Pens down

    /// Follows the teacher's picture: loads a new one, drops a removed one.
    /// A picture that fails to load is tried again on the next reconnect.
    func applyPicture(_ id: String?, reload: Bool = false) {
        let validId = id.flatMap { Self.isValidPictureId($0) ? $0 : nil }
        guard validId != pictureId || reload else { return }
        pictureTask?.cancel()
        pictureTask = nil
        if validId != pictureId { picture = nil }
        pictureId = validId
        guard let validId, picture == nil else { return }

        let url = joinLink.serverBaseURL
            .appendingPathComponent("api")
            .appendingPathComponent("pictures")
            .appendingPathComponent(validId)
        pictureTask = Task { [weak self] in
            guard let self else { return }
            let data = try? await self.loadPicture(url)
            guard !Task.isCancelled, self.pictureId == validId else { return }
            if let data { self.picture = BoardPicture(id: validId, data: data) }
            self.pictureTask = nil
        }
    }

    /// Follows the teacher's Pens down. With a countdown the student can carry
    /// on until it ends; it is counted on this iPad from the seconds the server
    /// sent, so a clock that disagrees with the server's doesn't matter.
    private func applyPensDown(isFrozen: Bool, countdownSeconds: Int) {
        countdownTask?.cancel()
        countdownTask = nil

        guard isFrozen, countdownSeconds > 0 else {
            pensDownCountdownEndsAt = nil
            isPensDown = isFrozen
            return
        }

        isPensDown = false
        let seconds = TimeInterval(countdownSeconds)
        pensDownCountdownEndsAt = Date().addingTimeInterval(seconds)
        countdownTask = Task { [weak self] in
            guard let self else { return }
            do {
                try await self.wait(seconds)
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            self.countdownTask = nil
            self.pensDownCountdownEndsAt = nil
            self.isPensDown = true
        }
    }

    private func wireHubEvents() {
        hubClient.onStudentLocked = { [weak self] message in
            self?.applyStudentLocked(message)
        }

        hubClient.onQuestionChanged = { [weak self] message in
            guard let self else { return }
            // The same question and picture again keeps "Answered"; a new one,
            // or starting fresh, resets it.
            if message.startFresh == true || message.question != self.currentQuestion || message.pictureId != self.pictureId {
                self.hasAnswered = false
            }
            self.currentQuestion = message.question
            self.applyPicture(message.pictureId)
        }

        hubClient.onConfidenceChanged = { [weak self] message in
            guard let self, message.studentId == self.studentId else { return }
            self.confidenceLevel = ConfidenceLevel(rawValue: message.confidenceLevel) ?? .none
        }

        hubClient.onBoardCleared = { [weak self] message in
            guard let self else { return }
            if message.studentId == self.spotlight?.studentId, message.studentId != self.studentId {
                self.spotlightBoardStore.board.apply(.clear)
                return
            }
            guard message.studentId == self.studentId else { return }
            // The teacher cleared this board: the drawing and the typed answer.
            self.textSendTask?.cancel()
            self.textSendTask = nil
            self.text = ""
            self.lastSentText = ""
            self.boardClearRevision += 1
        }

        hubClient.onSpotlightChanged = { [weak self] message in
            self?.applySpotlight(message, fetchBoard: false)
        }

        hubClient.onClassmateBoard = { [weak self] message in
            self?.applyClassmateBoard(message)
        }

        hubClient.onRoomFrozen = { [weak self] message in
            self?.applyPensDown(isFrozen: message.isFrozen, countdownSeconds: message.countdownSeconds ?? 0)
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

        isLocked = message.isLocked
    }
}
