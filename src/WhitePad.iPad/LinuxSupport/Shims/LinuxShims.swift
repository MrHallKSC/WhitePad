// Linux-only shims so the app's non-UI sources compile with SwiftPM on Linux
// (see Package.swift). Nothing here is part of the Xcode app build.
// On macOS the package gets Combine here (in the app, SwiftUI brings it in).
#if os(Linux)
// On Linux, URLSession and URLSessionWebSocketTask live in FoundationNetworking.
@_exported import FoundationNetworking

// Combine is Apple-only. The models only use ObservableObject/@Published so
// SwiftUI can observe them; tests read the plain values, so compile-only
// stand-ins are enough.
public protocol ObservableObject: AnyObject {}

@propertyWrapper
public struct Published<Value> {
    public var wrappedValue: Value

    public init(wrappedValue: Value) {
        self.wrappedValue = wrappedValue
    }
}

extension Published: Sendable where Value: Sendable {}
#else
@_exported import Combine
#endif
