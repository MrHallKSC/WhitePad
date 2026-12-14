import SwiftUI

// The controls floating over the drawing: the tool rail on the leading edge
// (trailing when left-handed), its panels, and the confidence and more buttons
// in the opposite top corner. NativeWhiteboardView owns the state; these views
// only show it. The web app has the same controls (student/Toolbar.tsx).

/// A panel opened from the rail or the corner buttons.
enum ChromePanel: Hashable {
    case pen
    case eraser
    case shapes
    case ink
    case page
    case confidence
}

/// Ink colours, same list and order as the web app.
struct InkColor: Identifiable, Hashable {
    let name: String
    let hex: String
    var id: String { hex }

    static let all: [InkColor] = [
        InkColor(name: "Black", hex: "#000000"),
        InkColor(name: "Red", hex: "#E11D48"),
        InkColor(name: "Amber", hex: "#F59E0B"),
        InkColor(name: "Green", hex: "#22C55E"),
        InkColor(name: "Blue", hex: "#2563EB"),
        InkColor(name: "Purple", hex: "#7C3AED"),
    ]

    static func named(_ hex: String) -> String {
        all.first { $0.hex.caseInsensitiveCompare(hex) == .orderedSame }?.name ?? "Custom"
    }
}

struct InkSize: Identifiable, Hashable {
    let value: Double
    let name: String
    var id: Double { value }

    static let all: [InkSize] = [
        InkSize(value: 2, name: "Fine"),
        InkSize(value: 4, name: "Thin"),
        InkSize(value: 6, name: "Medium"),
        InkSize(value: 8, name: "Thick"),
        InkSize(value: 10, name: "Extra thick"),
    ]
}

extension DrawingTool {
    static let shapes: [DrawingTool] = [.line, .arrow, .rectangle, .circle, .axesL, .axesCross]
}

extension BackgroundType {
    var symbol: String {
        switch self {
        case .none: return "square"
        case .dotted: return "circle.grid.3x3"
        case .lined: return "line.3.horizontal"
        case .squares: return "squareshape.split.3x3"
        }
    }
}

// MARK: - Tool rail

struct ToolRail: View {
    @Binding var currentTool: DrawingTool
    @Binding var currentColor: String
    @Binding var currentThickness: Double
    @Binding var currentBackground: BackgroundType
    @Binding var currentPaperColor: PaperColor
    @Binding var openPanel: ChromePanel?
    /// The eraser takes off whole strokes (on) or rubs out just where it goes.
    @Binding var eraseWholeStrokes: Bool
    /// The shape the shapes button shows when no shape is selected.
    let lastShape: DrawingTool
    let leftHanded: Bool
    let canUndo: Bool
    let canRedo: Bool
    /// Typing the answer instead of drawing: only the pen (back to drawing),
    /// the type button and the page stay on the rail.
    var isTyping = false
    var onInputModeChange: (InputMode) -> Void = { _ in }
    let onUndo: () -> Void
    let onRedo: () -> Void
    /// Something to clear (the drawing, or the typed answer when typing).
    var canClear = false
    /// Asks first (the confirmation is NativeWhiteboardView's), so a stray tap doesn't wipe the answer.
    var onClear: () -> Void = {}
    let onCollapse: () -> Void

    private var popoverEdge: Edge { leftHanded ? .trailing : .leading }

    var body: some View {
        VStack(spacing: 4) {
            Group {
                penButton
                if !isTyping {
                    eraserButton
                    shapesButton
                }
                RailButton(label: "Type your answer", systemImage: "keyboard", isSelected: isTyping) {
                    openPanel = nil
                    onInputModeChange(isTyping ? .draw : .type)
                }
            }

            railDivider

            if !isTyping {
                inkButton

                railDivider

                Group {
                    RailButton(label: "Undo", systemImage: "arrow.uturn.backward", action: onUndo)
                        .disabled(!canUndo)
                    RailButton(label: "Redo", systemImage: "arrow.uturn.forward", action: onRedo)
                        .disabled(!canRedo)
                }
            }

            RailButton(label: isTyping ? "Clear typing" : "Clear board", systemImage: "trash", action: onClear)
                .disabled(!canClear)

            railDivider

            pageButton

            RailButton(
                label: "Hide tools",
                systemImage: leftHanded ? "chevron.right" : "chevron.left",
                action: onCollapse
            )
        }
        .padding(8)
        .floatingGlassSurface(cornerRadius: 32)
    }

    private var inkButton: some View {
        RailButton(
            label: "Colour: \(InkColor.named(currentColor))",
            isExpanded: openPanel == .ink
        ) {
            toggle(.ink)
        } content: {
            Circle()
                .fill(Color(hex: currentColor))
                .frame(width: 22, height: 22)
                .overlay(Circle().stroke(.white, lineWidth: 2))
                .shadow(color: .black.opacity(0.18), radius: 0.5)
        }
        .popover(isPresented: binding(for: .ink), arrowEdge: popoverEdge) {
            InkPanel(currentColor: $currentColor, currentTool: $currentTool)
                .presentationCompactAdaptation(.popover)
        }
    }

    /// A tap picks the pen; a tap on the pen in use opens its sizes.
    private var penButton: some View {
        toolButton(.pen, optionsLabel: "Pen size", panel: .pen)
            .popover(isPresented: binding(for: .pen), arrowEdge: popoverEdge) {
                VStack(alignment: .leading, spacing: 10) {
                    PanelLabel("Pen size")
                    SizeRow(currentThickness: $currentThickness, currentColor: currentColor)
                }
                .padding(16)
                .presentationCompactAdaptation(.popover)
            }
    }

    /// A tap picks the eraser; a tap on the eraser in use opens its options.
    private var eraserButton: some View {
        toolButton(.eraser, optionsLabel: "Eraser options", panel: .eraser)
            .popover(isPresented: binding(for: .eraser), arrowEdge: popoverEdge) {
                EraserPanel(eraseWholeStrokes: $eraseWholeStrokes) { openPanel = nil }
                    .presentationCompactAdaptation(.popover)
            }
    }

    private var pageButton: some View {
        RailButton(
            label: "Page: \(currentPaperColor.label)",
            isExpanded: openPanel == .page
        ) {
            toggle(.page)
        } content: {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(Color(hex: currentPaperColor.hex))
                .frame(width: 30, height: 30)
                .overlay {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .stroke(.black.opacity(0.16), lineWidth: 1)
                }
                .overlay {
                    Image(systemName: "doc.plaintext")
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(.secondary)
                }
        }
        .popover(isPresented: binding(for: .page), arrowEdge: popoverEdge) {
            PagePanel(currentBackground: $currentBackground, currentPaperColor: $currentPaperColor)
                .presentationCompactAdaptation(.popover)
        }
    }

    private var shapesButton: some View {
        let showing = currentTool.isShape ? currentTool : lastShape
        return RailButton(
            label: "Shapes",
            systemImage: showing.symbol,
            isSelected: currentTool.isShape,
            isExpanded: openPanel == .shapes
        ) {
            toggle(.shapes)
        }
        .popover(isPresented: binding(for: .shapes), arrowEdge: popoverEdge) {
            ShapesPanel(currentTool: $currentTool, currentThickness: $currentThickness, currentColor: currentColor) {
                openPanel = nil
            }
                .presentationCompactAdaptation(.popover)
        }
    }

    private func toolButton(_ tool: DrawingTool, optionsLabel: String, panel: ChromePanel) -> some View {
        let inUse = !isTyping && currentTool == tool
        return RailButton(
            label: inUse ? optionsLabel : tool.label,
            systemImage: tool.symbol,
            isSelected: inUse,
            isExpanded: openPanel == panel
        ) {
            if inUse {
                toggle(panel)
                return
            }
            currentTool = tool
            openPanel = nil
            if isTyping { onInputModeChange(.draw) }
        }
    }

    private var railDivider: some View {
        Capsule()
            .fill(Color.primary.opacity(0.12))
            .frame(width: 24, height: 1)
            .padding(.vertical, 4)
            .accessibilityHidden(true)
    }

    private func toggle(_ panel: ChromePanel) {
        openPanel = openPanel == panel ? nil : panel
    }

    private func binding(for panel: ChromePanel) -> Binding<Bool> {
        Binding(
            get: { openPanel == panel },
            set: { isOpen in
                if isOpen {
                    openPanel = panel
                } else if openPanel == panel {
                    openPanel = nil
                }
            }
        )
    }
}

/// The rail folded down to one button: the tool and colour in use.
struct CollapsedRail: View {
    let currentTool: DrawingTool
    let currentColor: String
    let leftHanded: Bool
    var isTyping = false
    let onExpand: () -> Void

    var body: some View {
        Button(action: onExpand) {
            HStack(spacing: 10) {
                if leftHanded { chevron }
                Image(systemName: isTyping ? "keyboard" : currentTool.symbol)
                    .font(.system(size: 20, weight: .semibold))
                if !isTyping {
                    Circle()
                        .fill(Color(hex: currentColor))
                        .frame(width: 14, height: 14)
                        .overlay(Circle().stroke(.white, lineWidth: 2))
                }
                if !leftHanded { chevron }
            }
            .foregroundStyle(.primary)
            .padding(.horizontal, 16)
            .frame(height: 54)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .floatingGlassSurface(cornerRadius: 27, interactive: true)
        .accessibilityLabel("Show tools")
        .accessibilityValue(isTyping ? "Typing" : "\(currentTool.label), \(InkColor.named(currentColor))")
    }

    private var chevron: some View {
        Image(systemName: leftHanded ? "chevron.left" : "chevron.right")
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(.secondary)
    }
}

struct RailButton<Content: View>: View {
    let label: String
    var isSelected = false
    var isExpanded = false
    let action: () -> Void
    let content: () -> Content

    @Environment(\.isEnabled) private var isEnabled

    init(
        label: String,
        isSelected: Bool = false,
        isExpanded: Bool = false,
        action: @escaping () -> Void,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.label = label
        self.isSelected = isSelected
        self.isExpanded = isExpanded
        self.action = action
        self.content = content
    }

    var body: some View {
        Button(action: action) {
            content()
                .foregroundStyle(isSelected ? AnyShapeStyle(Color.white) : AnyShapeStyle(HierarchicalShapeStyle.primary))
                .frame(width: 50, height: 50)
                .background {
                    Circle().fill(
                        isSelected ? AnyShapeStyle(Color.accentColor)
                            : isExpanded ? AnyShapeStyle(Color.primary.opacity(0.1))
                            : AnyShapeStyle(Color.clear)
                    )
                }
                .contentShape(Circle())
                .opacity(isEnabled ? 1 : 0.3)
        }
        .buttonStyle(.plain)
        .hoverEffect(.highlight)
        .accessibilityLabel(label)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

extension RailButton where Content == RailSymbol {
    init(
        label: String,
        systemImage: String,
        isSelected: Bool = false,
        isExpanded: Bool = false,
        action: @escaping () -> Void
    ) {
        self.init(label: label, isSelected: isSelected, isExpanded: isExpanded, action: action) {
            RailSymbol(systemImage: systemImage)
        }
    }
}

struct RailSymbol: View {
    let systemImage: String

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 20, weight: .semibold))
    }
}

// MARK: - Panels

struct ShapesPanel: View {
    @Binding var currentTool: DrawingTool
    @Binding var currentThickness: Double
    let currentColor: String
    let onPicked: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            PanelLabel("Shapes")
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(76), spacing: 8), count: 3), spacing: 8) {
                ForEach(DrawingTool.shapes) { tool in
                    OptionTile(label: tool.label, systemImage: tool.symbol, isSelected: currentTool == tool) {
                        currentTool = tool
                        onPicked()
                    }
                }
            }
            PanelLabel("Size")
                .padding(.top, 4)
            SizeRow(currentThickness: $currentThickness, currentColor: currentColor)
        }
        .padding(16)
    }
}

struct InkPanel: View {
    @Binding var currentColor: String
    @Binding var currentTool: DrawingTool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            PanelLabel("Colour")
            HStack(spacing: 12) {
                ForEach(InkColor.all) { ink in
                    let isSelected = currentColor.caseInsensitiveCompare(ink.hex) == .orderedSame
                    Button {
                        currentColor = ink.hex
                        if currentTool == .eraser {
                            currentTool = .pen
                        }
                    } label: {
                        Circle()
                            .fill(Color(hex: ink.hex))
                            .frame(width: 38, height: 38)
                            .padding(4)
                            .overlay {
                                Circle().stroke(isSelected ? Color.accentColor : .clear, lineWidth: 3)
                            }
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(ink.name)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
        }
        .padding(16)
    }
}

/// The five line widths, as dots in the ink colour (pen and shapes).
struct SizeRow: View {
    @Binding var currentThickness: Double
    let currentColor: String

    var body: some View {
        HStack(spacing: 6) {
            ForEach(InkSize.all) { size in
                let isSelected = currentThickness == size.value
                Button {
                    currentThickness = size.value
                } label: {
                    Circle()
                        .fill(Color(hex: currentColor))
                        .frame(width: size.value * 2, height: size.value * 2)
                        .frame(width: 48, height: 48)
                        .background(
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .fill(isSelected ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.06))
                        )
                        .overlay {
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .stroke(isSelected ? Color.accentColor : .clear, lineWidth: 2)
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(size.name)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
    }
}

/// Whole strokes (touch a line to remove all of it) or just where you rub.
struct EraserPanel: View {
    @Binding var eraseWholeStrokes: Bool
    let onPicked: () -> Void

    private struct Option: Identifiable {
        let wholeStrokes: Bool
        let label: String
        let hint: String
        var id: Bool { wholeStrokes }
    }

    private let options = [
        Option(wholeStrokes: true, label: "Whole strokes", hint: "Touch a line to remove all of it"),
        Option(wholeStrokes: false, label: "Just where I rub", hint: "Rub out part of a line"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            PanelLabel("Eraser")
                .padding(.horizontal, 8)
                .padding(.bottom, 4)

            ForEach(options) { option in
                let isSelected = eraseWholeStrokes == option.wholeStrokes
                Button {
                    eraseWholeStrokes = option.wholeStrokes
                    onPicked()
                } label: {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.label)
                                .font(.body.weight(.semibold))
                                .foregroundStyle(.primary)
                            Text(option.hint)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        if isSelected {
                            Image(systemName: "checkmark")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(Color.accentColor)
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 56)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(isSelected ? Color.accentColor.opacity(0.12) : .clear)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
        .padding(12)
        .frame(width: 300)
    }
}

struct PagePanel: View {
    @Binding var currentBackground: BackgroundType
    @Binding var currentPaperColor: PaperColor

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            PanelLabel("Paper")
            HStack(spacing: 8) {
                ForEach(BackgroundType.allCases) { background in
                    OptionTile(
                        label: background.label,
                        systemImage: background.symbol,
                        isSelected: currentBackground == background
                    ) {
                        currentBackground = background
                    }
                }
            }

            PanelLabel("Colour")
                .padding(.top, 4)
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(68), spacing: 6), count: 4), spacing: 10) {
                ForEach(PaperColor.allCases) { paper in
                    let isSelected = currentPaperColor == paper
                    Button {
                        currentPaperColor = paper
                    } label: {
                        VStack(spacing: 5) {
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                .fill(Color(hex: paper.hex))
                                .frame(width: 48, height: 48)
                                .overlay {
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .stroke(.black.opacity(0.16), lineWidth: 1)
                                }
                                .overlay {
                                    if isSelected {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 16, weight: .bold))
                                            .foregroundStyle(.black.opacity(0.75))
                                    }
                                }
                                .padding(3)
                                .overlay {
                                    RoundedRectangle(cornerRadius: 15, style: .continuous)
                                        .stroke(isSelected ? Color.accentColor : .clear, lineWidth: 3)
                                }
                            Text(paper.label)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.primary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(paper.label) paper")
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
        }
        .padding(16)
    }
}

struct ConfidencePanel: View {
    let current: ConfidenceLevel
    let onSelect: (ConfidenceLevel) -> Void

    /// Most useful first: got it, unsure, need help, then clearing it.
    private let order: [ConfidenceLevel] = [.green, .amber, .red, .none]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            PanelLabel("How are you feeling?")
                .padding(.horizontal, 8)
                .padding(.bottom, 4)

            ForEach(order) { level in
                Button {
                    onSelect(level)
                } label: {
                    HStack(spacing: 12) {
                        Circle()
                            .fill(level.displayColor)
                            .frame(width: 26, height: 26)
                            .overlay(Circle().stroke(.white.opacity(0.9), lineWidth: 2))
                        Text(level.label)
                            .font(.body.weight(.semibold))
                            .foregroundStyle(.primary)
                        Spacer()
                        if current == level {
                            Image(systemName: "checkmark")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundStyle(Color.accentColor)
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 50)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(current == level ? Color.accentColor.opacity(0.12) : .clear)
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(current == level ? .isSelected : [])
            }
        }
        .padding(12)
        .frame(width: 270)
    }
}

struct OptionTile: View {
    let label: String
    let systemImage: String
    let isSelected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                Image(systemName: systemImage)
                    .font(.system(size: 21, weight: .semibold))
                    .frame(height: 24)
                Text(label)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .foregroundStyle(isSelected ? AnyShapeStyle(Color.white) : AnyShapeStyle(HierarchicalShapeStyle.primary))
            .frame(width: 70, height: 70)
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(isSelected ? Color.accentColor : Color.primary.opacity(0.07))
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

struct PanelLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text.uppercased())
            .font(.caption.weight(.bold))
            .tracking(0.4)
            .foregroundStyle(.secondary)
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Apple Pencil

extension View {
    /// Double-tap does what the student chose in Settings (switch to the
    /// eraser, back to the last tool, or show colours); squeeze on Pencil Pro
    /// shows or hides the tools. Needs iOS 17.5; earlier systems skip it.
    @ViewBuilder
    func pencilShortcuts(
        onSwitchEraser: @escaping () -> Void,
        onSwitchPrevious: @escaping () -> Void,
        onShowPalette: @escaping () -> Void,
        onSqueeze: @escaping () -> Void
    ) -> some View {
        if #available(iOS 17.5, *) {
            modifier(PencilShortcuts(
                onSwitchEraser: onSwitchEraser,
                onSwitchPrevious: onSwitchPrevious,
                onShowPalette: onShowPalette,
                onSqueeze: onSqueeze
            ))
        } else {
            self
        }
    }
}

@available(iOS 17.5, *)
private struct PencilShortcuts: ViewModifier {
    let onSwitchEraser: () -> Void
    let onSwitchPrevious: () -> Void
    let onShowPalette: () -> Void
    let onSqueeze: () -> Void

    @Environment(\.preferredPencilDoubleTapAction) private var doubleTapAction
    @Environment(\.preferredPencilSqueezeAction) private var squeezeAction

    func body(content: Content) -> some View {
        content
            .onPencilDoubleTap { _ in
                perform(doubleTapAction)
            }
            .onPencilSqueeze { phase in
                if case .ended = phase, squeezeAction != .ignore {
                    onSqueeze()
                }
            }
    }

    private func perform(_ action: PencilPreferredAction) {
        switch action {
        case .switchEraser:
            onSwitchEraser()
        case .switchPrevious:
            onSwitchPrevious()
        case .showColorPalette, .showInkAttributes:
            onShowPalette()
        default:
            break
        }
    }
}

// MARK: - Shared styling

private struct FloatingGlassSurface: ViewModifier {
    let cornerRadius: CGFloat
    let interactive: Bool

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        if reduceTransparency {
            content
                .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .stroke(Color.primary.opacity(0.25), lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.12), radius: 12, y: 6)
        } else if #available(iOS 26.0, *) {
            content
                .glassEffect(
                    interactive ? .regular.interactive() : .regular,
                    in: .rect(cornerRadius: cornerRadius)
                )
        } else {
            content
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .stroke(.white.opacity(0.45), lineWidth: 1)
                }
                .shadow(color: .black.opacity(0.12), radius: 18, x: 0, y: 10)
        }
    }
}

extension View {
    func floatingGlassSurface(cornerRadius: CGFloat, interactive: Bool = false) -> some View {
        modifier(FloatingGlassSurface(cornerRadius: cornerRadius, interactive: interactive))
    }
}

extension ConfidenceLevel {
    var displayColor: Color {
        switch self {
        case .none:
            return .gray
        case .red:
            return Color(hex: "#E11D48")
        case .amber:
            return Color(hex: "#F59E0B")
        case .green:
            return Color(hex: "#22C55E")
        }
    }
}

extension Color {
    /// Zero-allocation UTF-8 hex parser (avoids CharacterSet/Scanner in 120Hz draw loops).
    static func hexComponents(_ hex: String) -> (red: Double, green: Double, blue: Double) {
        var value: UInt64 = 0
        for byte in hex.utf8 {
            let nibble: UInt64
            switch byte {
            case 0x30...0x39: nibble = UInt64(byte - 0x30)
            case 0x41...0x46: nibble = UInt64(byte - 0x41 + 10)
            case 0x61...0x66: nibble = UInt64(byte - 0x61 + 10)
            default: continue
            }
            value = (value << 4) | nibble
        }
        return (
            red: Double((value >> 16) & 0xff) / 255.0,
            green: Double((value >> 8) & 0xff) / 255.0,
            blue: Double(value & 0xff) / 255.0
        )
    }

    init(hex: String) {
        let c = Self.hexComponents(hex)
        self.init(red: c.red, green: c.green, blue: c.blue)
    }
}
