import XCTest
@testable import UltimateBingoParty

@MainActor
private final class MockAudienceDisplayRenderer: AudienceDisplayRenderer {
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
}

private final class MockCastMessageSender: CastMessageSending {
    var isConnected: Bool = true
    private(set) var sent: [(message: String, namespace: String)] = []

    func sendTextMessage(_ message: String, namespace: String) {
        sent.append((message, namespace))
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

@MainActor
final class AudienceDisplayTests: XCTestCase {

    // MARK: - AudienceDisplayState

    func testAudienceDisplayState_StatusLabels() {
        XCTAssertFalse(AudienceDisplayState().isAnyConnected)
        XCTAssertEqual(AudienceDisplayState().statusLabel, "Not Connected")

        let connecting = AudienceDisplayState(chromecastConnecting: true)
        XCTAssertFalse(connecting.isAnyConnected)
        XCTAssertEqual(connecting.statusLabel, "Connecting…")

        let airPlayOnly = AudienceDisplayState(airPlayConnected: true)
        XCTAssertTrue(airPlayOnly.isAnyConnected)
        XCTAssertEqual(airPlayOnly.statusLabel, "AirPlay / External Display")

        let castNamed = AudienceDisplayState(chromecastConnected: true, chromecastDeviceName: "Living Room TV")
        XCTAssertTrue(castNamed.isAnyConnected)
        XCTAssertEqual(castNamed.statusLabel, "Living Room TV")

        let castBlankName = AudienceDisplayState(chromecastConnected: true, chromecastDeviceName: "   ")
        XCTAssertEqual(castBlankName.statusLabel, "Chromecast TV")

        let both = AudienceDisplayState(
            airPlayConnected: true,
            chromecastConnected: true,
            chromecastDeviceName: "Living Room TV"
        )
        XCTAssertTrue(both.isAnyConnected)
        XCTAssertEqual(both.statusLabel, "AirPlay + Living Room TV")
    }

    // MARK: - ExternalDisplayManager

    func testExternalDisplayManager_AttachDetachAndReplay() {
        let manager = ExternalDisplayManager()
        let renderer = MockAudienceDisplayRenderer()

        XCTAssertFalse(manager.isConnected)
        manager.attach(renderer: renderer)
        XCTAssertTrue(manager.isConnected)
        XCTAssertEqual(renderer.calls.last?.kind, "standby")

        manager.showGameDisplay(playBaseURL: "https://stage.ultimatebingo.party/", gameCode: "PLAY")
        XCTAssertEqual(manager.activeGameCode, "PLAY")
        XCTAssertEqual(renderer.calls.last, .init(kind: "game", a: "https://stage.ultimatebingo.party", b: "PLAY"))

        manager.detach()
        XCTAssertFalse(manager.isConnected)

        let reconnected = MockAudienceDisplayRenderer()
        manager.attach(renderer: reconnected)
        XCTAssertEqual(reconnected.calls.last, .init(kind: "game", a: "https://stage.ultimatebingo.party", b: "PLAY"))

        manager.reload()
        XCTAssertEqual(reconnected.calls.last?.kind, "reload")

        manager.showStandby(title: "Title", subtitle: "Sub")
        XCTAssertNil(manager.activeGameCode)
        XCTAssertEqual(reconnected.calls.last, .init(kind: "standby", a: "Title", b: "Sub"))
    }

    // MARK: - BingoCastManager Envelopes

    private func sampleLibrary(itemCount: Int = 5, withImages: Bool = false) -> BingoLibrary {
        let items = (1...itemCount).map { idx in
            BingoItem(
                number: idx,
                label: "Item \(idx)",
                column: ((idx - 1) % 5) + 1,
                imageRef: withImages ? "img_\(idx % 50).png" : ""
            )
        }
        return BingoLibrary(id: 42, name: "Party Pack", items: items)
    }

    func testCastManager_StateSyncAndPreloadImagesDedupeAndChunking() throws {
        let sender = MockCastMessageSender()
        let cast = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { "https://cdn.example/\($0)" },
            getPlayBaseURL: { "https://stage.ultimatebingo.party" }
        )
        cast.messageSenderOverride = sender

        let lib = sampleLibrary(itemCount: 130, withImages: true)
        let settings = DisplaySettings(theme: "light", showNumberOnOverlay: true)
        let players = [LobbyPlayerDisplayItem(id: 1, displayName: "Host", isHost: true, cardCount: 2)]
        let winners = [RoundWinnerDisplayItem(displayName: "Alice", winningSeed: 1234, linesText: "Row 1 (Across)")]
        let timer = AutoDrawTimerPayload(active: true, paused: false, durationSec: 15, remainingSec: 9)
        let pause = PauseStatePayload(paused: false, showOverlay: false)

        cast.sendStateSync(
            library: lib,
            drawnKeys: ["1|item 1"],
            gameCode: "A B",
            displaySettings: settings,
            overlay: nil,
            players: players,
            showQrLobby: true,
            roundNumber: 2,
            roundWinners: winners,
            autoDrawTimer: timer,
            pauseState: pause
        )

        // Second call with identical lib id & item count must NOT re-send PRELOAD_IMAGES.
        cast.sendStateSync(
            library: lib,
            drawnKeys: ["1|item 1"],
            gameCode: "A B",
            displaySettings: settings,
            overlay: nil
        )

        let envelopes = try sender.decodedEnvelopes()
        XCTAssertEqual(envelopes.first?.type, "STATE_SYNC")
        let syncPayload = try XCTUnwrap(envelopes.first?.payload)
        XCTAssertEqual(syncPayload["libraryName"] as? String, "Party Pack")
        XCTAssertEqual(syncPayload["gameCode"] as? String, "A B")
        XCTAssertEqual(syncPayload["joinUrl"] as? String, "https://stage.ultimatebingo.party/?code=A%20B")
        XCTAssertEqual(syncPayload["joinUrlShort"] as? String, "stage.ultimatebingo.party")
        XCTAssertEqual(syncPayload["currentImageUrl"] as? String, "https://cdn.example/img_1.png")

        let roundSummary = try XCTUnwrap(syncPayload["roundSummary"] as? [String: Any])
        XCTAssertEqual(roundSummary["roundNumber"] as? Int, 2)

        let preloadEnvelopes = envelopes.filter { $0.type == "PRELOAD_IMAGES" }
        // 50 unique URLs -> 2 chunks (40 + 10), sent only once across both sendStateSync calls.
        XCTAssertEqual(preloadEnvelopes.count, 2)
        XCTAssertEqual((preloadEnvelopes[0].payload["urls"] as? [String])?.count, 40)
        XCTAssertEqual((preloadEnvelopes[1].payload["urls"] as? [String])?.count, 10)
    }

    func testCastManager_PreloadImagesCapsAt120() {
        let items = (1...150).map { BingoItem(number: $0, label: "Item \($0)", imageRef: "unique_\($0).png") }
        let chunks = BingoCastManager.buildPreloadImageChunks(
            items: items,
            resolveAssetUrl: { "https://cdn.example/\($0)" },
            chunkSize: 40,
            maxImages: 120
        )
        XCTAssertEqual(chunks.count, 3)
        XCTAssertEqual(chunks.map(\.count), [40, 40, 40])
    }

    func testCastManager_AllControlEnvelopes() throws {
        let sender = MockCastMessageSender()
        let cast = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { $0 },
            getPlayBaseURL: { "https://stage.ultimatebingo.party" }
        )
        cast.messageSenderOverride = sender

        let lib = sampleLibrary(itemCount: 5)
        cast.sendDrawUpdate(library: lib, drawnKeys: ["1|item 1"], gameCode: "CODE")
        cast.sendAutoDrawTimer(active: true, paused: true, durationSec: 20, remainingSec: 12)
        cast.sendPauseState(paused: true, showOverlay: true)
        cast.sendClaimVerifying(claimId: 7, playerName: "Bob", durationMs: 3000)
        cast.sendClaimFalseX(claimId: 7, playerName: "Bob", xFlashMs: 700, noBingoMs: 2000)
        cast.sendVerifyOverlay(result: nil)
        cast.sendRoundSummary(
            roundNumber: 3,
            winners: [RoundWinnerDisplayItem(displayName: "Dana", winningSeed: 55, linesText: "Row 2")],
            sessionEnded: true
        )
        cast.sendDisplaySettings(DisplaySettings(theme: "dark"))
        cast.sendStandby()
        cast.disconnect()

        let types = try sender.decodedEnvelopes().map(\.type)
        XCTAssertEqual(types, [
            "DRAW_UPDATE",
            "AUTO_DRAW_TIMER",
            "PAUSE_STATE",
            "CLAIM_VERIFYING",
            "CLAIM_FALSE_X",
            "VERIFY_OVERLAY",
            "ROUND_SUMMARY",
            "DISPLAY_SETTINGS",
            "STANDBY",
            "EXIT"
        ])

        let envelopes = try sender.decodedEnvelopes()
        XCTAssertEqual(envelopes[0].payload["clearOverlay"] as? Bool, true)
        XCTAssertEqual(envelopes[5].payload["status"] as? String, "clear")
        XCTAssertEqual(envelopes[6].payload["sessionEnded"] as? Bool, true)
        XCTAssertEqual(envelopes[8].payload["pill"] as? String, "Ready for Next Game")
    }

    func testCastManager_VerifyOverlayPayloadVariants() {
        let cell = CardCell(index: 0, row: 0, col: 0, column: 1, isFree: false, key: "1|a", number: 1, label: "A")
        let card = GeneratedCard(seed: 99, freeSpace: true, cells: [cell], signature: "1|a")

        let unreg = VerificationResult(
            seed: 99,
            card: card,
            hasBingo: false,
            winningLines: [],
            totalMatched: 1,
            isRegistered: false,
            sourceLabel: nil
        )
        let unregPayload = BingoCastManager.buildVerifyOverlayPayload(result: unreg, playerName: "Eve")
        XCTAssertEqual(unregPayload["status"] as? String, "no-bingo")
        XCTAssertEqual(unregPayload["detailText"] as? String, "Card #99 is not registered")
        XCTAssertEqual(unregPayload["playerName"] as? String, "Eve")

        let multiWin = VerificationResult(
            seed: 99,
            card: card,
            hasBingo: true,
            winningLines: [
                WinningLine(name: "Row 1 (Across)", type: "across", indices: [0, 1, 2, 3, 4]),
                WinningLine(name: "Row 2 (Across)", type: "across", indices: [5, 6, 7, 8, 9])
            ],
            totalMatched: 10,
            isRegistered: true,
            sourceLabel: "Phone Card"
        )
        let multiPayload = BingoCastManager.buildVerifyOverlayPayload(
            result: multiWin,
            winningCards: [
                WinningCardDisplayItem(seed: 99, linesText: "Row 1", cardNumber: 1),
                WinningCardDisplayItem(seed: 100, linesText: "Row 2", cardNumber: 2)
            ]
        )
        XCTAssertEqual(multiPayload["status"] as? String, "bingo")
        XCTAssertEqual(multiPayload["linesText"] as? String, "Multiple")
        XCTAssertEqual(multiPayload["detailText"] as? String, "Card 1: Row 1 · Card 2: Row 2")
    }

    func testCastManager_DisconnectedSenderSkipsMessages() {
        let sender = MockCastMessageSender()
        sender.isConnected = false
        let cast = BingoCastManager(namespace: "urn:x-cast:com.custombingo.game")
        cast.messageSenderOverride = sender

        cast.sendStandby()
        XCTAssertTrue(sender.sent.isEmpty)
    }

    // MARK: - AudienceDisplayCoordinator

    func testCoordinator_RoutesToBothAirPlayAndCast() throws {
        let external = ExternalDisplayManager()
        let renderer = MockAudienceDisplayRenderer()
        external.attach(renderer: renderer)

        let sender = MockCastMessageSender()
        let cast = BingoCastManager(
            namespace: "urn:x-cast:com.custombingo.game",
            resolveAssetUrl: { $0 },
            getPlayBaseURL: { "https://stage.ultimatebingo.party" }
        )
        cast.messageSenderOverride = sender

        let coordinator = AudienceDisplayCoordinator(
            externalDisplay: external,
            castManager: cast,
            getPlayBaseURL: { "https://stage.ultimatebingo.party" }
        )

        let lib = sampleLibrary(itemCount: 5)
        coordinator.syncState(
            library: lib,
            drawnKeys: [],
            gameCode: "GAME1",
            displaySettings: DisplaySettings(),
            overlay: nil
        )

        XCTAssertEqual(coordinator.state.activeGameCode, "GAME1")
        XCTAssertEqual(renderer.calls.last, .init(kind: "game", a: "https://stage.ultimatebingo.party", b: "GAME1"))
        XCTAssertEqual(try sender.decodedEnvelopes().first?.type, "STATE_SYNC")

        coordinator.sendStandby()
        XCTAssertNil(coordinator.state.activeGameCode)
        XCTAssertEqual(renderer.calls.last?.kind, "standby")
        XCTAssertEqual(try sender.decodedEnvelopes().last?.type, "STANDBY")
    }
}
