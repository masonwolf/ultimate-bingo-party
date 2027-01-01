import XCTest
@testable import UltimateBingoParty

private final class MockURLProtocol: URLProtocol {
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

final class BingoApiClientTests: XCTestCase {
    private var tokenStore: InMemoryTokenStore!
    private var config: AppConfig!
    private var client: BingoApiClient!

    override func setUp() {
        super.setUp()
        tokenStore = InMemoryTokenStore()
        config = AppConfig(
            host: "stage.ultimatebingo.party",
            castAppId: "85CFF561",
            environment: "stage"
        )
        let urlConfig = URLSessionConfiguration.ephemeral
        urlConfig.protocolClasses = [MockURLProtocol.self]
        let session = URLSession(configuration: urlConfig)
        client = BingoApiClient(
            tokenStore: tokenStore,
            config: config,
            session: session,
            deviceLabel: "iPad Test"
        )
    }

    override func tearDown() {
        MockURLProtocol.setHandler(nil)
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

    // MARK: - Auth Tests

    func testGetMe_AuthenticatedSendsBearerHeader() async throws {
        tokenStore.saveToken("tok-abc")
        var capturedAuth: String?
        var capturedPath: String?

        MockURLProtocol.setHandler { req in
            capturedAuth = req.value(forHTTPHeaderField: "Authorization")
            capturedPath = req.url?.path
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "authenticated": true,
                  "defaultCastAppId": "85CFF561",
                  "googleClientId": "gid-1",
                  "user": { "id": 7, "email": "host@example.com", "username": "host", "plan": "pro" }
                }
                """
            )
        }

        let me = try await client.getMe()
        XCTAssertEqual(capturedPath, "/api/v1/auth/me")
        XCTAssertEqual(capturedAuth, "Bearer tok-abc")
        XCTAssertTrue(me.authenticated)
        XCTAssertEqual(me.user?.username, "host")
        XCTAssertEqual(me.user?.isPro, true)
        XCTAssertEqual(me.defaultCastAppId, "85CFF561")
        XCTAssertEqual(me.googleClientId, "gid-1")
    }

    func testGetMe_Unauthenticated() async throws {
        MockURLProtocol.setHandler { req in
            XCTAssertNil(req.value(forHTTPHeaderField: "Authorization"))
            return self.respond(
                for: req,
                json: #"{"ok": true, "authenticated": false, "user": null}"#
            )
        }

        let me = try await client.getMe()
        XCTAssertFalse(me.authenticated)
        XCTAssertNil(me.user)
    }

    func testLogin_SavesTokenAndSendsDeviceName() async throws {
        var capturedBody: [String: Any]?
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.httpMethod, "POST")
            XCTAssertEqual(req.url?.path, "/api/v1/auth/token-login")
            XCTAssertNil(req.value(forHTTPHeaderField: "Authorization"))
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "token": "issued-token-1",
                  "user": { "id": 1, "email": "a@b.com", "username": "alice" }
                }
                """
            )
        }

        let (token, user) = try await client.login(login: "  alice  ", password: "secret")
        XCTAssertEqual(token, "issued-token-1")
        XCTAssertEqual(tokenStore.getToken(), "issued-token-1")
        XCTAssertEqual(user.username, "alice")
        XCTAssertEqual(capturedBody?["login"] as? String, "alice")
        XCTAssertEqual(capturedBody?["deviceName"] as? String, "iPad Test")
    }

    func testRegister_SavesTokenAndReturnsUser() async throws {
        var capturedBody: [String: Any]?
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/auth/register")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "token": "reg-tok-9",
                  "user": { "id": 9, "email": "new@b.com", "username": "newbie" }
                }
                """
            )
        }

        let user = try await client.register(
            email: "new@b.com",
            username: "newbie",
            password: "password123",
            marketingOptIn: true
        )
        XCTAssertEqual(user.id, 9)
        XCTAssertEqual(tokenStore.getToken(), "reg-tok-9")
        XCTAssertEqual(capturedBody?["issueToken"] as? Bool, true)
        XCTAssertEqual(capturedBody?["marketingOptIn"] as? Bool, true)
    }

    func testPlayAsGuest_TruncatesNameSavesGuestTokenAndMarksIsGuest() async throws {
        var capturedName: String?
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/auth/guest")
            capturedName = self.readBodyJSON(req)?["playerName"] as? String
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "token": "guest-tok-55",
                  "guestPlayerName": "VeryLongPlayerN",
                  "user": { "id": 55, "username": "guest_55" }
                }
                """
            )
        }

        let result = try await client.playAsGuest(playerName: "  VeryLongPlayerNameThatExceeds15  ")
        XCTAssertEqual(capturedName, "VeryLongPlayerN")
        XCTAssertEqual(result.guestPlayerName, "VeryLongPlayerN")
        XCTAssertTrue(result.user.isGuest)
        XCTAssertTrue(tokenStore.isGuestTokenActive)
        XCTAssertEqual(tokenStore.getToken(), "guest-tok-55")
    }

    func testRevokeCurrentToken_ClearsToken() async {
        tokenStore.saveToken("tok-to-revoke")
        var hitRevoke = false
        MockURLProtocol.setHandler { req in
            hitRevoke = (req.url?.path == "/api/v1/auth/token-revoke")
            return self.respond(for: req, json: #"{"ok": true}"#)
        }

        await client.revokeCurrentToken()
        XCTAssertTrue(hitRevoke)
        XCTAssertNil(tokenStore.getToken())
    }

    // MARK: - Libraries, Catalog, Sessions & Handoff

    func testListLibraries_ResilientDecodingWithMinimalFields() async throws {
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/libraries")
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "libraries": [
                    {
                      "id": 12,
                      "name": "Classic Pack",
                      "items": [
                        { "number": 1, "label": "Apple" }
                      ]
                    }
                  ]
                }
                """
            )
        }

        let libs = try await client.listLibraries()
        XCTAssertEqual(libs.count, 1)
        XCTAssertEqual(libs[0].id, 12)
        XCTAssertEqual(libs[0].name, "Classic Pack")
        XCTAssertTrue(libs[0].hasFreeSpace)
        XCTAssertEqual(libs[0].items.count, 1)
        XCTAssertEqual(libs[0].items[0].imageRef, "")
        XCTAssertNil(libs[0].items[0].column)
        XCTAssertEqual(libs[0].paperSeeds, [])
    }

    func testListCatalog_ReturnsPacks() async throws {
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/catalog")
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "packs": [
                    { "id": 3, "name": "Summer Fun", "itemCount": 30, "canImport": true }
                  ]
                }
                """
            )
        }

        let packs = try await client.listCatalog()
        XCTAssertEqual(packs.count, 1)
        XCTAssertEqual(packs[0].id, 3)
        XCTAssertEqual(packs[0].name, "Summer Fun")
        XCTAssertEqual(packs[0].itemCount, 30)
    }

    func testImportCatalogPack_PostsAndReturnsLibrary() async throws {
        var capturedBody: [String: Any]?
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/catalog/import")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: """
                {
                  "ok": true,
                  "library": { "id": 99, "name": "My Summer", "hasFreeSpace": false }
                }
                """
            )
        }

        let lib = try await client.importCatalogPack(packId: 3, name: "  My Summer  ", hasFreeSpace: false)
        XCTAssertEqual(lib.id, 99)
        XCTAssertEqual(lib.name, "My Summer")
        XCTAssertFalse(lib.hasFreeSpace)
        XCTAssertEqual(capturedBody?["packId"] as? Int, 3)
        XCTAssertEqual(capturedBody?["name"] as? String, "My Summer")
        XCTAssertEqual(capturedBody?["hasFreeSpace"] as? Bool, false)
    }

    func testListActiveSessionsAndEndSession() async throws {
        MockURLProtocol.setHandler { req in
            if req.url?.path == "/api/v1/sessions" {
                return self.respond(
                    for: req,
                    json: """
                    {
                      "ok": true,
                      "sessions": [
                        { "id": 4, "code": "ABCD", "libraryId": 12, "started": true, "drawnCount": 6 }
                      ]
                    }
                    """
                )
            }
            XCTAssertEqual(req.url?.path, "/api/v1/sessions/end")
            XCTAssertEqual(self.readBodyJSON(req)?["code"] as? String, "ABCD")
            return self.respond(for: req, json: #"{"ok": true}"#)
        }

        let sessions = try await client.listActiveSessions()
        XCTAssertEqual(sessions.count, 1)
        XCTAssertEqual(sessions[0].code, "ABCD")
        XCTAssertEqual(sessions[0].drawnCount, 6)

        try await client.endSession(code: "ABCD")
    }

    func testRequestWebHandoffUrl() async throws {
        var capturedBody: [String: Any]?
        MockURLProtocol.setHandler { req in
            XCTAssertEqual(req.url?.path, "/api/v1/auth/web-handoff")
            capturedBody = self.readBodyJSON(req)
            return self.respond(
                for: req,
                json: #"{"ok": true, "url": "https://stage.ultimatebingo.party/studio?handoff=123"}"#
            )
        }

        let url = try await client.requestWebHandoffUrl(libraryId: 12)
        XCTAssertEqual(url, "https://stage.ultimatebingo.party/studio?handoff=123")
        XCTAssertEqual(capturedBody?["libraryId"] as? Int, 12)
    }

    // MARK: - Error Envelope Parsing

    func testHttpErrorEnvelopes() async {
        for status in [401, 400, 500] {
            MockURLProtocol.setHandler { req in
                self.respond(
                    for: req,
                    status: status,
                    json: #"{"ok": false, "error": "Boom \#(status)"}"#
                )
            }

            do {
                _ = try await client.listLibraries()
                XCTFail("Expected ApiError for status \(status)")
            } catch let error as ApiError {
                XCTAssertEqual(error.statusCode, status)
                XCTAssertEqual(error.message, "Boom \(status)")
            } catch {
                XCTFail("Unexpected error type: \(error)")
            }
        }
    }

    // MARK: - resolveAssetUrl

    func testResolveAssetUrl() {
        XCTAssertEqual(client.resolveAssetUrl(""), "")
        XCTAssertEqual(
            client.resolveAssetUrl("https://cdn.example.com/img.png"),
            "https://cdn.example.com/img.png"
        )
        XCTAssertEqual(client.resolveAssetUrl("http://insecure.example.com/img.png"), "")
        XCTAssertEqual(
            client.resolveAssetUrl("/assets/live/pic.png"),
            "https://stage.ultimatebingo.party/assets/live/pic.png"
        )
        XCTAssertEqual(
            client.resolveAssetUrl("assets/curated/pic.png"),
            "https://stage.ultimatebingo.party/assets/curated/pic.png"
        )
    }
}
