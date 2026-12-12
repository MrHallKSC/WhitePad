// Linux-only stand-in for Apple's CoreGraphics module (see Package.swift).
// swift-corelibs-foundation defines CGFloat, CGPoint, CGSize and CGRect, so
// re-exporting Foundation is enough for `import CoreGraphics` to compile.
@_exported import Foundation
