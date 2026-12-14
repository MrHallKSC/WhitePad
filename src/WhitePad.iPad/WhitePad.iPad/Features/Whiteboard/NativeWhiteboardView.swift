import SwiftUI

struct NativeWhiteboardView: View {
    @ObservedObject var session: StudentRoomSession
    @EnvironmentObject private var appRouter: AppRouter
    let onLeave: () -> Void
    /// Set only when the app was opened as a demo board for screenshots.
    var demoScene: DemoScene?

    @State private var currentTool: DrawingTool = .pen
    @State private var previousTool: DrawingTool = .eraser
    @State private var lastShape: DrawingTool = .line
    @State private var currentColor = "#000000"
    @State private var currentThickness = 4.0
    @State private var currentBackground: BackgroundType = .none
    @State private var currentPaperColor: PaperColor = .white

    /// What is on the board, with undo and redo (BoardHistory). The strokes
    /// and shapes themselves are in `surface`, kept while history needs them.
    @State private var history = BoardHistory()
    @StateObject private var surface = LiveBoardSurfaceState()
    @State private var resolvedPicture: (id: String, picture: ResolvedBoardPicture)?
    @State private var openPanel: ChromePanel?
    @State private var isClearConfirmationVisible = false
    /// What happened when the student saved a picture of the board (More).
    @State private var imageSaveOutcome: BoardImageSaver.Outcome?
    @FocusState private var isAnswerFocused: Bool

    // Kept on this iPad across rooms.
    @AppStorage("whitepad.leftHanded") private var leftHanded = false
    @AppStorage("whitepad.railCollapsed") private var railCollapsed = false
    /// The eraser takes off whole strokes and shapes (on), or rubs out just where it goes.
    @AppStorage("whitepad.eraseWholeStrokes") private var eraseWholeStrokes = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        ZStack {
            board
                // The paper runs under the status bar; the controls stay clear of it.
                .ignoresSafeArea()

            if isTyping {
                typedAnswer
            }

            chrome

            if let endsAt = session.pensDownCountdownEndsAt {
                countdownCard(endsAt: endsAt)
            }

            if session.isPensDown {
                pensDownOverlay
            } else if session.isLocked {
                lockedOverlay
            }

            if session.isWatchingSpotlight, let spotlight = session.spotlight {
                SpotlightView(spotlight: spotlight, boardStore: session.spotlightBoardStore, picture: session.picture)
                    .transition(.opacity)
            }
        }
        .animation(chromeAnimation, value: session.spotlight)
        .pencilShortcuts(
            onSwitchEraser: { toggleEraser() },
            onSwitchPrevious: { swapToPreviousTool() },
            onShowPalette: {
                railCollapsed = false
                openPanel = .ink
            },
            onSqueeze: {
                openPanel = nil
                withAnimation(chromeAnimation) {
                    railCollapsed.toggle()
                }
            }
        )
        .onChange(of: session.boardClearRevision) { _, _ in
            clearLocalBoard()
        }
        .onChange(of: session.resyncRevision) { _, _ in
            replayBoardToTeacher()
        }
        .onChange(of: currentBackground) { _, _ in
            sendBackgroundUpdate()
        }
        .onChange(of: currentPaperColor) { _, _ in
            sendBackgroundUpdate()
        }
        .onChange(of: currentTool) { oldTool, newTool in
            previousTool = oldTool
            if newTool.isShape {
                lastShape = newTool
            }
        }
        .onChange(of: session.isInputBlocked) { _, isBlocked in
            if isBlocked {
                openPanel = nil
                // Put the keyboard away so the whole answer shows.
                isAnswerFocused = false
            }
        }
        .onChange(of: session.inputMode) { _, mode in
            openPanel = nil
            isAnswerFocused = mode == .type && !session.isInputBlocked
        }
        .task(id: session.picture?.id) {
            guard let picture = session.picture else {
                resolvedPicture = nil
                _ = await BoardPictureImages.shared.prepare(nil)
                return
            }
            if let prepared = await BoardPictureImages.shared.prepare(picture) {
                resolvedPicture = (picture.id, prepared)
            } else {
                resolvedPicture = nil
            }
        }
        .onAppear {
            if let demoScene {
                showDemo(demoScene)
            }
        }
        .alert(isTyping ? "Clear your typing?" : "Clear your board?", isPresented: $isClearConfirmationVisible) {
            Button("Cancel", role: .cancel) { }
            Button("Clear", role: .destructive) {
                clearBoard()
            }
        } message: {
            Text(isTyping
                ? "This removes your typed answer from your iPad and the teacher view."
                : "This removes your drawing from your iPad and the teacher view.")
        }
    }

    private var chromeAnimation: Animation? {
        reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.86)
    }

    // MARK: - Controls

    private var chrome: some View {
        ZStack {
            railLayer
            cornerLayer
            classroomOverlay
        }
        .animation(chromeAnimation, value: leftHanded)
        .animation(chromeAnimation, value: railCollapsed)
    }

    private var railLayer: some View {
        HStack {
            if leftHanded { Spacer(minLength: 0) }

            Group {
                if railCollapsed {
                    CollapsedRail(currentTool: currentTool, currentColor: currentColor, leftHanded: leftHanded, isTyping: isTyping) {
                        railCollapsed = false
                    }
                    .transition(.scale(scale: 0.8, anchor: leftHanded ? .trailing : .leading).combined(with: .opacity))
                } else {
                    ToolRail(
                        currentTool: $currentTool,
                        currentColor: $currentColor,
                        currentThickness: $currentThickness,
                        currentBackground: $currentBackground,
                        currentPaperColor: $currentPaperColor,
                        openPanel: $openPanel,
                        eraseWholeStrokes: $eraseWholeStrokes,
                        lastShape: lastShape,
                        leftHanded: leftHanded,
                        canUndo: history.canUndo,
                        canRedo: history.canRedo,
                        isTyping: isTyping,
                        onInputModeChange: { mode in
                            Task { await session.setInputMode(mode) }
                        },
                        onUndo: undoLastItem,
                        onRedo: redoLastItem,
                        canClear: isTyping ? !session.text.isEmpty : !history.order.isEmpty,
                        onClear: {
                            openPanel = nil
                            isClearConfirmationVisible = true
                        },
                        onCollapse: {
                            openPanel = nil
                            railCollapsed = true
                        }
                    )
                    .transition(.scale(scale: 0.8, anchor: leftHanded ? .trailing : .leading).combined(with: .opacity))
                }
            }
            .disabled(session.isInputBlocked)
            .opacity(session.isInputBlocked ? 0.45 : 1)

            if !leftHanded { Spacer(minLength: 0) }
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var cornerLayer: some View {
        VStack {
            HStack(spacing: 10) {
                if leftHanded {
                    moreMenuButton
                    confidenceButton
                    Spacer(minLength: 0)
                } else {
                    Spacer(minLength: 0)
                    confidenceButton
                    moreMenuButton
                }
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .alert(
            imageSaveAlertTitle,
            isPresented: Binding(
                get: { imageSaveOutcome != nil },
                set: { if !$0 { imageSaveOutcome = nil } }
            )
        ) {
            Button("OK", role: .cancel) { }
        } message: {
            Text(imageSaveAlertMessage)
        }
    }

    private var confidenceButton: some View {
        Button {
            openPanel = openPanel == .confidence ? nil : .confidence
        } label: {
            Circle()
                .fill(session.confidenceLevel.displayColor)
                .frame(width: 30, height: 30)
                .overlay(Circle().stroke(.white.opacity(0.9), lineWidth: 2))
                .overlay {
                    if session.confidenceLevel == .none {
                        Image(systemName: "questionmark")
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 54, height: 54)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .floatingGlassSurface(cornerRadius: 27, interactive: true)
        .accessibilityLabel("How are you feeling?")
        .accessibilityValue(session.confidenceLevel.label)
        .disabled(session.isInputBlocked)
        .opacity(session.isInputBlocked ? 0.45 : 1)
        .popover(
            isPresented: Binding(
                get: { openPanel == .confidence },
                set: { if !$0, openPanel == .confidence { openPanel = nil } }
            ),
            arrowEdge: .top
        ) {
            ConfidencePanel(current: session.confidenceLevel) { level in
                selectConfidence(level)
            }
            .presentationCompactAdaptation(.popover)
        }
    }

    private var moreMenuButton: some View {
        Menu {
            Button {
                Task { await saveBoardImage() }
            } label: {
                Label("Save Image to Photos", systemImage: "square.and.arrow.down")
            }

            Section {
                Toggle(isOn: $leftHanded) {
                    Label("Left-Handed Layout", systemImage: "hand.raised")
                }
            }

            Section {
                Button {
                    onLeave()
                } label: {
                    Label("Leave Room", systemImage: "rectangle.portrait.and.arrow.right")
                }
                if appRouter.accounts.account(for: session.joinLink.serverBaseURL) != nil {
                    Button("Sign Out", role: .destructive) {
                        Task { await appRouter.signOut(server: session.joinLink.serverBaseURL) }
                    }
                }
            }

            Section("WhitePad \(AppVersion.current)") {}
        } label: {
            Image(systemName: "ellipsis")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(.primary)
                .frame(width: 54, height: 54)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .floatingGlassSurface(cornerRadius: 27, interactive: true)
        .accessibilityLabel("More")
    }

    private var classroomOverlay: some View {
        VStack(spacing: 10) {
            if session.isReconnecting {
                reconnectingBanner
                    .transition(.move(edge: .top).combined(with: .opacity))
            }

            if session.isOwnBoardSpotlighted {
                ownSpotlightBanner
                    .transition(.move(edge: .top).combined(with: .opacity))
            }

            if let currentQuestion = session.currentQuestion, !currentQuestion.isEmpty {
                questionBanner(currentQuestion)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }

            Spacer()
        }
        .padding(.top, 14)
        // Keep clear of the corner buttons.
        .padding(.horizontal, 150)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .animation(chromeAnimation, value: session.currentQuestion)
        .animation(chromeAnimation, value: session.isReconnecting)
        .animation(chromeAnimation, value: session.isOwnBoardSpotlighted)
    }

    /// This student's board is the one on everyone's screen.
    private var ownSpotlightBanner: some View {
        Label("Your board is on everyone's screen", systemImage: "rectangle.inset.filled.and.person.filled")
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color(red: 0.22, green: 0.19, blue: 0.64))
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Capsule().fill(Color(red: 0.93, green: 0.95, blue: 1)))
            .overlay(Capsule().stroke(Color(red: 0.39, green: 0.4, blue: 0.95), lineWidth: 2))
            .allowsHitTesting(false)
    }

    private var reconnectingBanner: some View {
        HStack(spacing: 10) {
            ProgressView()
            Text("Reconnecting… keep drawing, your work is saved on this iPad.")
                .font(.subheadline.weight(.semibold))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .floatingGlassSurface(cornerRadius: 22)
        .accessibilityElement(children: .combine)
    }

    private func questionBanner(_ question: String) -> some View {
        HStack(spacing: 14) {
            Text(question)
                .font(.headline)
                .lineLimit(3)
                .accessibilityLabel("Question: \(question)")

            Button {
                Task {
                    await session.setAnswered(!session.hasAnswered)
                }
            } label: {
                Label(
                    session.hasAnswered ? "Answered" : "Answer",
                    systemImage: session.hasAnswered ? "checkmark.circle.fill" : "circle"
                )
                .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .tint(session.hasAnswered ? .green : .accentColor)
            .disabled(session.isInputBlocked)
        }
        .padding(.leading, 18)
        .padding(.trailing, 10)
        .padding(.vertical, 10)
        .floatingGlassSurface(cornerRadius: 26)
    }

    private func selectConfidence(_ level: ConfidenceLevel) {
        openPanel = nil

        Task {
            await session.setConfidence(level)
        }
    }

    private func toggleEraser() {
        guard !session.isInputBlocked, !isTyping else { return }
        currentTool = currentTool == .eraser ? (previousTool == .eraser ? .pen : previousTool) : .eraser
    }

    private func swapToPreviousTool() {
        guard !session.isInputBlocked, !isTyping else { return }
        currentTool = previousTool
    }

    /// Sets up the board for a demo screenshot (WHITEPAD_DEMO).
    private func showDemo(_ scene: DemoScene) {
        currentBackground = scene.background
        currentPaperColor = scene.paperColor
        currentColor = "#2563EB"
        currentThickness = 6
        leftHanded = scene == .leftHanded
        railCollapsed = scene == .collapsed

        Task { @MainActor in
            // The drawing goes on once the screen has its final size: a board
            // with ink keeps its shape (BoardShape), as a student's would.
            try? await Task.sleep(for: .milliseconds(300))
            let aspect = session.boardAspect ?? 0.75
            let demoStrokes = scene == .picture
                ? DemoBoard.parabola(paperColor: scene.paperColor, boardAspect: aspect)
                : DemoBoard.strokes(paperColor: scene.paperColor)
            let demoShapes = scene == .picture
                ? []
                : DemoBoard.shapes(background: scene.background, paperColor: scene.paperColor)
            surface.replaceAll(strokes: demoStrokes, shapes: demoShapes)
            history = BoardHistory(drawn: demoStrokes.map(\.id) + demoShapes.map(\.shapeId))

            // Panels open once the screen is on display.
            try? await Task.sleep(for: .milliseconds(300))
            switch scene {
            case .ink: openPanel = .ink
            case .pen: openPanel = .pen
            case .clear: isClearConfirmationVisible = true
            case .eraser:
                currentTool = .eraser
                openPanel = .eraser
            case .page: openPanel = .page
            case .shapes: openPanel = .shapes
            case .confidence: openPanel = .confidence
            default: break
            }
        }
    }

    /// Drawn on, or anything to redo: the board keeps its shape (BoardShape).
    private var boardHasInk: Bool { history.hasInk }

    /// The board at its own shape, fitted onto the screen: it fills the screen
    /// unless the iPad was turned round mid-answer (then plain margins).
    private var board: some View {
        GeometryReader { geometry in
            let screen = geometry.size
            let rect = BoardShape.fit(
                area: screen,
                aspect: session.boardAspect ?? (screen.height > 0 ? screen.width / screen.height : 1)
            )
            ZStack(alignment: .topLeading) {
                Color(hex: "#E3E6EB")
                canvas
                    .frame(width: rect.width, height: rect.height)
                    .offset(x: rect.minX, y: rect.minY)
            }
            .onAppear {
                session.updateBoardShape(screen: screen, boardHasInk: boardHasInk)
            }
            .onChange(of: screen) { _, newScreen in
                session.updateBoardShape(screen: newScreen, boardHasInk: boardHasInk)
            }
            .onChange(of: boardHasInk) { _, hasInk in
                session.updateBoardShape(screen: screen, boardHasInk: hasInk)
            }
        }
    }

    /// The teacher's picture behind the board, once it has loaded.
    private var activePicture: ResolvedBoardPicture? {
        guard let picture = session.picture else { return nil }
        return resolvedPicture?.id == picture.id ? resolvedPicture?.picture : BoardPictureImages.shared.resolve(picture)
    }

    /// Saves a picture of the board (or the typed answer) to Photos.
    private func saveBoardImage() async {
        let size = surface.boardSize
        guard size.width > 0, size.height > 0 else {
            imageSaveOutcome = .failed
            return
        }
        let png = isTyping
            ? BoardImageSaver.renderTypedAnswer(session.text, size: size, scale: displayScale, paperColor: currentPaperColor)
            : BoardImageSaver.renderBoard(
                size: size,
                scale: displayScale,
                background: currentBackground,
                paperColor: currentPaperColor,
                picture: activePicture,
                ink: surface.committedImage(size: size, scale: displayScale, drawOrder: history.order)
            )
        guard let png else {
            imageSaveOutcome = .failed
            return
        }
        imageSaveOutcome = await BoardImageSaver.save(png: png)
    }

    private var imageSaveAlertTitle: String {
        switch imageSaveOutcome {
        case .saved: return "Saved to Photos"
        case .notAllowed: return "WhitePad can't save to Photos"
        default: return "The picture wasn't saved"
        }
    }

    private var imageSaveAlertMessage: String {
        switch imageSaveOutcome {
        case .saved: return "A picture of your board is in your photo library."
        case .notAllowed: return "Turn on Photos for WhitePad in Settings > Privacy & Security > Photos, or ask your teacher."
        default: return "Please try again."
        }
    }

    private var canvas: some View {
        WhiteboardCanvasLayer(
            surface: surface,
            background: currentBackground,
            paperColor: currentPaperColor,
            picture: activePicture,
            drawOrder: history.order,
            isInputEnabled: !session.isInputBlocked && !isTyping,
            onInput: { event, canvasSize in
                handleInput(event, canvasSize: canvasSize)
            }
        )
    }

    private func handleInput(_ event: DrawingInputEvent, canvasSize: CGSize) {
        guard !session.isInputBlocked else {
            // Locked mid-stroke: keep what was drawn so far, drop any shape preview.
            surface.predictedPoints = []
            surface.shapeDraft = nil
            surface.shapeStart = nil
            if surface.eraseSweep != nil {
                endEraseSweep()
            } else if surface.recorder != nil, let sample = event.lastSample {
                appendPoint(sample, canvasSize: canvasSize, isComplete: true)
                finishStroke()
            } else {
                surface.notifyLiveChange()
            }
            return
        }

        switch event {
        case .began(let sample):
            // Starting to draw closes any open panel.
            if openPanel != nil { openPanel = nil }
            surface.predictedPoints = []
            if currentTool.isShape {
                surface.shapeStart = sample.location
                updateShapeDraft(start: sample.location, end: sample.location, canvasSize: canvasSize)
            } else if currentTool == .eraser && eraseWholeStrokes {
                let point = DrawingStrokeRecorder.normalize(sample.location, canvasSize: canvasSize)
                surface.eraseSweep = EraseSweep(last: point)
                erase(to: point, canvasSize: canvasSize)
            } else {
                appendPoint(sample, canvasSize: canvasSize, isComplete: false)
            }
            surface.notifyLiveChange()

        case .moved(let samples, let predicted):
            if currentTool.isShape {
                if let shapeStart = surface.shapeStart, let last = samples.last {
                    updateShapeDraft(start: shapeStart, end: last.location, canvasSize: canvasSize)
                }
            } else if surface.eraseSweep != nil {
                for sample in samples {
                    erase(to: DrawingStrokeRecorder.normalize(sample.location, canvasSize: canvasSize), canvasSize: canvasSize)
                }
            } else {
                for sample in samples {
                    appendPoint(sample, canvasSize: canvasSize, isComplete: false)
                }
                surface.predictedPoints = predicted.map {
                    DrawingStrokeRecorder.normalize($0.location, canvasSize: canvasSize, pressure: $0.pressure)
                }
            }
            // Single redraw tick per touch event even when multiple coalesced samples arrive.
            surface.notifyLiveChange()

        case .ended(let sample):
            surface.predictedPoints = []
            if currentTool.isShape {
                if let shapeStart = surface.shapeStart {
                    completeShape(start: shapeStart, end: sample.location, canvasSize: canvasSize)
                }
                surface.shapeStart = nil
            } else if surface.eraseSweep != nil {
                erase(to: DrawingStrokeRecorder.normalize(sample.location, canvasSize: canvasSize), canvasSize: canvasSize)
                endEraseSweep()
            } else {
                appendPoint(sample, canvasSize: canvasSize, isComplete: true)
                finishStroke()
            }
            surface.notifyLiveChange()

        case .cancelled:
            cancelInProgress()
        }
    }

    /// Throws away the stroke or shape being drawn (e.g. a palm that touched
    /// down before the Pencil), including whatever of it reached the teacher.
    private func cancelInProgress() {
        surface.predictedPoints = []
        surface.shapeDraft = nil
        surface.shapeStart = nil

        // A palm that started erasing: put back what it took off.
        if let sweep = surface.eraseSweep {
            surface.eraseSweep = nil
            guard !sweep.items.isEmpty else { return }
            history.putBack(sweep.items)
            surface.orderChanged()
            sendHistoryChange(.restored(sweep.items.map(\.id)))
            return
        }

        guard let strokeId = surface.recorder?.activeStrokeId else {
            surface.recorder = nil
            surface.notifyLiveChange()
            return
        }

        let reachedTeacher = surface.recorder?.hasSentPoints ?? false
        surface.recorder?.reset()
        surface.recorder = nil
        surface.notifyLiveChange()

        if reachedTeacher {
            Task {
                await session.undoStroke(strokeId)
            }
        }
    }

    private var isTyping: Bool { session.inputMode == .type }

    // MARK: - Typing and Pens down

    /// The typed answer, on the student's paper colour, covering the drawing
    /// (as the teacher's tile does). Read-only text when locked or pens are
    /// down: still readable, and it scrolls, so the student can explain it.
    private var typedAnswer: some View {
        ZStack(alignment: .topLeading) {
            Color(hex: currentPaperColor.hex)
                .ignoresSafeArea()

            Group {
                if session.isInputBlocked {
                    ScrollView {
                        Text(session.text.isEmpty ? " " : session.text)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 8)
                    }
                } else {
                    TextEditor(text: Binding(
                        get: { session.text },
                        set: { session.updateText($0) }
                    ))
                    .focused($isAnswerFocused)
                    .scrollContentBackground(.hidden)
                    .overlay(alignment: .topLeading) {
                        if session.text.isEmpty {
                            Text("Type your answer…")
                                .foregroundStyle(Color.black.opacity(0.35))
                                .padding(.horizontal, 5)
                                .padding(.vertical, 8)
                                .allowsHitTesting(false)
                        }
                    }
                }
            }
            .font(.system(size: 28))
            .lineSpacing(6)
            .foregroundStyle(Color(red: 0.07, green: 0.09, blue: 0.15))
            .tint(.accentColor)
            .padding(.top, session.currentQuestion?.isEmpty == false ? 110 : 82)
            // Clear of the tool rail on one side and the corner buttons on the other.
            .padding(.leading, leftHanded ? 40 : 104)
            .padding(.trailing, leftHanded ? 104 : 40)
            // Clear of the lock and Pens down notes at the bottom.
            .padding(.bottom, 96)
            .accessibilityLabel("Your typed answer")
        }
    }

    /// The teacher pressed Pens down with the countdown on: the student can
    /// keep working until it ends (touches pass straight through).
    private func countdownCard(endsAt: Date) -> some View {
        VStack {
            Spacer()

            TimelineView(.periodic(from: .now, by: 0.25)) { context in
                let secondsLeft = max(1, Int(ceil(endsAt.timeIntervalSince(context.date))))
                // Over a minute it's a timer for the task: calmer colours until the last minute.
                let isLong = secondsLeft > 60
                let tint = isLong ? Color(red: 0.31, green: 0.27, blue: 0.9) : Color.orange
                HStack(spacing: 14) {
                    Text(PensDownTime.format(secondsLeft))
                        .font(.system(size: 26, weight: .bold).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, isLong ? 12 : 0)
                        .frame(minWidth: 48, minHeight: 48)
                        .background(Capsule().fill(tint))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(isLong ? "Time left" : "Pens down soon")
                            .font(.title3.weight(.bold))
                        Text(isLong ? "Pens down when it ends" : "Finish your answer")
                            .font(.body)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, 24)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.background))
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(tint, lineWidth: 2))
                .shadow(color: .black.opacity(0.2), radius: 16, y: 8)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Pens down in \(PensDownTime.format(secondsLeft)). Finish your answer.")
            }
            .padding(.bottom, 24)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
    }

    /// Pens down: nothing can be drawn, typed or tapped, but the answer stays
    /// clear to read, so the student can explain it when the teacher asks.
    private var pensDownOverlay: some View {
        ZStack(alignment: .bottom) {
            Color.black.opacity(0.06)
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { }

            HStack(spacing: 14) {
                Image(systemName: "hand.raised.fill")
                    .font(.system(size: 28))
                    .foregroundStyle(Color.orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Pens down")
                        .font(.title2.weight(.bold))
                    Text("Eyes on your teacher")
                        .font(.title3)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 26)
            .padding(.vertical, 14)
            .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.background))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Color.orange, lineWidth: 2))
            .shadow(color: .black.opacity(0.2), radius: 16, y: 8)
            .padding(.bottom, 24)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isStaticText)
        }
    }

    private var lockedOverlay: some View {
        VStack {
            Spacer()

            HStack(spacing: 12) {
                Image(systemName: "lock.fill")
                    .font(.headline)
                Text(isTyping ? "Typing is locked by your teacher" : "Drawing is locked by your teacher")
                    .font(.headline.weight(.semibold))
            }
            .foregroundStyle(.primary)
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
            .floatingGlassSurface(cornerRadius: 24)
            .padding(.bottom, 24)
            .accessibilityElement(children: .combine)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .allowsHitTesting(false)
    }

    private func appendPoint(_ sample: DrawingInputSample, canvasSize: CGSize, isComplete: Bool) {
        if surface.recorder == nil {
            surface.recorder = DrawingStrokeRecorder(
                studentId: session.studentId,
                color: currentColor,
                lineWidth: currentTool == .eraser ? EraserHitTest.areaEraserWidth : currentThickness,
                backgroundType: currentBackground,
                paperColor: currentPaperColor,
                isEraser: currentTool == .eraser
            )
        }

        if let batch = surface.recorder?.appendPoint(
            at: sample.location,
            canvasSize: canvasSize,
            pressure: sample.pressure,
            isComplete: isComplete
        ) {
            send(batch)
        }
    }

    private func finishStroke() {
        guard let stroke = surface.recorder?.finishStroke() else {
            surface.recorder = nil
            return
        }

        surface.commit(stroke: stroke)
        surface.forget(history.add(stroke.id))
        surface.recorder = nil
    }

    private func updateShapeDraft(start: CGPoint, end: CGPoint, canvasSize: CGSize) {
        let points = normalizedShapePoints(start: start, end: end, canvasSize: canvasSize)
        guard !points.isEmpty else { return }

        let shapeId = surface.shapeDraft?.shapeId ?? "\(session.studentId)-shape-\(UUID().uuidString)"
        surface.shapeDraft = WhiteboardShape(
            shapeId: shapeId,
            studentId: session.studentId,
            type: currentTool,
            points: points,
            color: currentColor,
            lineWidth: currentThickness,
            backgroundType: currentBackground,
            paperColor: currentPaperColor,
            isComplete: false
        )
    }

    private func completeShape(start: CGPoint, end: CGPoint, canvasSize: CGSize) {
        updateShapeDraft(start: start, end: end, canvasSize: canvasSize)
        guard let draft = surface.shapeDraft else { return }

        let shape = WhiteboardShape(
            shapeId: draft.shapeId,
            studentId: draft.studentId,
            type: draft.type,
            points: draft.points,
            color: draft.color,
            lineWidth: draft.lineWidth,
            backgroundType: draft.backgroundType,
            paperColor: draft.paperColor,
            isComplete: true
        )

        surface.commit(shape: shape)
        surface.forget(history.add(shape.shapeId))
        surface.shapeDraft = nil

        Task {
            await session.sendShape(shape)
        }
    }

    private func normalizedShapePoints(start: CGPoint, end: CGPoint, canvasSize: CGSize) -> [StrokePoint] {
        let startPoint = DrawingStrokeRecorder.normalize(start, canvasSize: canvasSize)
        let endPoint = DrawingStrokeRecorder.normalize(end, canvasSize: canvasSize)

        if currentTool == .axesL || currentTool == .axesCross {
            if startPoint == endPoint {
                let extent = StrokePoint(
                    x: min(startPoint.x + 0.25, 1),
                    y: max(startPoint.y - 0.25, 0)
                )
                return [startPoint, extent]
            }
        }

        return [startPoint, endPoint]
    }

    private func undoLastItem() {
        guard surface.eraseSweep == nil, let change = history.undo() else { return }
        surface.orderChanged()
        sendHistoryChange(change)
    }

    private func redoLastItem() {
        guard surface.eraseSweep == nil, let change = history.redo() else { return }
        surface.orderChanged()
        sendHistoryChange(change)
    }

    // MARK: - Whole-stroke eraser

    /// The eraser moved to `point`: takes off every stroke and shape its path
    /// from the last point touched, here and on the teacher's screen.
    private func erase(to point: StrokePoint, canvasSize: CGSize) {
        guard var sweep = surface.eraseSweep else { return }
        let from = sweep.last
        sweep.last = point
        defer { surface.eraseSweep = sweep }
        guard canvasSize.width > 0, canvasSize.height > 0 else { return }

        let touched = history.order.filter { id in
            if let stroke = surface.strokesById[id] {
                return EraserHitTest.touches(stroke: stroke, from: from, to: point, size: canvasSize)
            }
            if let shape = surface.shapesById[id] {
                return EraserHitTest.touches(shape: shape, from: from, to: point, size: canvasSize)
            }
            return false
        }
        guard !touched.isEmpty else { return }

        for id in touched {
            if let item = history.takeOff(id) { sweep.items.append(item) }
        }
        surface.orderChanged()
        Task {
            for id in touched {
                await session.undoStroke(id)
            }
        }
    }

    /// The Pencil lifted: one undo step for everything the sweep took off.
    private func endEraseSweep() {
        guard let sweep = surface.eraseSweep else { return }
        surface.eraseSweep = nil
        surface.forget(history.commitErase(sweep.items))
    }

    /// Brings the teacher's copy in line after an undo or redo.
    private func sendHistoryChange(_ change: BoardHistory.Change) {
        switch change {
        case .removed(let ids):
            Task {
                for id in ids {
                    await session.undoStroke(id)
                }
            }
        case .restored(let ids):
            // Resent items land on top of the teacher's copy: fine, unless
            // something drawn after them rubs out ink. Then replay in order.
            let rubsOut = { (id: String) in surface.strokesById[id]?.isEraser == true }
            if history.restoreNeedsReplay(ids, isAreaEraser: rubsOut) {
                replayBoardToTeacher()
                return
            }
            let restored = Set(ids)
            var commands: [BoardReplayCommand] = []
            for id in history.order where restored.contains(id) {
                if let stroke = surface.strokesById[id] {
                    commands += BoardReplay.strokeBatches(for: stroke, studentId: session.studentId, background: currentBackground)
                        .map(BoardReplayCommand.strokeBatch)
                } else if let shape = surface.shapesById[id] {
                    commands.append(.shape(shape))
                }
            }
            Task {
                for command in commands {
                    switch command {
                    case .strokeBatch(let batch): await session.sendStrokeBatch(batch)
                    case .shape(let shape): await session.sendShape(shape)
                    case .clearBoard: break
                    }
                }
            }
        }
    }

    private func clearBoard() {
        if isTyping {
            Task { await session.clearText() }
            return
        }

        clearLocalBoard()

        Task {
            await session.clearBoard()
        }
    }

    private func clearLocalBoard() {
        history = BoardHistory()
        surface.clearAll()
    }

    private func sendBackgroundUpdate() {
        guard !session.isInputBlocked else { return }

        send(BoardReplay.backgroundBatch(
            studentId: session.studentId,
            background: currentBackground,
            paperColor: currentPaperColor
        ))
    }

    /// Redraws this board on the teacher dashboard (teacher refreshed or reconnected).
    private func replayBoardToTeacher() {
        let commands = BoardReplay.commands(
            studentId: session.studentId,
            background: currentBackground,
            paperColor: currentPaperColor,
            drawOrder: history.order,
            strokes: Array(surface.strokesById.values),
            shapes: Array(surface.shapesById.values),
            inProgressBatches: surface.recorder?.replayBatches(chunkSize: BoardReplay.chunkSize) ?? []
        )

        Task {
            await session.replayBoard(commands)
        }
    }

    private func send(_ batch: StrokeBatch) {
        Task {
            await session.sendStrokeBatch(batch)
        }
    }
}

/// Holds live 120Hz Pencil state and the offscreen Retina cache for committed
/// ink, isolated from `NativeWhiteboardView` so touch movement never
/// re-evaluates chrome or toolbars.
@MainActor
private final class LiveBoardSurfaceState: ObservableObject {
    @Published private(set) var drawTick = 0

    var recorder: DrawingStrokeRecorder?
    var predictedPoints: [StrokePoint] = []
    var shapeDraft: WhiteboardShape?
    var shapeStart: CGPoint?
    /// The whole-stroke eraser on the page.
    var eraseSweep: EraseSweep?

    private(set) var strokesById: [String: DrawingStroke] = [:]
    private(set) var shapesById: [String: WhiteboardShape] = [:]

    private var committedRevision = 0
    private var cachedRevision = -1
    private var cachedSize: CGSize = .zero
    private var cachedScale: CGFloat = 0
    private var cachedContext: CGContext?
    private var cachedImage: CGImage?

    /// The board's size on screen, in points, when it was last drawn.
    var boardSize: CGSize { cachedSize }

    func notifyLiveChange() {
        drawTick &+= 1
    }

    private func canIncrementallyDrawIntoCachedContext() -> CGContext? {
        guard let ctx = cachedContext,
              cachedRevision &+ 1 == committedRevision,
              cachedSize.width > 0,
              cachedSize.height > 0,
              cachedScale > 0 else {
            return nil
        }
        let expectedWidth = max(1, Int((cachedSize.width * cachedScale).rounded()))
        let expectedHeight = max(1, Int((cachedSize.height * cachedScale).rounded()))
        guard ctx.width == expectedWidth, ctx.height == expectedHeight else {
            cachedContext = nil
            return nil
        }
        return ctx
    }

    func commit(stroke: DrawingStroke) {
        strokesById[stroke.id] = stroke
        committedRevision &+= 1
        if let ctx = canIncrementallyDrawIntoCachedContext() {
            BoardDrawing.draw(stroke: stroke, in: ctx, size: cachedSize, erases: true)
            cachedImage = ctx.makeImage()
            cachedRevision = committedRevision
        }
        drawTick &+= 1
    }

    func commit(shape: WhiteboardShape) {
        shapesById[shape.shapeId] = shape
        committedRevision &+= 1
        if let ctx = canIncrementallyDrawIntoCachedContext() {
            BoardDrawing.draw(shape: shape, in: ctx, size: cachedSize)
            cachedImage = ctx.makeImage()
            cachedRevision = committedRevision
        }
        drawTick &+= 1
    }

    /// What is on the board changed (undo, redo, the eraser): redraw it all.
    func orderChanged() {
        committedRevision &+= 1
        drawTick &+= 1
    }

    /// Drops strokes and shapes nothing refers to any more (BoardHistory).
    func forget(_ ids: Set<String>) {
        for id in ids {
            strokesById.removeValue(forKey: id)
            shapesById.removeValue(forKey: id)
        }
    }

    func replaceAll(strokes: [DrawingStroke], shapes: [WhiteboardShape]) {
        strokesById = Dictionary(uniqueKeysWithValues: strokes.map { ($0.id, $0) })
        shapesById = Dictionary(uniqueKeysWithValues: shapes.map { ($0.shapeId, $0) })
        committedRevision &+= 1
        drawTick &+= 1
    }

    func clearAll() {
        strokesById = [:]
        shapesById = [:]
        recorder?.reset()
        recorder = nil
        predictedPoints = []
        shapeDraft = nil
        shapeStart = nil
        eraseSweep = nil
        committedRevision &+= 1
        cachedImage = nil
        drawTick &+= 1
    }

    func activeStroke(paperColor: PaperColor) -> DrawingStroke? {
        guard let recorder, let activeStrokeId = recorder.activeStrokeId, !recorder.activePoints.isEmpty else {
            return nil
        }
        let points = predictedPoints.isEmpty
            ? recorder.activePoints
            : recorder.activePoints + predictedPoints
        return DrawingStroke(
            id: activeStrokeId,
            points: points,
            color: recorder.color,
            lineWidth: recorder.lineWidth,
            paperColor: paperColor,
            isEraser: recorder.isEraser
        )
    }

    func committedImage(size: CGSize, scale: CGFloat, drawOrder: [String]) -> CGImage? {
        guard size.width > 0, size.height > 0, scale > 0 else { return nil }
        let pixelWidth = max(1, Int((size.width * scale).rounded()))
        let pixelHeight = max(1, Int((size.height * scale).rounded()))

        if drawOrder.isEmpty {
            if let existing = cachedContext,
               existing.width == pixelWidth,
               existing.height == pixelHeight,
               cachedSize == size,
               cachedScale == scale {
                existing.clear(CGRect(origin: .zero, size: size))
            } else {
                // Drop stale-sized context so the next commit rebuilds at the new board size.
                cachedContext = nil
            }
            cachedRevision = committedRevision
            cachedSize = size
            cachedScale = scale
            cachedImage = nil
            return nil
        }
        if cachedRevision == committedRevision, cachedSize == size, cachedScale == scale {
            return cachedImage
        }

        let context: CGContext
        if let existing = cachedContext, existing.width == pixelWidth, existing.height == pixelHeight, cachedSize == size, cachedScale == scale {
            existing.clear(CGRect(origin: .zero, size: size))
            context = existing
        } else {
            guard let created = CGContext(
                data: nil,
                width: pixelWidth,
                height: pixelHeight,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
            ) else {
                return nil
            }
            created.translateBy(x: 0, y: CGFloat(pixelHeight))
            created.scaleBy(x: CGFloat(pixelWidth) / size.width, y: -CGFloat(pixelHeight) / size.height)
            cachedContext = created
            context = created
        }

        for id in drawOrder {
            if let stroke = strokesById[id] {
                BoardDrawing.draw(stroke: stroke, in: context, size: size, erases: true)
            } else if let shape = shapesById[id] {
                BoardDrawing.draw(shape: shape, in: context, size: size)
            }
        }

        cachedSize = size
        cachedScale = scale
        cachedRevision = committedRevision
        cachedImage = context.makeImage()
        return cachedImage
    }
}

private struct WhiteboardCanvasLayer: View {
    @ObservedObject var surface: LiveBoardSurfaceState
    let background: BackgroundType
    let paperColor: PaperColor
    let picture: ResolvedBoardPicture?
    let drawOrder: [String]
    let isInputEnabled: Bool
    let onInput: (DrawingInputEvent, CGSize) -> Void

    @Environment(\.displayScale) private var displayScale

    var body: some View {
        let _ = surface.drawTick
        return Canvas { context, size in
            BoardDrawing.drawPaper(in: &context, size: size, background: background, paperColor: paperColor)
            if let picture {
                BoardDrawing.draw(picture: picture, in: &context, size: size)
            }

            let committed = surface.committedImage(size: size, scale: displayScale, drawOrder: drawOrder)
            let activeStroke = surface.activeStroke(paperColor: paperColor)
            let shapeDraft = surface.shapeDraft

            if let activeStroke, activeStroke.isEraser {
                // Only allocate an offscreen layer during an active eraser drag.
                context.drawLayer { layer in
                    if let committed {
                        layer.draw(Image(decorative: committed, scale: displayScale), in: CGRect(origin: .zero, size: size))
                    }
                    BoardDrawing.draw(stroke: activeStroke, in: &layer, size: size, erases: true)
                }
            } else {
                if let committed {
                    context.draw(Image(decorative: committed, scale: displayScale), in: CGRect(origin: .zero, size: size))
                }
                if let activeStroke {
                    BoardDrawing.draw(stroke: activeStroke, in: &context, size: size, erases: false)
                }
            }

            if let shapeDraft {
                BoardDrawing.draw(shape: shapeDraft, in: &context, size: size, isPreview: true)
            }
        }
        .overlay {
            GeometryReader { canvasGeometry in
                DrawingInputView { event in
                    onInput(event, canvasGeometry.size)
                }
                .allowsHitTesting(isInputEnabled)
            }
        }
    }
}

/// The whole-stroke eraser on the page: where it last was, and what it has
/// taken off so far (one undo step when the Pencil lifts).
private struct EraseSweep {
    var last: StrokePoint
    var items: [BoardHistory.ErasedItem] = []
}
