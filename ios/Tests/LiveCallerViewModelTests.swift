import XCTest
@testable import SpotlightBingo

@MainActor
private final class MockCallerRenderer: AudienceDisplayRenderer {
    struct Call: Equatable {
        let kind: String
        let baseUrl: String?
        let gameCode: String?
    }

    private(set) var calls: [Call] = []

    func showStandby(title: String, subtitle: String) {
        calls.append(Call(kind: "standby", baseUrl: title, gameCode: subtitle))
    }

    func showGameDisplay(playBaseURL: String, gameCode: String) {
        calls.append(Call(kind: "game", baseUrl: playBaseURL, gameCode: gameCode))
    }

    func reload() {
        calls.append(Call(kind: "reload", baseUrl: nil, gameCode: nil))
    }
}

private final class MockCallerCastSender: CastMessageSending {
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

private final class MockLiveCallerApiService: BingoApiServicing {
    let config = AppConfig(
        host: "stage.spotlightbingo.com",
        castAppId: "85CFF561",
        environment: "stage"
    )

    var publishResult: Result<GameSession, Error> = .failure(ApiError(statusCode: 500, message: "Not stubbed"))
    var pollResult: Result<SessionPollResult, Error> = .success(SessionPollResult(ok: true))
    var drawResult: Result<DrawResponseDto, Error> = .failure(ApiError(statusCode: 500, message: "Not stubbed"))
    var undoResult: Result<UndoResponseDto, Error> = .failure(ApiError(statusCode: 500, message: "Not stubbed"))
    var startNewRoundResult: Result<GameSession, Error> = .failure(ApiError(statusCode: 500, message: "Not stubbed"))
    var hostJoinResult: Result<HostJoinResult, Error> = .failure(ApiError(statusCode: 500, message: "Not stubbed"))
    var claimSubmitResult: Result<ClaimSubmitResult, Error> = .success(ClaimSubmitResult(id: 1))
    var resolveClaimResult: Result<ResolveClaimResponseDto, Error> = .success(ResolveClaimResponseDto(ok: true))
    var callerStateResult: Result<CallerStateResponseDto, Error> = .success(CallerStateResponseDto(ok: true))
    var callRevealResult: Result<CallRevealSettings, Error>?
    var displaySettingsResult: Result<DisplaySettings, Error>?
    var ledgerResult: Result<SessionLedger, Error> = .success(SessionLedger(code: "ABCD"))
    var endSessionError: Error?

    private(set) var publishCalls: [(libraryId: Int, forceNewCode: Bool, drawnKeys: [String])] = []
    private(set) var pollCodes: [String] = []
    private(set) var drawCalls: [(code: String, expectedVersion: Int?, reason: String)] = []
    private(set) var undoCalls: [(code: String, expectedVersion: Int?)] = []
    private(set) var callerStatePatches: [(code: String, patch: [String: JSONValue])] = []
    private(set) var callRevealUpdates: [(libraryId: Int, callReveal: CallRevealSettings)] = []
    private(set) var displaySettingsSaved: [DisplaySettings] = []
    private(set) var startNewRoundCalls: [(code: String, keepCards: Bool)] = []
    private(set) var endSessionCodes: [String] = []
    private(set) var hostJoinCalls: [(code: String, displayName: String?, playerToken: String?)] = []
    private(set) var leaveCalls: [(code: String, playerToken: String)] = []
    private(set) var claimSubmitCalls: [(code: String, playerToken: String)] = []

    func getMe() async throws -> AuthMeResult {
        AuthMeResult(authenticated: true, user: nil, defaultCastAppId: "", googleClientId: "")
    }
    func login(login: String, password: String) async throws -> (token: String, user: UserProfile) {
        throw ApiError(statusCode: 501, message: "Unused")
    }
    func register(email: String, username: String, password: String, marketingOptIn: Bool) async throws -> UserProfile {
        throw ApiError(statusCode: 501, message: "Unused")
    }
    func playAsGuest(playerName: String) async throws -> GuestLoginResult {
        throw ApiError(statusCode: 501, message: "Unused")
    }
    func revokeCurrentToken() async {}
    func listLibraries() async throws -> [BingoLibrary] { [] }
    func listCatalog() async throws -> [CatalogPackSummary] { [] }
    func importCatalogPack(packId: Int, name: String, hasFreeSpace: Bool) async throws -> BingoLibrary {
        throw ApiError(statusCode: 501, message: "Unused")
    }
    func listActiveSessions() async throws -> [GameSession] { [] }

    func publishSession(
        libraryId: Int,
        code: String?,
        oldCode: String?,
        forceNewCode: Bool,
        cardPriceCents: Int,
        maxCardsPerPlayer: Int,
        drawnKeys: [String],
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        hasFreeSpace: Bool?
    ) async throws -> GameSession {
        publishCalls.append((libraryId, forceNewCode, drawnKeys))
        return try publishResult.get()
    }

    func pollSession(code: String) async throws -> SessionPollResult {
        pollCodes.append(code)
        return try pollResult.get()
    }

    func hostJoinSession(code: String, displayName: String?, playerToken: String?) async throws -> HostJoinResult {
        hostJoinCalls.append((code, displayName, playerToken))
        return try hostJoinResult.get()
    }

    func leaveSession(code: String, playerToken: String) async throws {
        leaveCalls.append((code, playerToken))
    }

    func submitBingoClaim(code: String, playerToken: String) async throws -> ClaimSubmitResult {
        claimSubmitCalls.append((code, playerToken))
        return try claimSubmitResult.get()
    }

    func resolveClaim(
        code: String,
        claimId: Int64,
        result: String,
        winningSeed: Int64?,
        winningDetail: String?,
        winningCards: [WinningCardPayload],
        supersedeRemaining: Bool
    ) async throws -> ResolveClaimResponseDto {
        try resolveClaimResult.get()
    }

    func startNewRound(
        code: String,
        showQrLobby: Bool,
        playAlongEnabled: Bool,
        autoDrawSeconds: Int?,
        libraryId: Int?,
        hasFreeSpace: Bool?,
        keepCards: Bool
    ) async throws -> GameSession {
        startNewRoundCalls.append((code, keepCards))
        return try startNewRoundResult.get()
    }

    func drawNext(code: String, expectedVersion: Int?, reason: String) async throws -> DrawResponseDto {
        drawCalls.append((code, expectedVersion, reason))
        return try drawResult.get()
    }

    func undoLastDraw(code: String, expectedVersion: Int?) async throws -> UndoResponseDto {
        undoCalls.append((code, expectedVersion))
        return try undoResult.get()
    }

    func updateCallerState(code: String, patch: [String: JSONValue]) async throws -> CallerStateResponseDto {
        callerStatePatches.append((code, patch))
        return try callerStateResult.get()
    }

    func updateLibraryCallReveal(libraryId: Int, callReveal: CallRevealSettings) async throws -> CallRevealSettings {
        callRevealUpdates.append((libraryId, callReveal))
        if let callRevealResult {
            return try callRevealResult.get()
        }
        return callReveal
    }

    func getSessionLedger(code: String) async throws -> SessionLedger {
        try ledgerResult.get()
    }

    func endSession(code: String) async throws {
        endSessionCodes.append(code)
        if let endSessionError { throw endSessionError }
    }

    func saveDisplaySettings(_ settings: DisplaySettings) async throws -> DisplaySettings {
        displaySettingsSaved.append(settings)
        if let displaySettingsResult {
            return try displaySettingsResult.get()
        }
        return settings
    }

    func requestWebHandoffUrl(libraryId: Int?) async throws -> String {
        "https://stage.spotlightbingo.com/studio"
    }

    func resolveAssetUrl(_ ref: String) -> String {
        ref.isEmpty ? "" : "https://stage.spotlightbingo.com/\(ref)"
    }
}

@MainActor
final class LiveCallerViewModelTests: XCTestCase {
    private var api: MockLiveCallerApiService!
    private var tokenStore: InMemoryTokenStore!
    private var externalDisplay: ExternalDisplayManager!
    private var renderer: MockCallerRenderer!
    private var castSender: MockCallerCastSender!
    private var castManager: BingoCastManager!
    private var coordinator: AudienceDisplayCoordinator!
    private var vm: LiveCallerViewModel!

    override func setUp() {
        super.setUp()
        api = MockLiveCallerApiService()
        tokenStore = InMemoryTokenStore()
        externalDisplay = ExternalDisplayManager()
        renderer = MockCallerRenderer()
        externalDisplay.attach(renderer: renderer)

        castSender = MockCallerCastSender()
        castManager = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { [api] ref in api!.resolveAssetUrl(ref) },
            getPlayBaseURL: { "https://stage.spotlightbingo.com" }
        )
        castManager.messageSenderOverride = castSender

        coordinator = AudienceDisplayCoordinator(
            externalDisplay: externalDisplay,
            castManager: castManager,
            getPlayBaseURL: { "https://stage.spotlightbingo.com" }
        )
        vm = LiveCallerViewModel(
            api: api,
            tokenStore: tokenStore,
            displayCoordinator: coordinator
        )
    }

    override func tearDown() {
        vm.detach()
        castManager.destroy()
        vm = nil
        coordinator = nil
        castManager = nil
        castSender = nil
        renderer = nil
        externalDisplay = nil
        tokenStore = nil
        api = nil
        super.tearDown()
    }

    private func makeLibrary(id: Int = 10, itemCount: Int = 25) -> BingoLibrary {
        let items = (1...itemCount).map { idx in
            BingoItem(
                number: idx,
                label: "Item \(idx)",
                column: ((idx - 1) % 5) + 1
            )
        }
        return BingoLibrary(
            id: id,
            name: "Party Mix",
            hasFreeSpace: true,
            items: items,
            paperSeeds: [12345]
        )
    }

    private func makeSession(
        code: String = "BINGO",
        libraryId: Int = 10,
        drawnKeys: [String] = [],
        roundNumber: Int = 1,
        stateVersion: Int = 3,
        callerState: CallerStateDto? = nil
    ) -> GameSession {
        GameSession(
            id: 1,
            code: code,
            libraryId: libraryId,
            libraryName: "Party Mix",
            hasFreeSpace: true,
            started: !drawnKeys.isEmpty,
            roundNumber: roundNumber,
            stateVersion: stateVersion,
            drawnKeys: drawnKeys,
            drawnCount: drawnKeys.count,
            callerState: callerState
        )
    }

    // MARK: - Attach & Detach

    func testAttachOffline_LoadsLocalDrawsAndSendsStateSync() throws {
        let lib = makeLibrary()
        let savedDraws = ["1|item 1", "2|item 2"]
        tokenStore.saveLocalDraws(libraryId: lib.id, drawnKeys: savedDraws)
        castSender.reset()

        vm.attach(library: lib, session: nil, user: UserProfile(id: 1, username: "Host"))

        XCTAssertEqual(vm.drawnKeys, savedDraws)
        XCTAssertNil(vm.activeSession)
        XCTAssertEqual(vm.roundNumber, 1)
        XCTAssertEqual(renderer.calls.last?.kind, "standby")

        let envelopes = try castSender.decodedEnvelopes()
        let sync = try XCTUnwrap(envelopes.first { $0.type == "STATE_SYNC" })
        XCTAssertEqual(sync.payload["drawnKeys"] as? [String], savedDraws)
        XCTAssertEqual(sync.payload["libraryName"] as? String, "Party Mix")
    }

    func testAttachOnline_HydratesSessionAndShowsGameOnExternalDisplay() throws {
        let lib = makeLibrary()
        let cs = CallerStateDto(
            showColumn: false,
            waitToShowColumn: true,
            showLabel: false,
            waitToShowLabel: true,
            showNumber: true,
            includeCurrentInHistory: false,
            showQrLobby: false,
            timedDrawsEnabled: true,
            autoDrawSeconds: 20,
            pauseOverlayVisible: true
        )
        let session = makeSession(
            code: "LIVE7",
            libraryId: lib.id,
            drawnKeys: ["1|item 1"],
            roundNumber: 2,
            stateVersion: 9,
            callerState: cs
        )
        castSender.reset()

        vm.attach(library: lib, session: session, user: UserProfile(id: 1, username: "DJ"))

        XCTAssertEqual(vm.activeSession?.code, "LIVE7")
        XCTAssertEqual(vm.drawnKeys, ["1|item 1"])
        XCTAssertEqual(vm.roundNumber, 2)
        XCTAssertEqual(vm.stateVersion, 9)
        XCTAssertFalse(vm.showCallColumn)
        XCTAssertTrue(vm.waitToShowCallColumn)
        XCTAssertFalse(vm.showCallLabel)
        XCTAssertTrue(vm.waitToShowCallLabel)
        XCTAssertTrue(vm.showCallNumber)
        XCTAssertFalse(vm.includeCurrentInHistory)
        XCTAssertFalse(vm.showQrLobby)
        XCTAssertTrue(vm.timedDrawsEnabled)
        XCTAssertEqual(vm.autoDrawSeconds, 20)
        XCTAssertTrue(vm.pauseOverlayVisible)
        XCTAssertTrue(vm.gamePaused)
        XCTAssertEqual(
            renderer.calls.last,
            MockCallerRenderer.Call(kind: "game", baseUrl: "https://stage.spotlightbingo.com", gameCode: "LIVE7")
        )

        let envelopes = try castSender.decodedEnvelopes()
        XCTAssertTrue(envelopes.contains { $0.type == "STATE_SYNC" })
    }

    func testDetach_SendsStandby() throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "PLAY"), user: nil)
        castSender.reset()

        vm.detach()

        XCTAssertEqual(renderer.calls.last?.kind, "standby")
        let envelopes = try castSender.decodedEnvelopes()
        XCTAssertEqual(envelopes.last?.type, "STANDBY")
    }

    // MARK: - Drawing & Undo

    func testDrawNextOnline_UpdatesDrawnKeysAndSendsDrawUpdate() async throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "DRAW1", stateVersion: 4), user: nil)
        castSender.reset()

        let updatedState = AuthoritativeSessionStateDto(
            serverNowMs: 1_000,
            stateVersion: 5,
            code: "DRAW1",
            libraryId: lib.id,
            libraryName: lib.name,
            hasFreeSpace: true,
            drawnKeys: ["3|item 3"],
            drawnCount: 1,
            roundNumber: 1,
            started: true
        )
        api.drawResult = .success(DrawResponseDto(ok: true, drawnKey: "3|item 3", sessionState: updatedState))

        await vm.drawNext(reason: "manual")

        XCTAssertEqual(api.drawCalls.count, 1)
        XCTAssertEqual(api.drawCalls[0].code, "DRAW1")
        XCTAssertEqual(api.drawCalls[0].expectedVersion, 4)
        XCTAssertEqual(api.drawCalls[0].reason, "manual")
        XCTAssertEqual(vm.drawnKeys, ["3|item 3"])
        XCTAssertEqual(vm.stateVersion, 5)

        let envelopes = try castSender.decodedEnvelopes()
        let drawUpdate = try XCTUnwrap(envelopes.first { $0.type == "DRAW_UPDATE" })
        XCTAssertEqual(drawUpdate.payload["currentKey"] as? String, "3|item 3")
        XCTAssertEqual(drawUpdate.payload["drawnKeys"] as? [String], ["3|item 3"])
    }

    func testDrawNextOnline_ConflictTriggersPollRefresh() async {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "CONF1", stateVersion: 2), user: nil)

        api.drawResult = .success(DrawResponseDto(ok: false, conflict: true))
        api.pollResult = .success(
            SessionPollResult(
                ok: true,
                stateVersion: 7,
                libraryId: lib.id,
                libraryName: lib.name,
                hasFreeSpace: true,
                roundNumber: 1,
                drawnKeys: ["1|item 1", "5|item 5"],
                drawnCount: 2,
                started: true
            )
        )

        await vm.drawNext()

        XCTAssertTrue(api.pollCodes.contains("CONF1"))
        XCTAssertEqual(vm.drawnKeys, ["1|item 1", "5|item 5"])
        XCTAssertEqual(vm.stateVersion, 7)
    }

    func testDrawNextOffline_DrawsRandomItemAndPersistsLocally() async throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: nil, user: nil)
        castSender.reset()

        await vm.drawNext()

        XCTAssertEqual(vm.drawnKeys.count, 1)
        XCTAssertEqual(tokenStore.loadLocalDraws(libraryId: lib.id), vm.drawnKeys)
        let envelopes = try castSender.decodedEnvelopes()
        XCTAssertEqual(envelopes.last?.type, "DRAW_UPDATE")
    }

    func testUndoLastDraw_OnlineAndOffline() async throws {
        let lib = makeLibrary()

        // Offline undo
        tokenStore.saveLocalDraws(libraryId: lib.id, drawnKeys: ["1|item 1", "2|item 2"])
        vm.attach(library: lib, session: nil, user: nil)
        castSender.reset()

        await vm.undoLastDraw()
        XCTAssertEqual(vm.drawnKeys, ["1|item 1"])
        XCTAssertEqual(tokenStore.loadLocalDraws(libraryId: lib.id), ["1|item 1"])
        XCTAssertEqual(try castSender.decodedEnvelopes().last?.type, "DRAW_UPDATE")

        // Online undo
        vm.attach(
            library: lib,
            session: makeSession(code: "UNDO1", drawnKeys: ["1|item 1", "2|item 2"], stateVersion: 6),
            user: nil
        )
        castSender.reset()

        let afterUndo = AuthoritativeSessionStateDto(
            stateVersion: 7,
            code: "UNDO1",
            libraryId: lib.id,
            drawnKeys: ["1|item 1"],
            drawnCount: 1,
            roundNumber: 1,
            started: true
        )
        api.undoResult = .success(UndoResponseDto(ok: true, undoneKey: "2|item 2", sessionState: afterUndo))

        await vm.undoLastDraw()
        XCTAssertEqual(api.undoCalls.count, 1)
        XCTAssertEqual(api.undoCalls[0].expectedVersion, 6)
        XCTAssertEqual(vm.drawnKeys, ["1|item 1"])
        XCTAssertEqual(vm.stateVersion, 7)
        XCTAssertEqual(try castSender.decodedEnvelopes().last?.type, "DRAW_UPDATE")
    }

    // MARK: - Publish, End Session & New Round

    func testPublishGameCodeAndEndCurrentSession() async throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: nil, user: nil)

        let published = makeSession(code: "PUB99", libraryId: lib.id, roundNumber: 1, stateVersion: 1)
        api.publishResult = .success(published)

        await vm.publishGameCode(forceNewCode: true)

        XCTAssertEqual(api.publishCalls.count, 1)
        XCTAssertEqual(api.publishCalls[0].libraryId, lib.id)
        XCTAssertTrue(api.publishCalls[0].forceNewCode)
        XCTAssertEqual(vm.activeSession?.code, "PUB99")
        XCTAssertEqual(vm.statusToast, "New game code: PUB99")

        castSender.reset()
        await vm.endCurrentSession()

        XCTAssertEqual(api.endSessionCodes, ["PUB99"])
        XCTAssertNil(vm.activeSession)
        XCTAssertEqual(vm.statusToast, "Ended session PUB99")
        let envelopes = try castSender.decodedEnvelopes()
        XCTAssertTrue(envelopes.contains { $0.type == "ROUND_SUMMARY" && ($0.payload["sessionEnded"] as? Bool) == true })
    }

    func testStartNewRound_ResetsDrawsAndUpdatesRoundNumber() async {
        let lib = makeLibrary()
        vm.attach(
            library: lib,
            session: makeSession(code: "RND1", drawnKeys: ["1|item 1", "2|item 2"], roundNumber: 1, stateVersion: 5),
            user: nil
        )
        api.startNewRoundResult = .success(
            makeSession(code: "RND1", drawnKeys: [], roundNumber: 2, stateVersion: 8)
        )

        await vm.startNewRound(keepCards: true)

        XCTAssertEqual(api.startNewRoundCalls.count, 1)
        XCTAssertEqual(api.startNewRoundCalls[0].code, "RND1")
        XCTAssertTrue(api.startNewRoundCalls[0].keepCards)
        XCTAssertEqual(vm.drawnKeys, [])
        XCTAssertEqual(vm.roundNumber, 2)
        XCTAssertEqual(vm.stateVersion, 8)
        XCTAssertEqual(vm.statusToast, "Round 2 started")
    }

    // MARK: - Verification

    func testVerifyCard_BingoAndInvalidSeedAndDismiss() throws {
        let lib = makeLibrary()
        let seed: Int64 = 12345
        let card = try BingoPrng.generateCardFromSeed(items: lib.items, seed: seed, freeSpace: true)
        let row1Keys = (0..<5).map { card.cells[$0].key }

        vm.attach(library: lib, session: makeSession(code: "VER1", drawnKeys: row1Keys), user: nil)
        castSender.reset()

        // Valid winning seed
        vm.verifyCard(rawSeed: String(seed))
        let result = try XCTUnwrap(vm.verifyResult)
        XCTAssertTrue(result.hasBingo)
        XCTAssertEqual(result.seed, seed)
        XCTAssertTrue(result.isRegistered)
        XCTAssertNil(vm.errorMessage)
        XCTAssertEqual(try castSender.decodedEnvelopes().last?.type, "VERIFY_OVERLAY")

        // Dismiss clears verification overlay
        castSender.reset()
        vm.dismissVerification()
        XCTAssertNil(vm.verifyResult)
        let dismissPayload = try XCTUnwrap(castSender.decodedEnvelopes().last?.payload)
        XCTAssertEqual(dismissPayload["status"] as? String, "clear")

        // Invalid seed sets error message
        vm.verifyCard(rawSeed: "not-a-seed")
        XCTAssertNotNil(vm.errorMessage)
    }

    func testVerifyCard_WinningPaperSeedAddsToRoundWinnersWithoutDuplicate() throws {
        let seed: Int64 = 12345
        let baseLib = makeLibrary()
        let lib = BingoLibrary(
            id: baseLib.id,
            name: baseLib.name,
            hasFreeSpace: baseLib.hasFreeSpace,
            items: baseLib.items,
            paperSeeds: [seed]
        )
        let card = try BingoPrng.generateCardFromSeed(items: lib.items, seed: seed, freeSpace: true)
        let row1Keys = (0..<5).map { card.cells[$0].key }

        vm.attach(library: lib, session: makeSession(code: "VER2", drawnKeys: row1Keys), user: nil)

        vm.verifyCard(rawSeed: String(seed))
        XCTAssertEqual(vm.roundWinners.count, 1)
        let winner = try XCTUnwrap(vm.roundWinners.first)
        XCTAssertEqual(winner.claimId, -seed)
        XCTAssertEqual(winner.displayName, "Card #\(seed)")
        XCTAssertEqual(winner.winningSeed, seed)
        XCTAssertFalse(winner.linesText.isEmpty)

        // Repeat verify should not duplicate the winner entry
        vm.verifyCard(rawSeed: String(seed))
        XCTAssertEqual(vm.roundWinners.count, 1)

        // Polling same round with draws preserves local paper winner; new round clears it
        let mergedSameRound = LiveCallerViewModel.mergeRoundWinnersWithLocalPaper(
            existing: vm.roundWinners,
            polled: [],
            currentRound: 1,
            polledRound: 1,
            hadDraws: true,
            polledDrawnCount: 5
        )
        XCTAssertEqual(mergedSameRound.count, 1)
        XCTAssertEqual(mergedSameRound.first?.winningSeed, seed)

        let mergedNewRound = LiveCallerViewModel.mergeRoundWinnersWithLocalPaper(
            existing: vm.roundWinners,
            polled: [],
            currentRound: 1,
            polledRound: 2,
            hadDraws: true,
            polledDrawnCount: 0
        )
        XCTAssertTrue(mergedNewRound.isEmpty)
    }

    // MARK: - Pause & Play-Along

    func testToggleHostPauseAndDismissPauseOverlay() async throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "PAUSE"), user: nil)
        castSender.reset()

        vm.toggleHostPause()
        XCTAssertTrue(vm.gamePaused)
        XCTAssertTrue(vm.pauseOverlayVisible)
        let pausedEnv = try XCTUnwrap(castSender.decodedEnvelopes().last)
        XCTAssertEqual(pausedEnv.type, "PAUSE_STATE")
        XCTAssertEqual(pausedEnv.payload["paused"] as? Bool, true)
        XCTAssertEqual(pausedEnv.payload["showOverlay"] as? Bool, true)

        castSender.reset()
        vm.dismissPauseOverlay()
        XCTAssertFalse(vm.gamePaused)
        XCTAssertFalse(vm.pauseOverlayVisible)
        let resumedEnv = try XCTUnwrap(castSender.decodedEnvelopes().last)
        XCTAssertEqual(resumedEnv.type, "PAUSE_STATE")
        XCTAssertEqual(resumedEnv.payload["paused"] as? Bool, false)
        XCTAssertEqual(resumedEnv.payload["showOverlay"] as? Bool, false)

        for _ in 0..<40 {
            if api.callerStatePatches.count >= 2 { break }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertGreaterThanOrEqual(api.callerStatePatches.count, 2)
    }

    func testPlayAlong_JoinDaubClaimAndExit() async {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "PLAY1"), user: nil)
        vm.setHostPlayerName("Host Mason")
        XCTAssertEqual(tokenStore.getHostPlayerName(), "Host Mason")

        api.hostJoinResult = .success(
            HostJoinResult(
                ok: true,
                playerToken: "host-tok-1",
                playerId: 7,
                displayName: "Host Mason",
                roundNumber: 1,
                seeds: [111, 222],
                wonSeeds: []
            )
        )
        api.pollResult = .success(SessionPollResult(ok: true, libraryId: lib.id, roundNumber: 1))

        await vm.joinHostForPlayAlong()
        XCTAssertTrue(vm.isPlayAlongPlaying)
        XCTAssertTrue(vm.playAlongEnabled)
        XCTAssertEqual(vm.hostPlayerToken, "host-tok-1")
        XCTAssertEqual(vm.hostSeeds, [111, 222])
        XCTAssertEqual(api.hostJoinCalls.count, 1)

        // Toggle daub on and off
        vm.toggleHostCardDaub(seed: 111, key: "1|item 1")
        XCTAssertEqual(vm.hostDaubedKeysBySeed[111], Set(["1|item 1"]))
        vm.toggleHostCardDaub(seed: 111, key: "1|item 1")
        XCTAssertEqual(vm.hostDaubedKeysBySeed[111], Set())

        // Submit Bingo claim
        await vm.submitHostBingoClaim()
        XCTAssertEqual(api.claimSubmitCalls.count, 1)
        XCTAssertEqual(api.claimSubmitCalls[0].code, "PLAY1")
        XCTAssertEqual(api.claimSubmitCalls[0].playerToken, "host-tok-1")
        XCTAssertEqual(vm.statusToast, "Bingo claim submitted!")

        // Exit seat
        await vm.exitPlayAlongSeat()
        XCTAssertFalse(vm.isPlayAlongPlaying)
        XCTAssertNil(vm.hostPlayerToken)
        XCTAssertTrue(vm.hostSeeds.isEmpty)
        XCTAssertEqual(api.leaveCalls.count, 1)
        XCTAssertEqual(api.leaveCalls[0].playerToken, "host-tok-1")
    }

    // MARK: - Display & Call Reveal Settings

    func testUpdateDisplaySettingsAndCallReveal() async throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "SET1"), user: UserProfile(id: 1, username: "Host"))
        castSender.reset()

        let nextSettings = DisplaySettings(
            theme: "light",
            imageFit: "cover",
            boardFontScale: 1.25,
            showNumberOnOverlay: true,
            includeCurrentInHistory: false,
            bingoMessage: "WINNER!",
            showCallColumn: false,
            waitToShowCallColumn: true,
            showCallLabel: true,
            waitToShowCallLabel: true
        )

        await vm.updateDisplaySettings(nextSettings)

        XCTAssertEqual(api.displaySettingsSaved, [nextSettings])
        XCTAssertEqual(vm.displaySettings, nextSettings)
        XCTAssertEqual(vm.user?.displaySettings, nextSettings)
        XCTAssertFalse(vm.showCallColumn)
        XCTAssertTrue(vm.waitToShowCallColumn)
        XCTAssertTrue(vm.waitToShowCallLabel)
        XCTAssertTrue(vm.showCallNumber)
        XCTAssertFalse(vm.includeCurrentInHistory)
        XCTAssertEqual(vm.statusToast, "Display settings saved")

        let settingsEnv = try XCTUnwrap(castSender.decodedEnvelopes().last)
        XCTAssertEqual(settingsEnv.type, "DISPLAY_SETTINGS")
        XCTAssertEqual(settingsEnv.payload["theme"] as? String, "light")

        // Call reveal override
        vm.updateCallReveal(showColumn: true, waitToShowColumn: false, showLabel: false, waitToShowLabel: false)
        XCTAssertTrue(vm.showCallColumn)
        XCTAssertFalse(vm.waitToShowCallColumn)
        XCTAssertFalse(vm.showCallLabel)
        XCTAssertEqual(vm.library?.callReveal.showColumn, true)
        XCTAssertEqual(vm.library?.callReveal.showLabel, false)

        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(api.callRevealUpdates.count, 1)
        XCTAssertEqual(api.callRevealUpdates[0].libraryId, lib.id)
    }

    func testBuildHostPlayAlongURL_AndControlPanelToggle() async {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "PLAY"), user: nil)
        XCTAssertNil(vm.buildHostPlayAlongURL())

        vm.setHostPlayerName("Mason")
        api.hostJoinResult = .success(
            HostJoinResult(ok: true, playerToken: "tok_abc", playerId: 7, displayName: "Mason", seeds: [111, 222], wonSeeds: [])
        )
        await vm.joinHostForPlayAlong()

        XCTAssertTrue(vm.isPlayAlongPlaying)
        let url = vm.buildHostPlayAlongURL()
        XCTAssertEqual(
            url?.absoluteString,
            "https://stage.spotlightbingo.com/play/?code=PLAY&embedded=1&hostName=Mason&hostSeeds=111,222#hostToken=tok_abc"
        )

        vm.returnToControlPanel()
        XCTAssertFalse(vm.isPlayAlongPlaying)

        vm.openPlayAlongCards()
        XCTAssertTrue(vm.isPlayAlongPlaying)
    }

    func testPushFullDisplaySync_OmitsRoundSummaryUnlessInRoundSummaryMode() throws {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "LOB1"), user: nil)
        castSender.reset()

        vm.roundSummaryMode = false
        vm.pushFullDisplaySync()
        let activeSync = try XCTUnwrap(castSender.decodedEnvelopes().last { $0.type == "STATE_SYNC" })
        XCTAssertTrue(activeSync.payload["roundSummary"] is NSNull, "Active lobby/game STATE_SYNC must send null roundSummary")

        castSender.reset()
        vm.roundSummaryMode = true
        vm.pushFullDisplaySync()
        let endedSync = try XCTUnwrap(castSender.decodedEnvelopes().last { $0.type == "STATE_SYNC" })
        XCTAssertTrue(endedSync.payload["roundSummary"] is [String: Any], "Round summary mode STATE_SYNC must include roundSummary object")
    }

    func testSetMaxCardsPerPlayer_ClampsAndSavesDisplaySettings() async {
        let lib = makeLibrary()
        vm.attach(library: lib, session: makeSession(code: "CRD1"), user: nil)

        vm.setMaxCardsPerPlayer(4)
        XCTAssertEqual(vm.displaySettings.maxCardsPerPlayer, 4)

        vm.setMaxCardsPerPlayer(99)
        XCTAssertEqual(vm.displaySettings.maxCardsPerPlayer, 20)

        vm.setMaxCardsPerPlayer(0)
        XCTAssertEqual(vm.displaySettings.maxCardsPerPlayer, 1)

        try? await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertFalse(api.displaySettingsSaved.isEmpty)
        XCTAssertEqual(api.displaySettingsSaved.last?.maxCardsPerPlayer, 1)
    }

    func testEndRoundWithTrophy_PersistsAcrossStalePollUntilNewRound() async {
        let lib = makeLibrary()
        vm.attach(
            library: lib,
            session: makeSession(code: "ENDR1", drawnKeys: ["1|item 1"], roundNumber: 2, stateVersion: 4),
            user: nil
        )
        api.callerStateResult = .success(
            CallerStateResponseDto(
                ok: true,
                sessionState: AuthoritativeSessionStateDto(
                    stateVersion: 5,
                    code: "ENDR1",
                    libraryId: lib.id,
                    drawnKeys: ["1|item 1"],
                    drawnCount: 1,
                    roundNumber: 2,
                    started: true
                )
            )
        )

        await vm.endRoundWithTrophy()
        XCTAssertTrue(vm.roundSummaryMode)
        XCTAssertEqual(vm.stateVersion, 5)
        XCTAssertEqual(api.callerStatePatches.count, 1)

        // Stale poll on same round with roundSummary == nil must keep roundSummaryMode pinned
        api.pollResult = .success(
            SessionPollResult(
                ok: true,
                stateVersion: 5,
                libraryId: lib.id,
                roundNumber: 2,
                drawnKeys: ["1|item 1"],
                drawnCount: 1,
                started: true,
                callerState: CallerStateDto(roundSummary: nil)
            )
        )
        await vm.pollSessionOnce()
        XCTAssertTrue(vm.roundSummaryMode)

        // Poll advancing to a new round clears the pin and exits roundSummaryMode
        api.pollResult = .success(
            SessionPollResult(
                ok: true,
                stateVersion: 6,
                libraryId: lib.id,
                roundNumber: 3,
                drawnKeys: [],
                drawnCount: 0,
                started: false,
                callerState: CallerStateDto(roundSummary: nil)
            )
        )
        await vm.pollSessionOnce()
        XCTAssertFalse(vm.roundSummaryMode)
        XCTAssertEqual(vm.roundNumber, 3)

        // Also verify keepPlayingAfterBingo() clears the pin for same round
        await vm.endRoundWithTrophy()
        XCTAssertTrue(vm.roundSummaryMode)
        await vm.keepPlayingAfterBingo()
        XCTAssertFalse(vm.roundSummaryMode)
        await vm.pollSessionOnce()
        XCTAssertFalse(vm.roundSummaryMode)
    }

    func testEndCurrentSession_DismissesRoundChampionsOverlayAndDoesNotClobberSessionEnded() async throws {
        let lib = makeLibrary()
        vm.attach(
            library: lib,
            session: makeSession(code: "ENDS1", drawnKeys: ["1|item 1"], roundNumber: 2, stateVersion: 4),
            user: nil
        )
        await vm.endRoundWithTrophy()
        XCTAssertTrue(vm.roundSummaryMode)

        castSender.reset()
        await vm.endCurrentSession()

        XCTAssertFalse(vm.roundSummaryMode)
        XCTAssertNil(vm.activeSession)
        XCTAssertTrue(vm.roundWinners.isEmpty)
        XCTAssertNil(vm.postBingoWinner)
        XCTAssertEqual(renderer.calls.last?.kind, "standby")

        // Verify SESSION_ENDED (ROUND_SUMMARY with sessionEnded: true) is sent and NOT clobbered by a trailing STATE_SYNC
        let envelopes = try castSender.decodedEnvelopes()
        XCTAssertEqual(envelopes.last?.type, "ROUND_SUMMARY")
        XCTAssertEqual(envelopes.last?.payload["sessionEnded"] as? Bool, true)
    }

    func testPlayAlongHost_AutomaticallyOpensHostCardsWhenRoundBegins() async {
        let lib = makeLibrary()
        vm.attach(
            library: lib,
            session: makeSession(code: "PLAY1", drawnKeys: [], roundNumber: 1, stateVersion: 1),
            user: nil
        )

        // Host joins play-along in lobby, then returns to control panel before round begins
        api.hostJoinResult = .success(
            HostJoinResult(ok: true, playerToken: "tok1", displayName: "Host", seeds: [101, 202], wonSeeds: [])
        )
        await vm.joinHostForPlayAlong()
        XCTAssertTrue(vm.isPlayAlongPlaying)
        vm.returnToControlPanel()
        XCTAssertFalse(vm.isPlayAlongPlaying)

        // First draw of the round automatically takes host into host cards view
        api.drawResult = .success(
            DrawResponseDto(
                ok: true,
                drawnKey: "1|item 1",
                sessionState: AuthoritativeSessionStateDto(
                    stateVersion: 2,
                    code: "PLAY1",
                    libraryId: lib.id,
                    drawnKeys: ["1|item 1"],
                    drawnCount: 1,
                    roundNumber: 1,
                    started: true
                )
            )
        )
        await vm.drawNext(reason: "manual")
        XCTAssertTrue(vm.isPlayAlongPlaying)

        // Returning to control panel stays on control panel during subsequent draws
        vm.returnToControlPanel()
        XCTAssertFalse(vm.isPlayAlongPlaying)
        api.drawResult = .success(
            DrawResponseDto(
                ok: true,
                drawnKey: "2|item 2",
                sessionState: AuthoritativeSessionStateDto(
                    stateVersion: 3,
                    code: "PLAY1",
                    libraryId: lib.id,
                    drawnKeys: ["1|item 1", "2|item 2"],
                    drawnCount: 2,
                    roundNumber: 1,
                    started: true
                )
            )
        )
        await vm.drawNext(reason: "manual")
        XCTAssertFalse(vm.isPlayAlongPlaying)

        // "Open My Cards" button remains available to jump back
        vm.openPlayAlongCards()
        XCTAssertTrue(vm.isPlayAlongPlaying)
    }
}
