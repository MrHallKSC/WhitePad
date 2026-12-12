import XCTest

// swift-corelibs-xctest (Linux) aborts when it discovers test methods of a
// @MainActor test class ("Could not cast value of type ... @MainActor () throws -> ()").
// So test classes stay nonisolated and run each test body on the main actor instead.
// XCTest runs synchronous tests on the main thread on every platform.
extension XCTestCase {
    func onMainSync(_ body: @MainActor () throws -> Void) rethrows {
        try MainActor.assumeIsolated(body)
    }

    func onMain(_ body: @MainActor () async throws -> Void) async rethrows {
        try await body()
    }
}
