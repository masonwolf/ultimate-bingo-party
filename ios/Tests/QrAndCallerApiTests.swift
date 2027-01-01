import XCTest
@testable import UltimateBingoParty

private final class CallerMockURLProtocol: URLProtocol {
    typealias Handler = (URLRequest) throws -> (HTTPURLResponse, Data)

    private static let lock = NSLock()
    private static var _handler: Handler?

    static func setHandler(_ handler: Handler?) {
        lock.lock()
        _handler = handler
        lock.unlock()
    }

    private static func getHandler() -> Handler? {
        lock.lock()
        defer { lock.unlock() }
        return _handler
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.getHandler() else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (response, data) = try handler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class QrAndCallerApiTests: XCTestCase {
    private var tokenStore: InMemoryTokenStore!
    private var config: AppConfig!
    private var client: BingoApiClient!

    override func setUp() {
        super.setUp()
        tokenStore = InMemoryTokenStore()
        tokenStore.saveToken("caller-tok")
        config = AppConfig(
            host: "stage.ultimatebingo.party",
            castAppId: "85CFF561",
            environment: "stage"
        )
        let urlConfig = URLSessionConfiguration.ephemeral
        urlConfig.protocolClasses = [CallerMockURLProtocol.self]
        let session = URLSession(configuration: urlConfig)
        client = BingoApiClient(
            tokenStore: tokenStore,
            config: config,
            session: session,
            deviceLabel: "iPad Test"
        )
    }

    override func tearDown() {
        CallerMockURLProtocol.setHandler(nil)
        client = nil
        tokenStore = nil
        config = nil
        super.tearDown()
    }

    private func respond(
        for request: URLRequest,
        status: Int = 200,
        json: String
    ) -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (response, Data(json.utf8))
    }

    private func readBodyJSON(_ request: URLRequest) -> [String: Any]? {
        if let body = request.httpBody {
            return try? JSONSerialization.jsonObject(with: body) as? [String: Any]
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        let bufferSize = 1024
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: bufferSize)
            if read > 0 {
                data.append(buffer, count: read)
            } else {
                break
            }
        }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    // MARK: - QrCodeGenerator

    #if canImport(UIKit) && canImport(CoreImage)
    func testQrCodeGenerator_EmptyReturnsNilAndValidUrlReturnsScaledImage() {
        XCTAssertNil(QrCodeGenerator.generate(from: ""))

        let image = QrCodeGenerator.generate(from: "https://stage.ultimatebingo.party/play/?code=BINGO", scale: 10)
        XCTAssertNotNil(image)
        if let image {
            XCTAssertGreaterThan(image.size.width, 100)
            XCTAssertGreaterThan(image.size.height, 100)
        }
    }
    #endif

    // MARK: - Phase 3 Caller Endpoints

    func testPublishSession() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/publish")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "session": {
                    "id": 22,
                    "code": "PARTY",
                    "libraryId": 10,
                    "roundNumber": 1,
                    "stateVersion": 1,
                    "drawnKeys": [],
                    "hasFreeSpace": true
                  }
                }
                """
            )
        }

        let session = try await client.publishSession(
            libraryId: 10,
            forceNewCode: true,
            cardPriceCents: 500,
            maxCardsPerPlayer: 3,
            showQrLobby: true,
            playAlongEnabled: true,
            autoDrawSeconds: 15,
            hasFreeSpace: true
        )

        XCTAssertEqual(session.code, "PARTY")
        XCTAssertEqual(session.libraryId, 10)
        XCTAssertEqual(capturedBody?["libraryId"] as? Int, 10)
        XCTAssertEqual(capturedBody?["forceNewCode"] as? Bool, true)
        XCTAssertEqual(capturedBody?["cardPriceCents"] as? Int, 500)
        XCTAssertEqual(capturedBody?["maxCardsPerPlayer"] as? Int, 3)
        XCTAssertEqual(capturedBody?["playAlongEnabled"] as? Bool, true)
        XCTAssertEqual(capturedBody?["autoDrawSeconds"] as? Int, 15)
    }

    func testPollSession() async throws {
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "GET")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/poll")
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "stateVersion": 4,
                  "libraryId": 10,
                  "libraryName": "Party Mix",
                  "roundNumber": 2,
                  "drawnKeys": ["1|apple", "2|banana"],
                  "drawnCount": 2,
                  "players": [
                    { "id": 1, "displayName": "Alice", "isHost": false, "cardCount": 2 }
                  ]
                }
                """
            )
        }

        let poll = try await client.pollSession(code: "PARTY")
        XCTAssertTrue(poll.ok)
        XCTAssertEqual(poll.stateVersion, 4)
        XCTAssertEqual(poll.roundNumber, 2)
        XCTAssertEqual(poll.drawnKeys, ["1|apple", "2|banana"])
        XCTAssertEqual(poll.players.count, 1)
        XCTAssertEqual(poll.players[0].displayName, "Alice")
    }

    func testDrawNext_SuccessAndConflict() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/draw")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                status: 200,
                json: """
                {
                  "ok": true,
                  "drawnKey": "7|cherry",
                  "sessionState": {
                    "stateVersion": 5,
                    "code": "PARTY",
                    "drawnKeys": ["7|cherry"],
                    "drawnCount": 1
                  }
                }
                """
            )
        }

        let okResp = try await client.drawNext(code: "PARTY", expectedVersion: 4, reason: "manual")
        XCTAssertTrue(okResp.ok)
        XCTAssertFalse(okResp.conflict)
        XCTAssertEqual(okResp.drawnKey, "7|cherry")
        XCTAssertEqual(okResp.sessionState?.stateVersion, 5)
        XCTAssertEqual(capturedBody?["expectedVersion"] as? Int, 4)
        XCTAssertEqual(capturedBody?["reason"] as? String, "manual")

        // HTTP 409 conflict
        CallerMockURLProtocol.setHandler { req in
            self.respond(
                for: req,
                status: 409,
                json: #"{"ok": false, "error": "Version conflict"}"#
            )
        }

        let conflictResp = try await client.drawNext(code: "PARTY", expectedVersion: 4, reason: "manual")
        XCTAssertFalse(conflictResp.ok)
        XCTAssertTrue(conflictResp.conflict)
        XCTAssertEqual(conflictResp.error, "Version conflict")
    }

    func testUndoLastDraw_SuccessAndConflict() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/undo")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                status: 200,
                json: """
                {
                  "ok": true,
                  "undoneKey": "7|cherry",
                  "sessionState": {
                    "stateVersion": 6,
                    "code": "PARTY",
                    "drawnKeys": [],
                    "drawnCount": 0
                  }
                }
                """
            )
        }

        let okResp = try await client.undoLastDraw(code: "PARTY", expectedVersion: 5)
        XCTAssertTrue(okResp.ok)
        XCTAssertFalse(okResp.conflict)
        XCTAssertEqual(okResp.undoneKey, "7|cherry")
        XCTAssertEqual(okResp.sessionState?.stateVersion, 6)
        XCTAssertEqual(capturedBody?["expectedVersion"] as? Int, 5)

        // HTTP 409 conflict
        CallerMockURLProtocol.setHandler { req in
            self.respond(
                for: req,
                status: 409,
                json: #"{"ok": false, "error": "Stale version"}"#
            )
        }

        let conflictResp = try await client.undoLastDraw(code: "PARTY", expectedVersion: 5)
        XCTAssertFalse(conflictResp.ok)
        XCTAssertTrue(conflictResp.conflict)
        XCTAssertEqual(conflictResp.error, "Stale version")
    }

    func testUpdateCallerState() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/caller-state")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "serverNowMs": 123456,
                  "sessionState": {
                    "stateVersion": 7,
                    "code": "PARTY"
                  }
                }
                """
            )
        }

        let resp = try await client.updateCallerState(
            code: "PARTY",
            patch: [
                "pauseOverlayVisible": .bool(true),
                "autoDrawSeconds": .int(20)
            ]
        )
        XCTAssertTrue(resp.ok)
        XCTAssertEqual(resp.sessionState?.stateVersion, 7)
        XCTAssertEqual(capturedBody?["pauseOverlayVisible"] as? Bool, true)
        XCTAssertEqual(capturedBody?["autoDrawSeconds"] as? Int, 20)
    }

    func testResolveClaim() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/claims/resolve")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "alreadyClaimed": false,
                  "serverNowMs": 999
                }
                """
            )
        }

        let resp = try await client.resolveClaim(
            code: "PARTY",
            claimId: 44,
            result: "bingo",
            winningSeed: 12345,
            winningDetail: "Row 1 (Across)",
            winningCards: [WinningCardPayload(seed: 12345, linesText: "Row 1 (Across)", cardNumber: 1)],
            supersedeRemaining: true
        )
        XCTAssertTrue(resp.ok)
        XCTAssertFalse(resp.alreadyClaimed)
        XCTAssertEqual(capturedBody?["claimId"] as? Int, 44)
        XCTAssertEqual(capturedBody?["result"] as? String, "bingo")
        XCTAssertEqual(capturedBody?["winningSeed"] as? Int, 12345)
        XCTAssertEqual(capturedBody?["supersedeRemaining"] as? Bool, true)
    }

    func testStartNewRound() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/new-round")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "session": {
                    "id": 22,
                    "code": "PARTY",
                    "libraryId": 10,
                    "roundNumber": 3,
                    "stateVersion": 10,
                    "drawnKeys": []
                  }
                }
                """
            )
        }

        let session = try await client.startNewRound(
            code: "PARTY",
            showQrLobby: false,
            playAlongEnabled: true,
            autoDrawSeconds: 12,
            libraryId: 10,
            hasFreeSpace: true,
            keepCards: true
        )
        XCTAssertEqual(session.roundNumber, 3)
        XCTAssertEqual(session.stateVersion, 10)
        XCTAssertEqual(capturedBody?["keepCards"] as? Bool, true)
        XCTAssertEqual(capturedBody?["showQrLobby"] as? Bool, false)
        XCTAssertEqual(capturedBody?["autoDrawSeconds"] as? Int, 12)
    }

    func testGetSessionLedger() async throws {
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "GET")
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/PARTY/ledger")
            return self.respond(
                for: req,
                json: """
                {
                  "code": "PARTY",
                  "started": true,
                  "drawnKeys": ["1|apple"],
                  "drawnCount": 1,
                  "issuedSeeds": {
                    "12345": { "source": "paper", "issuedAt": "2027-01-01T00:00:00Z" }
                  },
                  "seedCounts": { "paper": 1, "mobile": 0, "total": 1 }
                }
                """
            )
        }

        let ledger = try await client.getSessionLedger(code: "PARTY")
        XCTAssertEqual(ledger.code, "PARTY")
        XCTAssertTrue(ledger.started)
        XCTAssertEqual(ledger.drawnCount, 1)
        XCTAssertEqual(ledger.issuedSeeds["12345"]?.source, "paper")
        XCTAssertEqual(ledger.seedCounts.paper, 1)
    }

    func testSaveDisplaySettings() async throws {
        var capturedBody: [String: Any]?
        CallerMockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "PUT")
            XCTAssertEqual(req.url?.path, "/api/v1/settings/display")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "displaySettings": {
                    "theme": "light",
                    "imageFit": "cover",
                    "boardFontScale": 1.2,
                    "bingoMessage": "YAY!"
                  }
                }
                """
            )
        }

        let input = DisplaySettings(
            theme: "light",
            imageFit: "cover",
            boardFontScale: 1.2,
            bingoMessage: "YAY!"
        )
        let saved = try await client.saveDisplaySettings(input)
        XCTAssertEqual(saved.theme, "light")
        XCTAssertEqual(saved.imageFit, "cover")
        XCTAssertEqual(saved.bingoMessage, "YAY!")
        XCTAssertEqual(capturedBody?["theme"] as? String, "light")
        XCTAssertEqual(capturedBody?["bingoMessage"] as? String, "YAY!")
    }
}
