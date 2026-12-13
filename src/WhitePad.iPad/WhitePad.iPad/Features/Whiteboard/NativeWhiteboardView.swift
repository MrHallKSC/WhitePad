import SwiftUI

struct NativeWhiteboardView: View {
    @ObservedObject var session: StudentRoomSession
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

    @State private var strokes: [DrawingStroke] = []
    @State private var shapes: [WhiteboardShape] = []
    @State private var drawOrder: [String] = []
    @State private var undoneItems: [WhiteboardHistoryItem] = []
    @State private var recorder: DrawingStrokeRecorder?
    @State private var shapeDraft: WhiteboardShape?
    @State private var shapeStart: CGPoint?
    /// Where the Pencil is predicted to go next: drawn ahead of the tip so ink
    /// keeps up with it, never recorded or sent.
    @State private var predictedPoints: [StrokePoint] = []
    @State private var openPanel: ChromePanel?
    @State private var isClearConfirmationVisible = false
    /// True while the pen is on the page: the controls fade back so the
    /// drawing has the student's attention.
    @State private var isInking = false
    @State private var inkRestoreTask: Task<Void, Never>?
    @FocusState private var isAnswerFocused: Bool

    // Kept on this iPad across rooms.
    @AppStorage("whitepad.leftHanded") private var leftHanded = false
    @AppStorage("whitepad.fadeWhileDrawing") private var fadeWhileDrawing = true
    @AppStorage("whitepad.railCollapsed") private var railCollapsed = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// How long after the pen lifts the faded controls come back.
    private static let inkRestoreDelay: Duration = .milliseconds(700)

    var body: some View {
        ZStack {
            canvas
                // The paper runs under the status bar; the controls stay clear of it.
                .ignoresSafeArea()

            if isTyping {
                typedAnswer
            }

            chrome
                .opacity(isInking ? 0.12 : 1)
                .allowsHitTesting(!isInking)

            if let endsAt = session.pensDownCountdownEndsAt {
                countdownCard(endsAt: endsAt)
            }

            if session.isPensDown {
                pensDownOverlay
            } else if session.isLocked {
                lockedOverlay
            }
        }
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
                endInking(immediately: true)
                // Put the keyboard away so the whole answer shows.
                isAnswerFocused = false
            }
        }
        .onChange(of: session.inputMode) { _, mode in
            openPanel = nil
            isAnswerFocused = mode == .type && !session.isInputBlocked
        }
        .onChange(of: fadeWhileDrawing) { _, isOn in
            if !isOn {
                endInking(immediately: true)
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
                        lastShape: lastShape,
                        leftHanded: leftHanded,
                        canUndo: !drawOrder.isEmpty,
                        canRedo: !undoneItems.isEmpty,
                        isTyping: isTyping,
                        onInputModeChange: { mode in
                            Task { await session.setInputMode(mode) }
                        },
                        onUndo: undoLastItem,
                        onRedo: redoLastItem,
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
            Button(role: .destructive) {
                isClearConfirmationVisible = true
            } label: {
                Label(isTyping ? "Clear Typing" : "Clear Board", systemImage: "trash")
            }
            .disabled(session.isInputBlocked || (isTyping ? session.text.isEmpty : drawOrder.isEmpty))

            Section {
                Toggle(isOn: $leftHanded) {
                    Label("Left-Handed Layout", systemImage: "hand.raised")
                }
                Toggle(isOn: $fadeWhileDrawing) {
                    Label("Fade Tools While Drawing", systemImage: "circle.lefthalf.filled")
                }
            }

            Section {
                Button {
                    onLeave()
                } label: {
                    Label("Leave Room", systemImage: "rectangle.portrait.and.arrow.right")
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

    /// The pen touched the page: fade the controls (if the student wants that).
    private func beginInking() {
        inkRestoreTask?.cancel()
        inkRestoreTask = nil
        openPanel = nil
        guard fadeWhileDrawing, !isInking else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.12)) {
            isInking = true
        }
    }

    /// The pen lifted: bring the controls back shortly, unless drawing resumes.
    private func endInking(immediately: Bool = false) {
        inkRestoreTask?.cancel()
        guard isInking else { return }
        if immediately {
            isInking = false
            return
        }
        inkRestoreTask = Task { @MainActor in
            try? await Task.sleep(for: Self.inkRestoreDelay)
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) {
                isInking = false
            }
        }
    }

    /// Sets up the board for a demo screenshot (WHITEPAD_DEMO).
    private func showDemo(_ scene: DemoScene) {
        currentBackground = scene.background
        currentPaperColor = scene.paperColor
        let demoStrokes = DemoBoard.strokes(paperColor: scene.paperColor)
        let demoShapes = DemoBoard.shapes(background: scene.background, paperColor: scene.paperColor)
        strokes = demoStrokes
        shapes = demoShapes
        drawOrder = demoStrokes.map(\.id) + demoShapes.map(\.shapeId)
        currentColor = "#2563EB"
        currentThickness = 6
        leftHanded = scene == .leftHanded
        railCollapsed = scene == .collapsed
        fadeWhileDrawing = true

        Task { @MainActor in
            // Panels open once the screen is on display.
            try? await Task.sleep(for: .milliseconds(600))
            switch scene {
            case .ink: openPanel = .ink
            case .page: openPanel = .page
            case .shapes: openPanel = .shapes
            case .confidence: openPanel = .confidence
            case .inking: isInking = true
            default: break
            }
        }
    }

    private var canvas: some View {
        Canvas { context, size in
            drawBackground(in: &context, size: size)

            for id in drawOrder {
                if let stroke = strokes.first(where: { $0.id == id }) {
                    draw(stroke: stroke, in: &context, size: size)
                } else if let shape = shapes.first(where: { $0.shapeId == id }) {
                    draw(shape: shape, in: &context, size: size)
                }
            }

            if let recorder, let activeStrokeId = recorder.activeStrokeId, !recorder.activePoints.isEmpty {
                draw(
                    stroke: DrawingStroke(
                        id: activeStrokeId,
                        points: recorder.activePoints + predictedPoints,
                        color: recorder.color,
                        lineWidth: recorder.lineWidth,
                        paperColor: currentPaperColor,
                        isEraser: recorder.isEraser
                    ),
                    in: &context,
                    size: size
                )
            }

            if let shapeDraft {
                draw(shape: shapeDraft, in: &context, size: size, isPreview: true)
            }
        }
        .overlay {
            GeometryReader { canvasGeometry in
                DrawingInputView { event in
                    handleInput(event, canvasSize: canvasGeometry.size)
                }
                .allowsHitTesting(!session.isInputBlocked && !isTyping)
            }
        }
    }

    private func handleInput(_ event: DrawingInputEvent, canvasSize: CGSize) {
        guard !session.isInputBlocked else {
            // Locked mid-stroke: keep what was drawn so far, drop any shape preview.
            predictedPoints = []
            shapeDraft = nil
            shapeStart = nil
            if recorder != nil, let sample = event.lastSample {
                appendPoint(sample, canvasSize: canvasSize, isComplete: true)
                finishStroke()
            }
            endInking(immediately: true)
            return
        }

        switch event {
        case .began(let sample):
            beginInking()
            predictedPoints = []
            if currentTool.isShape {
                shapeStart = sample.location
                updateShapeDraft(start: sample.location, end: sample.location, canvasSize: canvasSize)
            } else {
                appendPoint(sample, canvasSize: canvasSize, isComplete: false)
            }

        case .moved(let samples, let predicted):
            if currentTool.isShape {
                if let shapeStart, let last = samples.last {
                    updateShapeDraft(start: shapeStart, end: last.location, canvasSize: canvasSize)
                }
            } else {
                for sample in samples {
                    appendPoint(sample, canvasSize: canvasSize, isComplete: false)
                }
                predictedPoints = predicted.map {
                    DrawingStrokeRecorder.normalize($0.location, canvasSize: canvasSize, pressure: $0.pressure)
                }
            }

        case .ended(let sample):
            endInking()
            predictedPoints = []
            if currentTool.isShape {
                if let shapeStart {
                    completeShape(start: shapeStart, end: sample.location, canvasSize: canvasSize)
                }
                shapeStart = nil
            } else {
                appendPoint(sample, canvasSize: canvasSize, isComplete: true)
                finishStroke()
            }

        case .cancelled:
            endInking()
            cancelInProgress()
        }
    }

    /// Throws away the stroke or shape being drawn (e.g. a palm that touched
    /// down before the Pencil), including whatever of it reached the teacher.
    private func cancelInProgress() {
        predictedPoints = []
        shapeDraft = nil
        shapeStart = nil

        guard let strokeId = recorder?.activeStrokeId else {
            recorder = nil
            return
        }

        let reachedTeacher = recorder?.hasSentPoints ?? false
        recorder?.reset()
        recorder = nil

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
                HStack(spacing: 14) {
                    Text("\(secondsLeft)")
                        .font(.system(size: 26, weight: .bold).monospacedDigit())
                        .foregroundStyle(.white)
                        .frame(minWidth: 48, minHeight: 48)
                        .background(Circle().fill(Color.orange))
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Pens down soon")
                            .font(.title3.weight(.bold))
                        Text("Finish your answer")
                            .font(.body)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, 24)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(.background))
                .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Color.orange, lineWidth: 2))
                .shadow(color: .black.opacity(0.2), radius: 16, y: 8)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Pens down in \(secondsLeft) seconds. Finish your answer.")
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
        if recorder == nil {
            recorder = DrawingStrokeRecorder(
                studentId: session.studentId,
                color: currentColor,
                lineWidth: currentThickness,
                backgroundType: currentBackground,
                paperColor: currentPaperColor,
                isEraser: currentTool == .eraser
            )
        }

        if let batch = recorder?.appendPoint(
            at: sample.location,
            canvasSize: canvasSize,
            pressure: sample.pressure,
            isComplete: isComplete
        ) {
            send(batch)
        }
    }

    private func finishStroke() {
        guard let stroke = recorder?.finishStroke() else {
            recorder = nil
            return
        }

        strokes.append(stroke)
        drawOrder.append(stroke.id)
        undoneItems = []
        recorder = nil
    }

    private func updateShapeDraft(start: CGPoint, end: CGPoint, canvasSize: CGSize) {
        let points = normalizedShapePoints(start: start, end: end, canvasSize: canvasSize)
        guard !points.isEmpty else { return }

        let shapeId = shapeDraft?.shapeId ?? "\(session.studentId)-shape-\(UUID().uuidString)"
        shapeDraft = WhiteboardShape(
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
        guard let draft = shapeDraft else { return }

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

        shapes.append(shape)
        drawOrder.append(shape.shapeId)
        undoneItems = []
        shapeDraft = nil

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
        guard let id = drawOrder.popLast() else { return }

        if let strokeIndex = strokes.firstIndex(where: { $0.id == id }) {
            let stroke = strokes.remove(at: strokeIndex)
            undoneItems.append(.stroke(stroke))
        } else if let shapeIndex = shapes.firstIndex(where: { $0.shapeId == id }) {
            let shape = shapes.remove(at: shapeIndex)
            undoneItems.append(.shape(shape))
        }

        Task {
            await session.undoStroke(id)
        }
    }

    private func redoLastItem() {
        guard let item = undoneItems.popLast() else { return }

        switch item {
        case .stroke(let stroke):
            strokes.append(stroke)
            drawOrder.append(stroke.id)
            resend(stroke)
        case .shape(let shape):
            shapes.append(shape)
            drawOrder.append(shape.shapeId)
            Task {
                await session.sendShape(shape)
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
        strokes = []
        shapes = []
        drawOrder = []
        undoneItems = []
        recorder?.reset()
        recorder = nil
        shapeDraft = nil
    }

    private func sendBackgroundUpdate() {
        guard !session.isInputBlocked else { return }

        send(BoardReplay.backgroundBatch(
            studentId: session.studentId,
            background: currentBackground,
            paperColor: currentPaperColor
        ))
    }

    private func resend(_ stroke: DrawingStroke) {
        let batches = BoardReplay.strokeBatches(for: stroke, studentId: session.studentId, background: currentBackground)
        Task {
            for batch in batches {
                await session.sendStrokeBatch(batch)
            }
        }
    }

    /// Redraws this board on the teacher dashboard (teacher refreshed or reconnected).
    private func replayBoardToTeacher() {
        let commands = BoardReplay.commands(
            studentId: session.studentId,
            background: currentBackground,
            paperColor: currentPaperColor,
            drawOrder: drawOrder,
            strokes: strokes,
            shapes: shapes,
            inProgressBatches: recorder?.replayBatches(chunkSize: BoardReplay.chunkSize) ?? []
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

    private func drawBackground(in context: inout GraphicsContext, size: CGSize) {
        let paperRect = CGRect(origin: .zero, size: size)
        context.fill(Path(paperRect), with: .color(Color(hex: currentPaperColor.hex)))

        guard currentBackground != .none else { return }

        var path = Path()
        let spacing = 35.0

        switch currentBackground {
        case .none:
            return
        case .dotted:
            var x = spacing
            while x < size.width {
                var y = spacing
                while y < size.height {
                    context.fill(
                        Path(ellipseIn: CGRect(x: x - 1.25, y: y - 1.25, width: 2.5, height: 2.5)),
                        with: .color(Color(hex: currentPaperColor.dotHex))
                    )
                    y += spacing
                }
                x += spacing
            }
        case .lined:
            var y = spacing
            while y < size.height {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: size.width, y: y))
                y += spacing
            }
        case .squares:
            var x = spacing
            while x < size.width {
                path.move(to: CGPoint(x: x, y: 0))
                path.addLine(to: CGPoint(x: x, y: size.height))
                x += spacing
            }
            var y = spacing
            while y < size.height {
                path.move(to: CGPoint(x: 0, y: y))
                path.addLine(to: CGPoint(x: size.width, y: y))
                y += spacing
            }
        }

        context.stroke(path, with: .color(Color(hex: currentPaperColor.lineHex)), lineWidth: 0.7)
    }

    private func draw(stroke: DrawingStroke, in context: inout GraphicsContext, size: CGSize) {
        // Same smoothing and pressure widths as the web renderer (StrokeGeometry).
        let shading = GraphicsContext.Shading.color(
            stroke.isEraser ? Color(hex: stroke.paperColor.hex) : Color(hex: stroke.color)
        )
        let baseWidth = abs(stroke.lineWidth)

        for segment in StrokeGeometry.segments(stroke.points) {
            let width = stroke.isEraser ? baseWidth : baseWidth * segment.widthFactor
            let start = denormalize(segment.start, size: size)

            if segment.isDot {
                let dot = CGRect(x: start.x - width / 2, y: start.y - width / 2, width: width, height: width)
                context.fill(Path(ellipseIn: dot), with: shading)
                continue
            }

            var path = Path()
            path.move(to: start)
            path.addQuadCurve(to: denormalize(segment.end, size: size), control: denormalize(segment.control, size: size))
            context.stroke(path, with: shading, style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round))
        }
    }

    private func draw(shape: WhiteboardShape, in context: inout GraphicsContext, size: CGSize, isPreview: Bool = false) {
        guard shape.points.count >= 2 else { return }

        var path = Path()
        let start = denormalize(shape.points[0], size: size)
        let end = denormalize(shape.points[1], size: size)

        switch shape.type {
        case .line:
            path.move(to: start)
            path.addLine(to: end)
        case .rectangle:
            path.addRect(CGRect(
                x: min(start.x, end.x),
                y: min(start.y, end.y),
                width: abs(end.x - start.x),
                height: abs(end.y - start.y)
            ))
        case .circle:
            let radius = hypot(end.x - start.x, end.y - start.y)
            path.addEllipse(in: CGRect(x: start.x - radius, y: start.y - radius, width: radius * 2, height: radius * 2))
        case .arrow:
            path.move(to: start)
            path.addLine(to: end)
            let headLength = max(15, shape.lineWidth * 4)
            let angle = atan2(end.y - start.y, end.x - start.x)
            path.move(to: end)
            path.addLine(to: CGPoint(
                x: end.x - headLength * cos(angle - .pi / 6),
                y: end.y - headLength * sin(angle - .pi / 6)
            ))
            path.move(to: end)
            path.addLine(to: CGPoint(
                x: end.x - headLength * cos(angle + .pi / 6),
                y: end.y - headLength * sin(angle + .pi / 6)
            ))
        case .axesL:
            path.move(to: start)
            path.addLine(to: CGPoint(x: end.x, y: start.y))
            path.move(to: start)
            path.addLine(to: CGPoint(x: start.x, y: end.y))
        case .axesCross:
            let dx = abs(end.x - start.x)
            let dy = abs(end.y - start.y)
            path.move(to: CGPoint(x: start.x - dx, y: start.y))
            path.addLine(to: CGPoint(x: start.x + dx, y: start.y))
            path.move(to: CGPoint(x: start.x, y: start.y - dy))
            path.addLine(to: CGPoint(x: start.x, y: start.y + dy))
        case .pen, .eraser:
            return
        }

        context.stroke(
            path,
            with: .color(Color(hex: shape.color).opacity(isPreview ? 0.55 : 1)),
            style: StrokeStyle(lineWidth: shape.lineWidth, lineCap: .round, lineJoin: .round, dash: isPreview ? [6, 6] : [])
        )
    }

    private func denormalize(_ point: StrokePoint, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }

    private func denormalize(_ point: StrokeGeometry.Point, size: CGSize) -> CGPoint {
        CGPoint(x: point.x * size.width, y: point.y * size.height)
    }
}

private enum WhiteboardHistoryItem {
    case stroke(DrawingStroke)
    case shape(WhiteboardShape)
}
