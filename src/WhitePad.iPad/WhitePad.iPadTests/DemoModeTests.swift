import XCTest
@testable import WhitePad_iPad

final class DemoModeTests: XCTestCase {
    func testOnlyOpensADemoBoardWhenAsked() {
        XCTAssertNil(DemoScene.fromEnvironment([:]))
        XCTAssertNil(DemoScene.fromEnvironment(["WHITEPAD_DEMO": "nonsense"]))
        XCTAssertEqual(DemoScene.fromEnvironment(["WHITEPAD_DEMO": "left-handed"]), .leftHanded)
        XCTAssertEqual(DemoScene.fromEnvironment(["WHITEPAD_DEMO": "board"]), .board)
        XCTAssertEqual(DemoScene.fromEnvironment(["WHITEPAD_DEMO": "join-name"]), .joinName)
    }

    func testDemoSessionNeedsNoServer() {
        onMainSync {
            let session = DemoBoard.session(for: .question)
            XCTAssertEqual(session.displayName, "Ada")
            XCTAssertNotNil(session.currentQuestion)
            XCTAssertFalse(session.isLocked)
            XCTAssertTrue(DemoBoard.session(for: .locked).isLocked)
        }
    }

    func testJoinScenesOpenTheJoinScreens() {
        onMainSync {
            guard case .idle = AppRouter(demoScene: nil).phase else { return XCTFail("No scene: the first join screen") }
            guard case .idle = AppRouter(demoScene: .join).phase else { return XCTFail("join: the first join screen") }
            guard case .resolvingJoinLink(let link) = AppRouter(demoScene: .joinName).phase else {
                return XCTFail("join-name: the name screen")
            }
            XCTAssertEqual(link, DemoScene.joinLink)
            guard case .joined = AppRouter(demoScene: .board).phase else {
                return XCTFail("The board scene should open a board")
            }
        }
    }

    func testDemoBoardHasSomethingOnIt() {
        let strokes = DemoBoard.strokes(paperColor: .yellow)
        XCTAssertFalse(strokes.isEmpty)
        XCTAssertTrue(strokes.allSatisfy { stroke in
            stroke.points.allSatisfy { (0...1).contains($0.x) && (0...1).contains($0.y) }
        })
        XCTAssertEqual(DemoBoard.shapes(background: .squares, paperColor: .yellow).first?.paperColor, .yellow)
    }
}

final class PaperColorTests: XCTestCase {
    func testSameColoursInTheSameOrderAsTheWebApp() {
        XCTAssertEqual(
            PaperColor.allCases.map(\.rawValue),
            ["white", "buff", "yellow", "blue", "green", "pink", "lilac", "grey"]
        )
        XCTAssertEqual(PaperColor.buff.hex, "#F4E4BC")
        XCTAssertEqual(PaperColor.blue.hex, "#DCEBFA")
    }

    func testLinesAndDotsAreDarkerThanThePaper() {
        func lightness(_ hex: String) -> Int {
            let value = Int(hex.dropFirst(), radix: 16) ?? 0
            return (value >> 16 & 0xff) + (value >> 8 & 0xff) + (value & 0xff)
        }
        for paper in PaperColor.allCases {
            XCTAssertLessThan(lightness(paper.lineHex), lightness(paper.hex), paper.label)
            XCTAssertLessThan(lightness(paper.dotHex), lightness(paper.lineHex), paper.label)
        }
    }

    func testAnUnknownPaperColourFromTheWireFailsToDecodeRatherThanCrashing() {
        let json = Data(#""tartan""#.utf8)
        XCTAssertThrowsError(try JSONDecoder().decode(PaperColor.self, from: json))
    }
}
