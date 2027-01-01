import SwiftUI
import XCTest
#if canImport(UIKit)
import UIKit
#endif
@testable import UltimateBingoParty

// MARK: - Isolated URLProtocol & Test Doubles

private final class CoverageBoostURLProtocol: URLProtocol {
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

@MainActor
private final class BoostMockRenderer: AudienceDisplayRenderer {
    struct Call: Equatable {
        let kind: String
        let a: String?
        let b: String?
    }

    private(set) var calls: [Call] = []

    func showStandby(title: String, subtitle: String) {
        calls.append(Call(kind: "standby", a: title, b: subtitle))
    }

    func showGameDisplay(playBaseURL: String, gameCode: String) {
        calls.append(Call(kind: "game", a: playBaseURL, b: gameCode))
    }

    func reload() {
        calls.append(Call(kind: "reload", a: nil, b: nil))
    }

    func reset() {
        calls.removeAll()
    }
}

private final class BoostMockCastSender: CastMessageSending {
    var isConnected: Bool = true
    private(set) var sent: [(message: String, namespace: String)] = []

    func sendTextMessage(_ message: String, namespace: String) {
        sent.append((message, namespace))
    }

    func reset() {
        sent.removeAll()
    }

    func decodedEnvelopes() throws -> [(type: String, payload: [String: Any])] {
        try sent.map { entry in
            let data = try XCTUnwrap(entry.message.data(using: .utf8))
            let obj = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
            let type = try XCTUnwrap(obj["type"] as? String)
            let payload = try XCTUnwrap(obj["payload"] as? [String: Any])
            return (type, payload)
        }
    }
}

private final class BoostFakeApiService: BingoApiServicing {
    let config = AppConfig(
        host: "stage.ultimatebingo.party",
        castAppId: "85CFF561",
        environment: "stage"
    )

    var getMeResult: Result<AuthMeResult, Error> = .success(
        AuthMeResult(authenticated: false, user: nil, defaultCastAppId: "", googleClientId: "")
    )
    var loginResult: Result<(token: String, user: UserProfile), Error> = .failure(
        ApiError(statusCode: 401, message: "Invalid credentials")
    )
    var registerResult: Result<UserProfile, Error> = .failure(
        ApiError(statusCode: 400, message: "Registration failed")
    )
    var guestResult: Result<GuestLoginResult, Error> = .failure(
        ApiError(statusCode: 400, message: "Guest disabled")
    )
    var librariesResult: Result<[BingoLibrary], Error> = .success([])
    var catalogResult: Result<[CatalogPackSummary], Error> = .success([])
    var importResult: Result<BingoLibrary, Error> = .failure(
        ApiError(statusCode: 500, message: "Import failed")
    )
    var sessionsResult: Result<[GameSession], Error> = .success([])
    var pollResult: Result<SessionPollResult, Error> = .success(SessionPollResult(ok: true))
    var callerStateResult: Result<CallerStateResponseDto, Error> = .success(CallerStateResponseDto(ok: true))
    var endSessionError: Error?
    var handoffUrlResult: Result<String, Error> = .success("https://stage.ultimatebingo.party/studio")

    private(set) var endSessionCodes: [String] = []
    private(set) var callerStatePatches: [(code: String, patch: [String: JSONValue])] = []
    private(set) var refreshLibrariesCount = 0

    func getMe() async throws -> AuthMeResult { try getMeResult.get() }
    func login(login: String, password: String) async throws -> (token: String, user: UserProfile) {
        try loginResult.get()
    }
    func register(email: String, username: String, password: String, marketingOptIn: Bool) async throws -> UserProfile {
        try registerResult.get()
    }
    func playAsGuest(playerName: String) async throws -> GuestLoginResult {
        try guestResult.get()
    }
    func revokeCurrentToken() async {}
    func listLibraries() async throws -> [BingoLibrary] {
        refreshLibrariesCount += 1
        return try librariesResult.get()
    }
    func listCatalog() async throws -> [CatalogPackSummary] { try catalogResult.get() }
    func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary {
        try importResult.get()
    }
    func listActiveSessions() async throws -> [GameSession] { try sessionsResult.get() }
    func pollSession(code: String) async throws -> SessionPollResult { try pollResult.get() }
    func updateCallerState(code: String, patch: [String: JSONValue]) async throws -> CallerStateResponseDto {
        callerStatePatches.append((code, patch))
        return try callerStateResult.get()
    }
    func endSession(code: String) async throws {
        endSessionCodes.append(code)
        if let endSessionError { throw endSessionError }
    }
    func requestWebHandoffUrl(libraryId: Int?) async throws -> String { try handoffUrlResult.get() }
    func resolveAssetUrl(_ ref: String) -> String {
        let trimmed = ref.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        if trimmed.hasPrefix("https://") { return trimmed }
        return "\(config.playBaseURL)/\(trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/")))"
    }
}

// MARK: - Helpers

private func makeSampleLibrary(id: Int = 7, name: String = "Boost Library") -> BingoLibrary {
    let items = (1...25).map { num in
        BingoItem(number: num, label: "Item \(num)", column: ((num - 1) / 5) + 1, imageRef: "img/\(num).png")
    }
    return BingoLibrary(
        id: id,
        name: name,
        slug: "boost-library",
        hasFreeSpace: true,
        columns: LibraryColumns(
            labels: ["B", "I", "N", "G", "O"],
            fullNames: ["Bravo", "India", "November", "Golf", "Oscar"],
            colors: ["#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd"]
        ),
        items: items,
        paperSeeds: [1001, 1002],
        paperSeedMeta: [
            "1001": PaperSeedMeta(hasFreeSpace: false, batchLabel: "Batch A"),
            "1002": PaperSeedMeta(hasFreeSpace: true, batchLabel: "Batch B")
        ],
        paperBundles: [
            PaperBundleSummary(batchLabel: "Batch A", displayLabel: "Batch A", seedCount: 1, hasFreeSpace: false)
        ],
        paperSeedCount: 2,
        callReveal: CallRevealSettings(
            showColumn: true,
            waitToShowColumn: false,
            showLabel: true,
            waitToShowLabel: false,
            showNumber: false,
            includeCurrentInHistory: true
        )
    )
}

private func makeHTTPResponse(url: String, statusCode: Int) -> HTTPURLResponse {
    HTTPURLResponse(
        url: URL(string: url)!,
        statusCode: statusCode,
        httpVersion: nil,
        headerFields: ["Content-Type": "application/json"]
    )!
}

#if canImport(UIKit)
private func rgbaComponents(of color: Color) -> (r: CGFloat, g: CGFloat, b: CGFloat, a: CGFloat)? {
    var r: CGFloat = 0
    var g: CGFloat = 0
    var b: CGFloat = 0
    var a: CGFloat = 0
    guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else {
        return nil
    }
    return (r, g, b, a)
}
#endif

// MARK: - Tests

final class CoverageBoostTests: XCTestCase {

    override func tearDown() {
        CoverageBoostURLProtocol.setHandler(nil)
        super.tearDown()
    }

    private func makeIsolatedApiClient(tokenStore: InMemoryTokenStore = InMemoryTokenStore()) -> BingoApiClient {
        let config = AppConfig(
            host: "stage.ultimatebingo.party",
            castAppId: "85CFF561",
            environment: "stage"
        )
        let urlConfig = URLSessionConfiguration.ephemeral
        urlConfig.protocolClasses = [CoverageBoostURLProtocol.self]
        let session = URLSession(configuration: urlConfig)
        return BingoApiClient(
            tokenStore: tokenStore,
            config: config,
            session: session,
            deviceLabel: "BoostTestDevice"
        )
    }

    // MARK: 1. Theme & AppConfig

    func testColorHexAndContrastText() {
        let hex3 = Color(hex: "#f0a")
        let hex6 = Color(hex: "#3B82F6")
        let hex6NoHash = Color(hex: "3B82F6")
        let hex8 = Color(hex: "#803B82F6")
        let invalid = Color(hex: "not-hex")

        #if canImport(UIKit)
        let c3 = rgbaComponents(of: hex3)
        XCTAssertNotNil(c3)
        XCTAssertEqual(c3!.r, 1.0, accuracy: 0.01)
        XCTAssertEqual(c3!.g, 0.0, accuracy: 0.01)
        XCTAssertEqual(c3!.b, 0xAA / 255.0, accuracy: 0.01)
        XCTAssertEqual(c3!.a, 1.0, accuracy: 0.01)

        let c6 = rgbaComponents(of: hex6)
        let c6NoHash = rgbaComponents(of: hex6NoHash)
        XCTAssertNotNil(c6)
        XCTAssertNotNil(c6NoHash)
        XCTAssertEqual(c6!.r, 0x3B / 255.0, accuracy: 0.01)
        XCTAssertEqual(c6!.g, 0x82 / 255.0, accuracy: 0.01)
        XCTAssertEqual(c6!.b, 0xF6 / 255.0, accuracy: 0.01)
        XCTAssertEqual(c6!.a, 1.0, accuracy: 0.01)
        XCTAssertEqual(c6!.r, c6NoHash!.r, accuracy: 0.001)
        XCTAssertEqual(c6!.g, c6NoHash!.g, accuracy: 0.001)
        XCTAssertEqual(c6!.b, c6NoHash!.b, accuracy: 0.001)

        let c8 = rgbaComponents(of: hex8)
        XCTAssertNotNil(c8)
        XCTAssertEqual(c8!.a, 0x80 / 255.0, accuracy: 0.01)
        XCTAssertEqual(c8!.r, 0x3B / 255.0, accuracy: 0.01)
        XCTAssertEqual(c8!.g, 0x82 / 255.0, accuracy: 0.01)
        XCTAssertEqual(c8!.b, 0xF6 / 255.0, accuracy: 0.01)

        let cInv = rgbaComponents(of: invalid)
        XCTAssertNotNil(cInv)
        XCTAssertEqual(cInv!.r, 0.0, accuracy: 0.001)
        XCTAssertEqual(cInv!.g, 0.0, accuracy: 0.001)
        XCTAssertEqual(cInv!.b, 0.0, accuracy: 0.001)
        XCTAssertEqual(cInv!.a, 1.0, accuracy: 0.001)

        let darkSlate = rgbaComponents(of: Color(hex: "#0F172A"))!
        let nearWhite = rgbaComponents(of: Color(hex: "#F8FAFC"))!

        let onWhite = rgbaComponents(of: contrastTextColor(forHex: "#FFFFFF"))!
        let onYellow = rgbaComponents(of: contrastTextColor(forHex: "#fef08a"))!
        let onShortLight = rgbaComponents(of: contrastTextColor(forHex: "#fff"))!
        let onDark = rgbaComponents(of: contrastTextColor(forHex: "#0B1020"))!
        let onBlack = rgbaComponents(of: contrastTextColor(forHex: "#000000"))!
        let onShortDark = rgbaComponents(of: contrastTextColor(forHex: "#111"))!
        let onInvalid = rgbaComponents(of: contrastTextColor(forHex: "invalid"))!

        XCTAssertEqual(onWhite.r, darkSlate.r, accuracy: 0.01)
        XCTAssertEqual(onYellow.r, darkSlate.r, accuracy: 0.01)
        XCTAssertEqual(onShortLight.r, darkSlate.r, accuracy: 0.01)
        XCTAssertEqual(onDark.r, nearWhite.r, accuracy: 0.01)
        XCTAssertEqual(onBlack.r, nearWhite.r, accuracy: 0.01)
        XCTAssertEqual(onShortDark.r, nearWhite.r, accuracy: 0.01)
        XCTAssertEqual(onInvalid.r, darkSlate.r, accuracy: 0.01)
        #else
        XCTAssertEqual(contrastTextColor(forHex: "#FFFFFF"), Color(hex: "#0F172A"))
        XCTAssertEqual(contrastTextColor(forHex: "#000000"), Color(hex: "#F8FAFC"))
        XCTAssertEqual(contrastTextColor(forHex: "invalid"), Color(hex: "#0F172A"))
        #endif

        // Touch BingoColors constants
        XCTAssertNotEqual(BingoColors.bg, BingoColors.text)
        XCTAssertNotEqual(BingoColors.primary, BingoColors.danger)
    }

    func testAppConfigStageAndProd() {
        let stage = AppConfig(
            host: "  https://stage.ultimatebingo.party///  ",
            castAppId: "85CFF561",
            environment: "stage"
        )
        XCTAssertTrue(stage.isStage)
        XCTAssertFalse(stage.isProd)
        XCTAssertEqual(stage.environmentDisplayLabel, "Stage")
        XCTAssertEqual(stage.playBaseURL, "https://stage.ultimatebingo.party")
        XCTAssertEqual(stage.apiBaseURL, "https://stage.ultimatebingo.party/api/v1")

        let prod = AppConfig(
            host: "http://ultimatebingo.party/",
            castAppId: "PROD1234",
            environment: "PROD"
        )
        XCTAssertFalse(prod.isStage)
        XCTAssertTrue(prod.isProd)
        XCTAssertEqual(prod.environmentDisplayLabel, "Production")
        XCTAssertEqual(prod.playBaseURL, "https://ultimatebingo.party")
        XCTAssertEqual(prod.apiBaseURL, "https://ultimatebingo.party/api/v1")

        let current = AppConfig.current
        XCTAssertFalse(current.host.isEmpty)
        XCTAssertFalse(current.castAppId.isEmpty)
        XCTAssertFalse(current.castNamespace.isEmpty)
    }

    // MARK: 2. BingoModels

    func testJSONValueRoundTripAllCases() throws {
        let values: [JSONValue] = [
            .string("hello"),
            .int(42),
            .double(3.5),
            .bool(true),
            .bool(false),
            .object(["k": .string("v"), "n": .int(1)]),
            .array([.int(1), .string("two"), .null]),
            .null
        ]

        let encoder = JSONEncoder()
        let decoder = JSONDecoder()

        for original in values {
            let encoded = try encoder.encode(original)
            let decoded = try decoder.decode(JSONValue.self, from: encoded)
            XCTAssertEqual(decoded, original)
        }

        XCTAssertEqual(JSONValue.string("abc").stringValue, "abc")
        XCTAssertNil(JSONValue.int(1).stringValue)
        XCTAssertNil(JSONValue.double(1.5).stringValue)
        XCTAssertNil(JSONValue.bool(true).stringValue)
        XCTAssertNil(JSONValue.null.stringValue)
    }

    func testUserProfileIsProAndResilientDecoding() throws {
        let decoder = JSONDecoder()
        let emptyUser = try decoder.decode(UserProfile.self, from: Data("{}".utf8))
        XCTAssertEqual(emptyUser.id, 0)
        XCTAssertEqual(emptyUser.role, "user")
        XCTAssertEqual(emptyUser.plan, "free")
        XCTAssertFalse(emptyUser.isPro)

        let ownerUser = UserProfile(role: "owner", plan: "free")
        XCTAssertTrue(ownerUser.isPro)

        let proPlanUser = UserProfile(role: "user", plan: "pro")
        XCTAssertTrue(proPlanUser.isPro)

        let entitlementProUser = UserProfile(
            role: "user",
            plan: "free",
            entitlements: UserEntitlements(isPro: true)
        )
        XCTAssertTrue(entitlementProUser.isPro)

        let freeUser = UserProfile(
            role: "user",
            plan: "free",
            entitlements: UserEntitlements(isPro: false)
        )
        XCTAssertFalse(freeUser.isPro)

        let emptyEntitlements = try decoder.decode(UserEntitlements.self, from: Data("{}".utf8))
        XCTAssertFalse(emptyEntitlements.isPro)
        XCTAssertTrue(emptyEntitlements.showStudioAds)
    }

    func testBingoLibraryHelpersAndDefaultsFromEmptyJSON() throws {
        let decoder = JSONDecoder()
        let lib = makeSampleLibrary()
        XCTAssertEqual(lib.paperSeedHasFreeSpace(1001), false)
        XCTAssertEqual(lib.paperSeedHasFreeSpace(1002), true)
        XCTAssertNil(lib.paperSeedHasFreeSpace(9999))
        XCTAssertEqual(lib.paperSeedBatchLabel(1001), "Batch A")
        XCTAssertEqual(lib.paperSeedBatchLabel(9999), "")

        let seedMeta = try decoder.decode(PaperSeedMeta.self, from: Data("{}".utf8))
        XCTAssertTrue(seedMeta.hasFreeSpace)
        XCTAssertEqual(seedMeta.batchLabel, "")

        let bundle = try decoder.decode(PaperBundleSummary.self, from: Data("{}".utf8))
        XCTAssertEqual(bundle.displayLabel, "(Unlabeled Batch)")
        XCTAssertEqual(bundle.seedCount, 0)
        XCTAssertTrue(bundle.hasFreeSpace)

        let reveal = try decoder.decode(CallRevealSettings.self, from: Data("{}".utf8))
        XCTAssertTrue(reveal.showColumn)
        XCTAssertFalse(reveal.waitToShowColumn)
        XCTAssertTrue(reveal.showLabel)
        XCTAssertFalse(reveal.waitToShowLabel)
        XCTAssertFalse(reveal.showNumber)
        XCTAssertTrue(reveal.includeCurrentInHistory)

        let cols = try decoder.decode(LibraryColumns.self, from: Data("{}".utf8))
        XCTAssertEqual(cols.labels.count, 5)
        XCTAssertEqual(cols.fullNames.count, 5)
        XCTAssertEqual(cols.colors.count, 5)
    }

    func testRoundWinnerLinesText() {
        let objWinner = RoundWinner(claimId: 1, winningDetail: .object(["text": .string("Row 1")]))
        XCTAssertEqual(objWinner.linesText, "Row 1")

        let strWinner = RoundWinner(claimId: 2, winningDetail: .string("Diagonal"))
        XCTAssertEqual(strWinner.linesText, "Diagonal")

        let nullWinner = RoundWinner(claimId: 3, winningDetail: .null)
        XCTAssertEqual(nullWinner.linesText, "")

        let nilWinner = RoundWinner(claimId: 4, winningDetail: nil)
        XCTAssertEqual(nilWinner.linesText, "")
    }

    func testMinimalJSONResilientDecodingForDTOs() throws {
        let decoder = JSONDecoder()

        let ds = try decoder.decode(DisplaySettings.self, from: Data("{}".utf8))
        XCTAssertEqual(ds.theme, "dark")
        XCTAssertEqual(ds.bingoMessage, "BINGO")
        XCTAssertEqual(ds.maxCardsPerPlayer, 1)

        let cs = try decoder.decode(CallerStateDto.self, from: Data("{}".utf8))
        XCTAssertTrue(cs.showColumn)
        XCTAssertEqual(cs.autoDrawSeconds, 15)
        XCTAssertFalse(cs.pauseOverlayVisible)

        let authState = try decoder.decode(AuthoritativeSessionStateDto.self, from: Data("{}".utf8))
        XCTAssertEqual(authState.stateVersion, 1)
        XCTAssertEqual(authState.roundNumber, 1)
        XCTAssertTrue(authState.drawnKeys.isEmpty)

        let poll = try decoder.decode(SessionPollResult.self, from: Data("{}".utf8))
        XCTAssertFalse(poll.ok)
        XCTAssertTrue(poll.players.isEmpty)
        XCTAssertTrue(poll.pendingClaims.isEmpty)
        XCTAssertTrue(poll.roundWinners.isEmpty)

        let hostJoin = try decoder.decode(HostJoinResult.self, from: Data("{}".utf8))
        XCTAssertFalse(hostJoin.ok)
        XCTAssertEqual(hostJoin.playerToken, "")
        XCTAssertTrue(hostJoin.seeds.isEmpty)

        let claimSubmit = try decoder.decode(ClaimSubmitResult.self, from: Data(#"{"id": 99}"#.utf8))
        XCTAssertEqual(claimSubmit.id, 99)
        XCTAssertEqual(claimSubmit.status, "pending")
        XCTAssertEqual(claimSubmit.queuePosition, 1)

        let ledger = try decoder.decode(SessionLedger.self, from: Data("{}".utf8))
        XCTAssertEqual(ledger.code, "")
        XCTAssertFalse(ledger.started)
        XCTAssertEqual(ledger.seedCounts.total, 0)

        let pendingClaim = try decoder.decode(PendingBingoClaim.self, from: Data(#"{"id": 7}"#.utf8))
        XCTAssertEqual(pendingClaim.id, 7)
        XCTAssertEqual(pendingClaim.status, "pending")
        XCTAssertTrue(pendingClaim.seeds.isEmpty)

        let session = try decoder.decode(GameSession.self, from: Data(#"{"code":"ABC123","libraryId":5}"#.utf8))
        XCTAssertEqual(session.code, "ABC123")
        XCTAssertEqual(session.libraryId, 5)
        XCTAssertTrue(session.hasFreeSpace)
        XCTAssertEqual(session.roundNumber, 1)
        XCTAssertEqual(session.minDrawsForBingo, 4)

        let drawResp = try decoder.decode(DrawResponseDto.self, from: Data("{}".utf8))
        XCTAssertFalse(drawResp.ok)
        XCTAssertFalse(drawResp.conflict)

        let undoResp = try decoder.decode(UndoResponseDto.self, from: Data("{}".utf8))
        XCTAssertFalse(undoResp.ok)

        let csResp = try decoder.decode(CallerStateResponseDto.self, from: Data("{}".utf8))
        XCTAssertFalse(csResp.ok)

        let resolveResp = try decoder.decode(ResolveClaimResponseDto.self, from: Data("{}".utf8))
        XCTAssertFalse(resolveResp.ok)
        XCTAssertFalse(resolveResp.alreadyClaimed)

        let player = try decoder.decode(LobbyPlayer.self, from: Data(#"{"id": 3}"#.utf8))
        XCTAssertEqual(player.id, 3)
        XCTAssertEqual(player.displayName, "")

        let wc = try decoder.decode(WinningCardPayload.self, from: Data("{}".utf8))
        XCTAssertEqual(wc.cardNumber, 1)

        let postBingo = try decoder.decode(PostBingoWinnerState.self, from: Data("{}".utf8))
        XCTAssertEqual(postBingo.claimId, 0)
        XCTAssertEqual(postBingo.playerName, "")
    }

    // MARK: 3. ExternalDisplayManager & ExternalWebAudienceViewController

    @MainActor
    func testExternalDisplayManagerAttachDetachAndFallback() {
        let manager = ExternalDisplayManager()
        let renderer = BoostMockRenderer()

        // Attach while standby
        manager.attach(renderer: renderer)
        XCTAssertTrue(manager.isConnected)
        XCTAssertEqual(renderer.calls.count, 1)
        XCTAssertEqual(renderer.calls.first?.kind, "standby")

        // Blank code falls back to standby
        manager.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party/", gameCode: "   ")
        XCTAssertNil(manager.activeGameCode)
        XCTAssertEqual(renderer.calls.last?.kind, "standby")

        // Blank base URL falls back to standby
        manager.showGameDisplay(playBaseURL: "  ", gameCode: "ROOM1")
        XCTAssertNil(manager.activeGameCode)

        // Valid game display
        manager.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party///", gameCode: "ROOM1")
        XCTAssertEqual(manager.activeGameCode, "ROOM1")
        XCTAssertEqual(renderer.calls.last, .init(kind: "game", a: "https://stage.ultimatebingo.party", b: "ROOM1"))

        manager.reload()
        XCTAssertEqual(renderer.calls.last?.kind, "reload")

        // Detach and re-attach while game is active
        manager.detach()
        XCTAssertFalse(manager.isConnected)
        renderer.reset()

        manager.attach(renderer: renderer)
        XCTAssertTrue(manager.isConnected)
        XCTAssertEqual(renderer.calls, [.init(kind: "game", a: "https://stage.ultimatebingo.party", b: "ROOM1")])
    }

    #if canImport(UIKit) && canImport(WebKit)
    @MainActor
    func testExternalWebAudienceViewControllerLifecycle() {
        let vc = ExternalWebAudienceViewController()
        vc.loadViewIfNeeded()

        vc.showStandby(title: "Title <1>", subtitle: "Sub & \"2\"")
        // Second call hits dedupe branch cleanly
        vc.showStandby(title: "Title <1>", subtitle: "Sub & \"2\"")

        vc.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party", gameCode: "GAME1")
        // Same code hits dedupe branch
        vc.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party", gameCode: "GAME1")
        // New code hits reload/load branch
        vc.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party", gameCode: "GAME2")

        vc.reload()

        let html = ExternalWebAudienceViewController.standbyHTML(
            title: "Bingo & <Party>",
            subtitle: "Bob's \"Hall\""
        )
        XCTAssertTrue(html.contains("Bingo &amp; &lt;Party&gt;"))
        XCTAssertTrue(html.contains("Bob&#39;s &quot;Hall&quot;"))
    }
    #endif

    // MARK: 4. BingoCastManager

    @MainActor
    func testBingoCastManagerEnvelopesAndDisconnect() throws {
        let sender = BoostMockCastSender()
        let manager = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { "https://stage.ultimatebingo.party/\($0)" },
            getPlayBaseURL: { "https://stage.ultimatebingo.party" }
        )
        manager.messageSenderOverride = sender

        var observedTypes: [String] = []
        manager.onDisplayEnvelope = { type, _ in
            observedTypes.append(type)
        }

        manager.sendClaimVerifying(claimId: 55, playerName: "Alice", durationMs: 3200)
        manager.sendClaimFalseX(claimId: 55, playerName: "Alice", xFlashMs: 600, noBingoMs: 1800)
        manager.sendAutoDrawTimer(active: true, paused: false, durationSec: 20, remainingSec: 12)
        manager.sendPauseState(paused: true, showOverlay: true)
        manager.sendPauseState(
            paused: false,
            showOverlay: false,
            autoDrawTimer: AutoDrawTimerPayload(active: true, paused: false, durationSec: 20, remainingSec: 19)
        )
        manager.sendRoundSummary(
            roundNumber: 3,
            winners: [
                RoundWinnerDisplayItem(displayName: "Alice", winningSeed: 1001, linesText: "Row 1"),
                RoundWinnerDisplayItem(displayName: "Bob", winningSeed: 1002, linesText: "Diagonal")
            ],
            sessionEnded: true
        )
        manager.sendDisplaySettings(
            DisplaySettings(theme: "light", bingoMessage: "WIN!"),
            showColumn: false,
            waitToShowColumn: true,
            showLabel: true,
            waitToShowLabel: true,
            showNumber: true,
            includeCurrentInHistory: false
        )
        manager.sendStandby()
        manager.disconnect()

        let envelopes = try sender.decodedEnvelopes()
        XCTAssertEqual(
            envelopes.map(\.type),
            [
                "CLAIM_VERIFYING",
                "CLAIM_FALSE_X",
                "AUTO_DRAW_TIMER",
                "PAUSE_STATE",
                "PAUSE_STATE",
                "ROUND_SUMMARY",
                "DISPLAY_SETTINGS",
                "STANDBY",
                "EXIT"
            ]
        )
        // EXIT is intentionally excluded from onDisplayEnvelope
        XCTAssertFalse(observedTypes.contains("EXIT"))
        XCTAssertEqual(observedTypes.count, 8)

        XCTAssertEqual(envelopes[0].payload["claimId"] as? Int, 55)
        XCTAssertEqual(envelopes[0].payload["durationMs"] as? Int, 3200)
        XCTAssertEqual(envelopes[1].payload["xFlashMs"] as? Int, 600)
        XCTAssertEqual(envelopes[1].payload["noBingoMs"] as? Int, 1800)
        XCTAssertEqual(envelopes[2].payload["remainingSec"] as? Int, 12)
        XCTAssertNil(envelopes[3].payload["autoDrawTimer"])
        XCTAssertNotNil(envelopes[4].payload["autoDrawTimer"])
        XCTAssertEqual(envelopes[5].payload["sessionEnded"] as? Bool, true)
        XCTAssertEqual((envelopes[5].payload["winners"] as? [[String: Any]])?.count, 2)
        XCTAssertEqual(envelopes[6].payload["showColumn"] as? Bool, false)
        XCTAssertEqual(envelopes[6].payload["waitToShowColumn"] as? Bool, true)
        XCTAssertEqual(envelopes[6].payload["includeCurrentInHistory"] as? Bool, false)
        XCTAssertEqual(envelopes[7].payload["title"] as? String, "Ultimate Bingo Party")
        XCTAssertTrue(envelopes[8].payload.isEmpty)

        // CastButtonView struct initialization
        let btn = CastButtonView(tintColor: .blue)
        XCTAssertEqual(btn.tintColor, .blue)

        manager.destroy()
    }

    @MainActor
    func testBingoCastStaticPayloadHelpers() throws {
        let lib = makeSampleLibrary()
        let chunks = BingoCastManager.buildPreloadImageChunks(
            items: [
                BingoItem(number: 1, label: "A", imageRef: "img/a.png"),
                BingoItem(number: 2, label: "A dup", imageRef: "img/a.png"),
                BingoItem(number: 3, label: "Empty", imageRef: "  "),
                BingoItem(number: 4, label: "B", imageRef: "img/b.png"),
                BingoItem(number: 5, label: "C", imageRef: "img/c.png")
            ],
            resolveAssetUrl: { "https://stage.ultimatebingo.party/\($0)" },
            chunkSize: 2,
            maxImages: 3
        )
        XCTAssertEqual(chunks.count, 2)
        XCTAssertEqual(chunks[0].count, 2)
        XCTAssertEqual(chunks[1].count, 1)

        XCTAssertEqual(BingoCastManager.buildVerifyOverlayPayload(result: nil)["status"] as? String, "clear")

        let card = try BingoPrng.generateCardFromSeed(items: lib.items, seed: 1001, freeSpace: true)
        let unregResult = VerificationResult(
            seed: 1001,
            card: card,
            hasBingo: false,
            winningLines: [],
            totalMatched: 0,
            isRegistered: false,
            sourceLabel: nil
        )
        let unregPayload = BingoCastManager.buildVerifyOverlayPayload(result: unregResult)
        XCTAssertEqual(unregPayload["status"] as? String, "no-bingo")
        XCTAssertEqual(unregPayload["detailText"] as? String, "Card #1001 is not registered")

        let multiResult = VerificationResult(
            seed: 1001,
            card: card,
            hasBingo: true,
            winningLines: [
                WinningLine(name: "Row 1", type: "row", indices: [0, 1, 2, 3, 4]),
                WinningLine(name: "Col 1", type: "col", indices: [0, 5, 10, 15, 20])
            ],
            totalMatched: 9,
            isRegistered: true,
            sourceLabel: "Mobile"
        )
        let multiPayload = BingoCastManager.buildVerifyOverlayPayload(
            result: multiResult,
            playerName: "Alice",
            winningCards: [
                WinningCardDisplayItem(seed: 1001, linesText: "Row 1", cardNumber: 1),
                WinningCardDisplayItem(seed: 1002, linesText: "", cardNumber: 2)
            ]
        )
        XCTAssertEqual(multiPayload["status"] as? String, "bingo")
        XCTAssertEqual(multiPayload["linesText"] as? String, "Multiple")
        XCTAssertEqual(multiPayload["playerName"] as? String, "Alice")
        XCTAssertEqual(multiPayload["detailText"] as? String, "Card 1: Row 1 · Card 2")
    }

    // MARK: 5. BingoApiClient Edge Cases

    func testApiClientHostJoinLeaveClaimAndCallReveal() async throws {
        let client = makeIsolatedApiClient()
        var recordedPaths: [String] = []

        CoverageBoostURLProtocol.setHandler { request in
            let url = request.url!.absoluteString
            recordedPaths.append(request.url!.path)

            if url.hasSuffix("/sessions/ROOM1/host-join") {
                let json = #"{"ok":true,"playerToken":"ptok_1","playerId":12,"displayName":"Host","roundNumber":2,"seeds":[101,102],"wonSeeds":[101]}"#
                return (makeHTTPResponse(url: url, statusCode: 200), Data(json.utf8))
            } else if url.hasSuffix("/play/leave") {
                return (makeHTTPResponse(url: url, statusCode: 200), Data(#"{"ok":true}"#.utf8))
            } else if url.hasSuffix("/play/claim-bingo") {
                let json = #"{"ok":true,"claim":{"id":77,"status":"pending","drawnCountAtClaim":10,"queuePosition":1}}"#
                return (makeHTTPResponse(url: url, statusCode: 200), Data(json.utf8))
            } else if url.hasSuffix("/libraries/call-reveal") {
                let json = #"{"ok":true,"callReveal":{"showColumn":false,"waitToShowColumn":true,"showLabel":true,"waitToShowLabel":false,"showNumber":true,"includeCurrentInHistory":false}}"#
                return (makeHTTPResponse(url: url, statusCode: 200), Data(json.utf8))
            }
            return (makeHTTPResponse(url: url, statusCode: 404), Data())
        }

        let join = try await client.hostJoinSession(code: "ROOM1", displayName: "Host", playerToken: "old")
        XCTAssertTrue(join.ok)
        XCTAssertEqual(join.playerToken, "ptok_1")
        XCTAssertEqual(join.seeds, [101, 102])
        XCTAssertEqual(join.wonSeeds, [101])

        try await client.leaveSession(code: "ROOM1", playerToken: "ptok_1")

        let claim = try await client.submitBingoClaim(code: "ROOM1", playerToken: "ptok_1")
        XCTAssertEqual(claim.id, 77)
        XCTAssertEqual(claim.drawnCountAtClaim, 10)

        let revealInput = CallRevealSettings(
            showColumn: false,
            waitToShowColumn: true,
            showLabel: true,
            waitToShowLabel: false,
            showNumber: true,
            includeCurrentInHistory: false
        )
        let revealOut = try await client.updateLibraryCallReveal(libraryId: 7, callReveal: revealInput)
        XCTAssertEqual(revealOut, revealInput)

        XCTAssertEqual(
            recordedPaths,
            [
                "/api/v1/sessions/ROOM1/host-join",
                "/api/v1/play/leave",
                "/api/v1/play/claim-bingo",
                "/api/v1/libraries/call-reveal"
            ]
        )
    }

    func testApiClientErrorAndMissingPayloadHandling() async {
        let client = makeIsolatedApiClient()

        // 503 with empty body
        CoverageBoostURLProtocol.setHandler { req in
            (makeHTTPResponse(url: req.url!.absoluteString, statusCode: 503), Data())
        }
        do {
            _ = try await client.listLibraries()
            XCTFail("Expected 503 ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 503)
            XCTAssertEqual(err.message, "Request failed (HTTP 503)")
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // 400 with JSON error message
        CoverageBoostURLProtocol.setHandler { req in
            (makeHTTPResponse(url: req.url!.absoluteString, statusCode: 400), Data(#"{"ok":false,"error":"Bad room code"}"#.utf8))
        }
        do {
            _ = try await client.listActiveSessions()
            XCTFail("Expected 400 ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 400)
            XCTAssertEqual(err.message, "Bad room code")
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // 200 missing library on importCatalogPack
        CoverageBoostURLProtocol.setHandler { req in
            (makeHTTPResponse(url: req.url!.absoluteString, statusCode: 200), Data(#"{"ok":true}"#.utf8))
        }
        do {
            _ = try await client.importCatalogPack(packId: 1, name: "Pack", hasFreeSpace: true)
            XCTFail("Expected missing library ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 500)
            XCTAssertEqual(err.message, "Server did not return imported library.")
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // 200 empty url on requestWebHandoffUrl
        CoverageBoostURLProtocol.setHandler { req in
            (makeHTTPResponse(url: req.url!.absoluteString, statusCode: 200), Data(#"{"ok":true,"url":"   "}"#.utf8))
        }
        do {
            _ = try await client.requestWebHandoffUrl(libraryId: 1)
            XCTFail("Expected empty url ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 500)
            XCTAssertEqual(err.message, "Server did not return a Studio handoff link.")
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // 200 empty token on login
        CoverageBoostURLProtocol.setHandler { req in
            (makeHTTPResponse(url: req.url!.absoluteString, statusCode: 200), Data(#"{"ok":true,"token":""}"#.utf8))
        }
        do {
            _ = try await client.login(login: "a@b.com", password: "pw")
            XCTFail("Expected empty token ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 500)
            XCTAssertEqual(err.message, "Invalid login response from server.")
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // Network error
        CoverageBoostURLProtocol.setHandler { _ in
            throw URLError(.notConnectedToInternet)
        }
        do {
            _ = try await client.listCatalog()
            XCTFail("Expected network ApiError")
        } catch let err as ApiError {
            XCTAssertEqual(err.statusCode, 0)
            XCTAssertTrue(err.message.hasPrefix("Network error:"))
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        // resolveAssetUrl branches
        XCTAssertEqual(client.resolveAssetUrl(""), "")
        XCTAssertEqual(client.resolveAssetUrl("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png")
        XCTAssertEqual(client.resolveAssetUrl("http://insecure.example.com/a.png"), "")
        XCTAssertEqual(client.resolveAssetUrl("/images/x.png"), "https://stage.ultimatebingo.party/images/x.png")
    }

    // MARK: 6. AppViewModel Remaining Branches

    @MainActor
    func testAppViewModelRegisterResumeEndAndStudioURL() async {
        let api = BoostFakeApiService()
        let tokenStore = InMemoryTokenStore()
        let vm = AppViewModel(api: api, tokenStore: tokenStore, autoBootstrap: false)
        let lib = makeSampleLibrary(id: 10, name: "Party")
        let sess = GameSession(code: "XYZ1", libraryId: 10, libraryName: "Party")

        // Blank validation
        await vm.register(email: " ", username: "user", password: "secret")
        XCTAssertEqual(vm.errorMessage, "Complete all required fields to create an account.")
        vm.clearError()
        XCTAssertNil(vm.errorMessage)

        // Register success
        let newUser = UserProfile(id: 5, email: "u@example.com", username: "newbie")
        api.registerResult = .success(newUser)
        api.librariesResult = .success([lib])
        api.sessionsResult = .success([sess])
        await vm.register(email: "u@example.com", username: "newbie", password: "secret", marketingOptIn: true)
        XCTAssertEqual(vm.user, newUser)
        XCTAssertEqual(vm.screen, .libraries)
        XCTAssertEqual(vm.libraries, [lib])

        // Register failure
        api.registerResult = .failure(ApiError(statusCode: 409, message: "Email taken"))
        await vm.register(email: "u@example.com", username: "newbie", password: "secret")
        XCTAssertEqual(vm.errorMessage, "Email taken")
        vm.clearError()

        // resumeSession found
        vm.resumeSession(sess)
        XCTAssertEqual(vm.screen, .caller)
        XCTAssertEqual(vm.selectedLibrary, lib)
        XCTAssertEqual(vm.activeSession?.code, "XYZ1")

        // backToLibraries
        vm.backToLibraries()
        XCTAssertEqual(vm.screen, .libraries)
        XCTAssertNil(vm.selectedLibrary)
        XCTAssertNil(vm.activeSession)

        // resumeSession not found toast
        let orphan = GameSession(code: "MISSING", libraryId: 999)
        vm.resumeSession(orphan)
        XCTAssertEqual(vm.statusToast, "Library for session MISSING is not available.")
        vm.clearToast()
        XCTAssertNil(vm.statusToast)

        // endSession success
        vm.activeSession = sess
        await vm.endSession(code: "XYZ1")
        XCTAssertEqual(api.endSessionCodes, ["XYZ1"])
        XCTAssertNil(vm.activeSession)
        XCTAssertEqual(vm.statusToast, "Ended session XYZ1")
        vm.clearToast()

        // requestStudioURL valid
        api.handoffUrlResult = .success("https://stage.ultimatebingo.party/studio?lib=10")
        let validUrl = await vm.requestStudioURL(libraryId: 10)
        XCTAssertEqual(validUrl?.absoluteString, "https://stage.ultimatebingo.party/studio?lib=10")

        // requestStudioURL invalid URL
        api.handoffUrlResult = .success("")
        let invalidUrl = await vm.requestStudioURL(libraryId: 10)
        XCTAssertNil(invalidUrl)
        XCTAssertEqual(vm.errorMessage, "Invalid Studio URL returned by server.")
        vm.clearError()

        // requestStudioURL error
        api.handoffUrlResult = .failure(ApiError(statusCode: 500, message: "Server down"))
        let errUrl = await vm.requestStudioURL(libraryId: 10)
        XCTAssertNil(errUrl)
        XCTAssertEqual(vm.errorMessage, "Server down")
        vm.clearError()

        // endSession 401 signs out cleanly
        tokenStore.saveToken("tok_abc")
        api.endSessionError = ApiError(statusCode: 401, message: "Unauthorized")
        await vm.endSession(code: "XYZ1")
        XCTAssertEqual(vm.screen, .auth)
        XCTAssertNil(vm.user)
        XCTAssertNil(tokenStore.getToken())
        XCTAssertEqual(vm.errorMessage, "Session expired. Please sign in again.")
    }

    // MARK: 7. LiveCallerViewModel Remaining Branches

    @MainActor
    func testLiveCallerAutoDrawControlsResetAndHelpers() async throws {
        let api = BoostFakeApiService()
        let tokenStore = InMemoryTokenStore()
        let castSender = BoostMockCastSender()
        let cast = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { api.resolveAssetUrl($0) },
            getPlayBaseURL: { api.config.playBaseURL }
        )
        cast.messageSenderOverride = castSender
        let airPlay = ExternalDisplayManager()
        let renderer = BoostMockRenderer()
        airPlay.attach(renderer: renderer)
        let coordinator = AudienceDisplayCoordinator(externalDisplay: airPlay, castManager: cast)

        let vm = LiveCallerViewModel(api: api, tokenStore: tokenStore, displayCoordinator: coordinator)
        defer {
            vm.detach()
            airPlay.detach()
            cast.destroy()
        }

        let lib = makeSampleLibrary(id: 21, name: "Caller Boost")
        let sess = GameSession(code: "LIVE7", libraryId: 21, libraryName: "Caller Boost", roundNumber: 1, stateVersion: 1)
        vm.attach(library: lib, session: sess, user: UserProfile(id: 1, username: "Host"))
        castSender.reset()

        // setAutoDrawSeconds clamping below 3 and above 180
        vm.setAutoDrawSeconds(1)
        XCTAssertEqual(vm.autoDrawSeconds, 3)
        XCTAssertEqual(vm.autoDrawRemainingSec, 3)

        vm.setAutoDrawSeconds(999)
        XCTAssertEqual(vm.autoDrawSeconds, 180)
        XCTAssertEqual(vm.autoDrawRemainingSec, 180)

        // setTimedDrawsEnabled on & off
        vm.setTimedDrawsEnabled(true)
        XCTAssertTrue(vm.timedDrawsEnabled)
        vm.setTimedDrawsEnabled(false)
        XCTAssertFalse(vm.timedDrawsEnabled)
        XCTAssertFalse(vm.autoDrawRunning)

        // toggleAutoDrawPlayPause start then pause
        vm.toggleAutoDrawPlayPause()
        XCTAssertTrue(vm.timedDrawsEnabled)
        XCTAssertTrue(vm.autoDrawRunning)
        XCTAssertFalse(vm.gamePaused)

        vm.toggleAutoDrawPlayPause()
        XCTAssertFalse(vm.autoDrawRunning)
        XCTAssertTrue(vm.gamePaused)

        // resetLocalGame
        vm.drawnKeys = ["1", "2"]
        vm.roundSummaryMode = true
        await vm.resetLocalGame()
        XCTAssertTrue(vm.drawnKeys.isEmpty)
        XCTAssertFalse(vm.roundSummaryMode)
        XCTAssertEqual(vm.statusToast, "Draws reset")
        vm.clearToast()
        XCTAssertNil(vm.statusToast)

        // setShowQrLobby / setSessionHasFreeSpace / buildJoinUrl / resolveAssetUrl / clearError
        vm.setShowQrLobby(false)
        XCTAssertFalse(vm.showQrLobby)
        vm.setSessionHasFreeSpace(false)
        XCTAssertFalse(vm.sessionHasFreeSpace)
        XCTAssertEqual(vm.buildJoinUrl(), "https://stage.ultimatebingo.party/play/?code=LIVE7")
        XCTAssertEqual(vm.resolveAssetUrl("img/1.png"), "https://stage.ultimatebingo.party/img/1.png")
        vm.errorMessage = "Oops"
        vm.clearError()
        XCTAssertNil(vm.errorMessage)

        // keepPlayingAfterBingo & endRoundWithTrophy
        vm.postBingoWinner = PostBingoWinnerState(claimId: 1, playerName: "Alice", winningSeed: 1001, linesText: "Row 1")
        vm.roundSummaryMode = true
        vm.activeClaimBanner = "BINGO!"
        await vm.keepPlayingAfterBingo()
        XCTAssertNil(vm.postBingoWinner)
        XCTAssertNil(vm.activeClaimBanner)
        XCTAssertFalse(vm.roundSummaryMode)

        vm.roundWinners = [
            RoundWinner(claimId: 1, playerId: 2, displayName: "Alice", winningSeed: 1001, winningDetail: .string("Row 1"))
        ]
        castSender.reset()
        await vm.endRoundWithTrophy()
        XCTAssertTrue(vm.roundSummaryMode)
        let summaryEnvelopes = try castSender.decodedEnvelopes()
        XCTAssertTrue(summaryEnvelopes.contains(where: { $0.type == "ROUND_SUMMARY" }))

        // pollSessionOnce updates players, roundNumber, callReveal, and drawnKeys triggering DRAW_UPDATE
        castSender.reset()
        api.pollResult = .success(
            SessionPollResult(
                ok: true,
                stateVersion: 5,
                libraryId: 21,
                libraryName: "Caller Boost",
                hasFreeSpace: true,
                roundNumber: 3,
                drawnKeys: ["1", "2", "3"],
                drawnCount: 3,
                showQrLobby: true,
                callerState: CallerStateDto(
                    showColumn: false,
                    waitToShowColumn: true,
                    showLabel: true,
                    waitToShowLabel: false,
                    showNumber: true,
                    includeCurrentInHistory: false,
                    showQrLobby: true,
                    timedDrawsEnabled: true,
                    autoDrawSeconds: 25
                ),
                players: [LobbyPlayer(id: 10, displayName: "Taylor", isHost: false, cardCount: 2)]
            )
        )
        await vm.pollSessionOnce()
        XCTAssertEqual(vm.roundNumber, 3)
        XCTAssertEqual(vm.stateVersion, 5)
        XCTAssertEqual(vm.lobbyPlayers.count, 1)
        XCTAssertEqual(vm.lobbyPlayers.first?.displayName, "Taylor")
        XCTAssertEqual(vm.drawnKeys, ["1", "2", "3"])
        XCTAssertFalse(vm.showCallColumn)
        XCTAssertTrue(vm.waitToShowCallColumn)
        XCTAssertTrue(vm.showCallNumber)
        XCTAssertFalse(vm.includeCurrentInHistory)
        XCTAssertEqual(vm.autoDrawSeconds, 25)

        let pollEnvelopes = try castSender.decodedEnvelopes()
        XCTAssertTrue(pollEnvelopes.contains(where: { $0.type == "DRAW_UPDATE" }))
    }
}
