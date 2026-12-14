import XCTest
@testable import WhitePad_iPad

/// The teacher's picture behind the board, and "Next question" resetting confidence.
final class BoardPictureTests: XCTestCase {
    func testAPictureWithTheQuestionIsLoadedFromTheServer() async {
        await onMain {
            let hubClient = FakeHubClient()
            let loader = PictureLoaderSpy()
            let session = Self.makeSession(hubClient: hubClient, loader: loader)

            hubClient.onQuestionChanged?(QuestionChanged(question: "Label the cell", pictureId: "abc"))
            XCTAssertEqual(session.pictureId, "abc")
            await Self.waitUntil { session.picture != nil }

            XCTAssertEqual(session.picture, BoardPicture(id: "abc", data: Data([1, 2, 3])))
            XCTAssertEqual(loader.urls.map(\.absoluteString), ["http://localhost:5173/api/pictures/abc"])

            // The same picture again (e.g. the question text fixed) isn't fetched twice.
            hubClient.onQuestionChanged?(QuestionChanged(question: "Label the cell.", pictureId: "abc"))
            await Self.settle()
            XCTAssertEqual(loader.urls.count, 1)

            // Removed by the teacher.
            hubClient.onQuestionChanged?(QuestionChanged(question: nil, pictureId: nil))
            XCTAssertNil(session.pictureId)
            XCTAssertNil(session.picture)
        }
    }

    func testAPictureFromTheJoinResponseLoadsStraightAway() async {
        await onMain {
            let loader = PictureLoaderSpy()
            let session = StudentRoomSession(
                studentId: "student-1", displayName: "Oliver", joinLink: Self.joinLink, isLocked: false,
                currentQuestion: nil, hubClient: FakeHubClient(), pictureId: "xyz", loadPicture: loader.load
            )
            await Self.waitUntil { session.picture != nil }
            XCTAssertEqual(session.picture?.id, "xyz")
        }
    }

    func testAPictureThatFailedToLoadIsTriedAgainOnReconnect() async {
        await onMain {
            let hubClient = FakeHubClient()
            let loader = PictureLoaderSpy()
            loader.failuresLeft = 1
            let session = Self.makeSession(hubClient: hubClient, loader: loader)

            hubClient.onQuestionChanged?(QuestionChanged(question: nil, pictureId: "abc"))
            await Self.waitUntil { loader.urls.count == 1 }
            await Self.settle()
            XCTAssertNil(session.picture)

            session.applyPicture("abc", reload: true)
            await Self.waitUntil { session.picture != nil }
            XCTAssertEqual(loader.urls.count, 2)
        }
    }

    func testTheSameQuestionKeepsAnsweredButANewOneOrStartingFreshResetsIt() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient, loader: PictureLoaderSpy())
            hubClient.onQuestionChanged?(QuestionChanged(question: "What is 7 x 8?"))
            session.hasAnswered = true

            hubClient.onQuestionChanged?(QuestionChanged(question: "What is 7 x 8?"))
            XCTAssertTrue(session.hasAnswered)

            hubClient.onQuestionChanged?(QuestionChanged(question: "What is 7 x 9?"))
            XCTAssertFalse(session.hasAnswered)

            session.hasAnswered = true
            hubClient.onQuestionChanged?(QuestionChanged(question: "What is 7 x 9?", startFresh: true))
            XCTAssertFalse(session.hasAnswered)
        }
    }

    func testNextQuestionPutsThisStudentsConfidenceBackToNotSet() async {
        await onMain {
            let hubClient = FakeHubClient()
            let session = Self.makeSession(hubClient: hubClient, loader: PictureLoaderSpy())
            session.confidenceLevel = .red

            hubClient.onConfidenceChanged?(ConfidenceChanged(studentId: "someone-else", confidenceLevel: "none"))
            XCTAssertEqual(session.confidenceLevel, .red)

            hubClient.onConfidenceChanged?(ConfidenceChanged(studentId: "student-1", confidenceLevel: "none"))
            XCTAssertEqual(session.confidenceLevel, ConfidenceLevel.none)
        }
    }

    func testQuestionMessagesFromOlderServersHaveNoPicture() throws {
        let message = try JSONDecoder().decode(QuestionChanged.self, from: Data(#"{"question":"Q"}"#.utf8))
        XCTAssertNil(message.pictureId)
        let withPicture = try JSONDecoder().decode(QuestionChanged.self, from: Data(#"{"question":null,"pictureId":"abc"}"#.utf8))
        XCTAssertEqual(withPicture.pictureId, "abc")
    }

    func testInvalidPictureIdsAreRejectedWithoutFetching() async {
        await onMain {
            let hubClient = FakeHubClient()
            let loader = PictureLoaderSpy()
            let session = Self.makeSession(hubClient: hubClient, loader: loader)

            for bad in ["../health", "a/b", "abc?x=1", "abc#frag", "", String(repeating: "a", count: 129)] {
                hubClient.onQuestionChanged?(QuestionChanged(question: nil, pictureId: bad))
                await Self.settle()
                XCTAssertNil(session.pictureId, "Expected \(bad) to be rejected")
                XCTAssertNil(session.picture)
            }
            XCTAssertTrue(loader.urls.isEmpty)
        }
    }

    func testPictureResponseValidationEnforcesStatusTypeAndSize() throws {
        let url = URL(string: "https://whiteboard.mrhall.dev/api/pictures/abc")!
        let sample = Data([0xFF, 0xD8, 0xFF, 0xE0])

        let okJpeg = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "image/jpeg"])!
        XCTAssertEqual(try StudentRoomSession.validatedPictureData(sample, response: okJpeg), sample)

        let okPng = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "image/png; charset=binary"])!
        XCTAssertEqual(try StudentRoomSession.validatedPictureData(sample, response: okPng), sample)

        let notFound = HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: ["Content-Type": "image/jpeg"])!
        XCTAssertThrowsError(try StudentRoomSession.validatedPictureData(sample, response: notFound))

        let html = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/html"])!
        XCTAssertThrowsError(try StudentRoomSession.validatedPictureData(sample, response: html))

        XCTAssertThrowsError(try StudentRoomSession.validatedPictureData(Data(), response: okJpeg))

        let oversized = Data(repeating: 0, count: StudentRoomSession.maxPictureBytes + 1)
        XCTAssertThrowsError(try StudentRoomSession.validatedPictureData(oversized, response: okJpeg))
    }

    // MARK: Helpers

    @MainActor
    final class PictureLoaderSpy {
        var urls: [URL] = []
        var failuresLeft = 0

        func load(_ url: URL) async throws -> Data {
            urls.append(url)
            if failuresLeft > 0 {
                failuresLeft -= 1
                throw URLError(.notConnectedToInternet)
            }
            return Data([1, 2, 3])
        }
    }

    private static let joinLink = JoinLink(
        serverBaseURL: URL(string: "http://localhost:5173")!,
        roomId: "room-1",
        joinToken: "TOKEN",
        sourceURL: nil
    )

    @MainActor
    private static func makeSession(hubClient: FakeHubClient, loader: PictureLoaderSpy) -> StudentRoomSession {
        StudentRoomSession(
            studentId: "student-1", displayName: "Oliver", joinLink: joinLink, isLocked: false,
            currentQuestion: nil, hubClient: hubClient, studentSessionToken: "TOKEN-1", loadPicture: loader.load
        )
    }

    @MainActor
    private static func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<1_000 where !condition() {
            await Task.yield()
        }
    }

    @MainActor
    private static func settle() async {
        for _ in 0..<20 { await Task.yield() }
    }
}

final class BoardPictureLayoutTests: XCTestCase {
    func testPicturesFitThe4By3BoardCentredLikeTheWebApp() {
        let wide = BoardPicture.rect(imageWidth: 1600, imageHeight: 600, boardAspect: 4.0 / 3.0)
        XCTAssertEqual(wide.minX, 0)
        XCTAssertEqual(wide.width, 1)
        XCTAssertEqual(wide.height, (4.0 / 3.0) / (1600.0 / 600.0), accuracy: 1e-9)
        XCTAssertEqual(wide.minY, (1 - wide.height) / 2, accuracy: 1e-9)

        let tall = BoardPicture.rect(imageWidth: 600, imageHeight: 1200, boardAspect: 4.0 / 3.0)
        XCTAssertEqual(tall.minY, 0)
        XCTAssertEqual(tall.height, 1)
        XCTAssertEqual(tall.width, 0.5 / (4.0 / 3.0), accuracy: 1e-9)

        XCTAssertEqual(BoardPicture.rect(imageWidth: 800, imageHeight: 600, boardAspect: 4.0 / 3.0), CGRect(x: 0, y: 0, width: 1, height: 1))
        XCTAssertEqual(BoardPicture.rect(imageWidth: 0, imageHeight: 0, boardAspect: 4.0 / 3.0), CGRect(x: 0, y: 0, width: 1, height: 1))
    }

    func testPicturesFitBoardsOfAnyShapeWithoutStretching() {
        // A 4:3 picture on a portrait board: full width, centred up and down.
        let portrait = BoardPicture.rect(imageWidth: 800, imageHeight: 600, boardAspect: 0.75)
        XCTAssertEqual(portrait.width, 1)
        XCTAssertEqual(portrait.height, 0.75 / (800.0 / 600.0), accuracy: 1e-9)
        // On a newer iPad's wider board: full height, centred across.
        let wide = BoardPicture.rect(imageWidth: 800, imageHeight: 600, boardAspect: 1.44)
        XCTAssertEqual(wide.height, 1)
        XCTAssertEqual(wide.width, (4.0 / 3.0) / 1.44, accuracy: 1e-9)
    }

    func testCountdownsShowMinutesFromAMinute() {
        XCTAssertEqual(PensDownTime.format(9), "9")
        XCTAssertEqual(PensDownTime.format(59), "59")
        XCTAssertEqual(PensDownTime.format(60), "1:00")
        XCTAssertEqual(PensDownTime.format(125), "2:05")
        XCTAssertEqual(PensDownTime.format(300), "5:00")
    }
}
