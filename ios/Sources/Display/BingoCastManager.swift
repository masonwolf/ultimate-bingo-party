import Combine
import Foundation
import SwiftUI

#if canImport(GoogleCast)
import GoogleCast

/// Custom Google Cast channel matching the web receiver protocol (`urn:x-cast:com.custombingo.game`).
final class BingoCastChannel: GCKCastChannel, CastMessageSending {
    private let onRequestFullSync: () -> Void

    init(namespace: String, onRequestFullSync: @escaping () -> Void) {
        self.onRequestFullSync = onRequestFullSync
        super.init(namespace: namespace)
    }

    func sendTextMessage(_ message: String, namespace: String) {
        _ = super.sendTextMessage(message, error: nil)
    }

    override func didConnect() {
        super.didConnect()
        onRequestFullSync()
    }

    override func didReceiveTextMessage(_ message: String) {
        guard
            let data = message.data(using: .utf8),
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let type = obj["type"] as? String,
            type == "RECEIVER_READY"
        else {
            return
        }
        onRequestFullSync()
    }
}
#endif

/// Manages the Google Cast session & custom message protocol (`urn:x-cast:com.custombingo.game`)
/// between the native iOS Caller App and the Custom Web Receiver on Chromecast / Google TV.
/// Envelope builders are pure static/instance helpers so every payload is unit-testable without hardware.
@MainActor
public final class BingoCastManager: NSObject, ObservableObject {
    @Published public private(set) var connected: Bool = false
    @Published public private(set) var connecting: Bool = false
    @Published public private(set) var deviceName: String = ""

    public let namespace: String
    private let resolveAssetUrl: (String) -> String
    private let getPlayBaseURL: () -> String
    public var onRequestFullSync: (() -> Void)?

    /// Optional hook invoked for every non-PING display envelope (e.g., logging or remote mirroring).
    public var onDisplayEnvelope: ((_ type: String, _ payload: [String: Any]) -> Void)?

    /// Injectable transport for unit testing. When nil and `GoogleCast` is linked, uses `activeChannel`.
    var messageSenderOverride: CastMessageSending?

    private var pingTask: Task<Void, Never>?
    private var lastPreloadedLibKey: String = ""

    #if canImport(GoogleCast)
    private var activeSession: GCKCastSession?
    private var activeChannel: BingoCastChannel?
    private var sessionListenerRegistered: Bool = false
    private var castInitObserver: NSObjectProtocol?
    #endif

    public init(
        namespace: String = AppConfig.current.castNamespace,
        resolveAssetUrl: @escaping (String) -> String = { $0 },
        getPlayBaseURL: @escaping () -> String = { AppConfig.current.playBaseURL },
        onRequestFullSync: (() -> Void)? = nil
    ) {
        self.namespace = namespace
        self.resolveAssetUrl = resolveAssetUrl
        self.getPlayBaseURL = getPlayBaseURL
        self.onRequestFullSync = onRequestFullSync
        super.init()

        #if canImport(GoogleCast)
        castInitObserver = NotificationCenter.default.addObserver(
            forName: .spotlightCastContextInitialized,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.ensureSessionListenerRegistered()
            }
        }
        ensureSessionListenerRegistered()
        #endif
    }

    /// Idempotently registers `self` with `GCKCastContext.sharedInstance().sessionManager`
    /// once `AppDelegate` has initialized `GCKCastContext`.
    public func ensureSessionListenerRegistered() {
        #if canImport(GoogleCast)
        guard GCKCastContext.isSharedInstanceInitialized() else { return }
        let sessionManager = GCKCastContext.sharedInstance().sessionManager
        if !sessionListenerRegistered {
            sessionManager.add(self)
            sessionListenerRegistered = true
        }
        if activeSession == nil, let existing = sessionManager.currentCastSession {
            attachSession(existing)
        }
        #endif
    }

    deinit {
        pingTask?.cancel()
        #if canImport(GoogleCast)
        if let obs = castInitObserver {
            NotificationCenter.default.removeObserver(obs)
        }
        #endif
    }

    public func destroy() {
        pingTask?.cancel()
        pingTask = nil
        #if canImport(GoogleCast)
        if let obs = castInitObserver {
            NotificationCenter.default.removeObserver(obs)
            castInitObserver = nil
        }
        if sessionListenerRegistered && GCKCastContext.isSharedInstanceInitialized() {
            GCKCastContext.sharedInstance().sessionManager.remove(self)
            sessionListenerRegistered = false
        }
        #endif
    }

    // MARK: - Envelope Dispatch

    public static func encodeEnvelope(type: String, payload: [String: Any]) -> String? {
        let envelope: [String: Any] = [
            "type": type,
            "payload": payload
        ]
        guard JSONSerialization.isValidJSONObject(envelope),
              let data = try? JSONSerialization.data(withJSONObject: envelope, options: []),
              let text = String(data: data, encoding: .utf8)
        else {
            return nil
        }
        return text
    }

    private func sendEnvelope(type: String, payload: [String: Any]) {
        if type != "PING" && type != "EXIT" {
            onDisplayEnvelope?(type, payload)
        }
        guard let encoded = Self.encodeEnvelope(type: type, payload: payload) else { return }

        if let override = messageSenderOverride {
            guard override.isConnected else { return }
            override.sendTextMessage(encoded, namespace: namespace)
            return
        }

        #if canImport(GoogleCast)
        if activeChannel == nil {
            ensureSessionListenerRegistered()
        }
        if let channel = activeChannel, channel.isConnected {
            channel.sendTextMessage(encoded, namespace: namespace)
        }
        #endif
    }

    private func startPingLoop() {
        pingTask?.cancel()
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                guard !Task.isCancelled else { break }
                guard let self, self.isTransportConnected else { break }
                let ts = Int64(Date().timeIntervalSince1970 * 1000)
                self.sendEnvelope(type: "PING", payload: ["ts": ts])
            }
        }
    }

    private var isTransportConnected: Bool {
        if let override = messageSenderOverride {
            return override.isConnected
        }
        #if canImport(GoogleCast)
        return activeSession?.connectionState == .connected
        #else
        return false
        #endif
    }

    // MARK: - Pure Payload Builders

    public static func buildAutoDrawTimerPayload(_ timer: AutoDrawTimerPayload) -> [String: Any] {
        [
            "active": timer.active,
            "paused": timer.paused,
            "durationSec": timer.durationSec,
            "remainingSec": timer.remainingSec
        ]
    }

    public static func buildPlayersPayload(_ players: [LobbyPlayerDisplayItem]) -> [[String: Any]] {
        players.map { pl in
            [
                "id": pl.id,
                "displayName": pl.displayName,
                "isHost": pl.isHost,
                "cardCount": pl.cardCount
            ]
        }
    }

    public static func buildRoundSummaryPayload(
        roundNumber: Int,
        winners: [RoundWinnerDisplayItem],
        sessionEnded: Bool = false
    ) -> [String: Any] {
        var payload: [String: Any] = [
            "roundNumber": roundNumber,
            "winners": winners.map { winner in
                var entry: [String: Any] = [
                    "playerName": winner.displayName,
                    "displayName": winner.displayName
                ]
                if let seed = winner.winningSeed {
                    entry["winningSeed"] = seed
                }
                if !winner.linesText.isEmpty {
                    entry["linesText"] = winner.linesText
                }
                return entry
            }
        ]
        if sessionEnded {
            payload["sessionEnded"] = true
        }
        return payload
    }

    public static func buildDisplaySettingsPayload(
        _ s: DisplaySettings,
        showColumn: Bool? = nil,
        waitToShowColumn: Bool? = nil,
        showLabel: Bool? = nil,
        waitToShowLabel: Bool? = nil,
        showNumber: Bool? = nil,
        includeCurrentInHistory: Bool? = nil
    ) -> [String: Any] {
        let effectiveShowNumber = showNumber ?? s.showNumberOnOverlay
        let effectiveIncludeInHistory = includeCurrentInHistory ?? s.includeCurrentInHistory
        let effectiveShowCol = showColumn ?? s.showCallColumn
        let effectiveWaitCol = waitToShowColumn ?? s.waitToShowCallColumn
        let effectiveShowLabel = showLabel ?? s.showCallLabel
        let effectiveWaitLabel = waitToShowLabel ?? s.waitToShowCallLabel

        return [
            "theme": s.theme,
            "imageFit": s.imageFit,
            "boardFontScale": s.boardFontScale,
            "showNumberOnOverlay": effectiveShowNumber,
            "includeCurrentInHistory": effectiveIncludeInHistory,
            "enableBingoFlash": s.enableBingoFlash,
            "showVerifiedCardOnDisplay": s.showVerifiedCardOnDisplay,
            "disqualifyOnFalseBingo": s.disqualifyOnFalseBingo,
            "bingoMessage": s.bingoMessage,
            "bingoColor": s.bingoColor,
            "bingoFlashSpeed": s.bingoFlashSpeed,
            "noBingoMessage": s.noBingoMessage,
            "noBingoColor": s.noBingoColor,
            "showColumn": effectiveShowCol,
            "waitToShowColumn": effectiveWaitCol,
            "showLabel": effectiveShowLabel,
            "waitToShowLabel": effectiveWaitLabel,
            "showNumber": effectiveShowNumber
        ]
    }

    public static func buildVerifyOverlayPayload(
        result: VerificationResult?,
        playerName: String? = nil,
        winningCards: [WinningCardDisplayItem] = []
    ) -> [String: Any] {
        guard let result else {
            return ["status": "clear"]
        }

        let joinedLines: String
        if result.winningLines.count > 1 {
            joinedLines = "Multiple"
        } else {
            joinedLines = result.winningLines.first?.name ?? ""
        }

        let detailText: String
        if winningCards.count > 1 {
            detailText = winningCards.map { wc in
                wc.linesText.isEmpty ? "Card \(wc.cardNumber)" : "Card \(wc.cardNumber): \(wc.linesText)"
            }.joined(separator: " · ")
        } else if !result.isRegistered {
            detailText = "Card #\(result.seed) is not registered"
        } else if result.hasBingo {
            detailText = "Card #\(result.seed) · \(joinedLines)"
        } else {
            detailText = "Card #\(result.seed)"
        }

        var payload: [String: Any] = [
            "status": result.hasBingo ? "bingo" : "no-bingo",
            "seed": result.seed,
            "linesText": joinedLines,
            "detailText": detailText
        ]

        if let playerName, !playerName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            payload["playerName"] = playerName
        }

        if !winningCards.isEmpty {
            payload["winningCards"] = winningCards.map { wc in
                [
                    "seed": wc.seed,
                    "linesText": wc.linesText,
                    "cardNumber": wc.cardNumber
                ]
            }
        }

        return payload
    }

    public static func buildPreloadImageChunks(
        items: [BingoItem],
        resolveAssetUrl: (String) -> String,
        chunkSize: Int = 40,
        maxImages: Int = 120
    ) -> [[String]] {
        var seen = Set<String>()
        var urls: [String] = []
        for item in items {
            let trimmed = item.imageRef.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let resolved = resolveAssetUrl(trimmed)
            guard !resolved.isEmpty, seen.insert(resolved).inserted else { continue }
            urls.append(resolved)
            if urls.count >= maxImages { break }
        }
        guard !urls.isEmpty, chunkSize > 0 else { return [] }
        var chunks: [[String]] = []
        var idx = 0
        while idx < urls.count {
            let end = min(idx + chunkSize, urls.count)
            chunks.append(Array(urls[idx..<end]))
            idx = end
        }
        return chunks
    }

    private static func joinUrlShort(from playBaseURL: String) -> String {
        playBaseURL
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            .replacingOccurrences(of: "https://", with: "")
            .replacingOccurrences(of: "http://", with: "")
            + "/play"
    }

    private static func encodeQueryValue(_ value: String) -> String {
        let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?#"))
        return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
    }

    // MARK: - Outbound Commands

    private func sendPreloadImagesIfNeeded(library: BingoLibrary) {
        let libKey = "\(library.id):\(library.items.count)"
        guard libKey != lastPreloadedLibKey else { return }
        lastPreloadedLibKey = libKey

        let chunks = Self.buildPreloadImageChunks(
            items: library.items,
            resolveAssetUrl: resolveAssetUrl,
            chunkSize: 40,
            maxImages: 120
        )
        for chunk in chunks {
            sendEnvelope(type: "PRELOAD_IMAGES", payload: ["urls": chunk])
        }
    }

    public func sendStateSync(
        library: BingoLibrary,
        drawnKeys: [String],
        gameCode: String?,
        displaySettings: DisplaySettings,
        overlay: VerificationResult?,
        players: [LobbyPlayerDisplayItem] = [],
        showQrLobby: Bool = true,
        roundNumber: Int? = nil,
        roundWinners: [RoundWinnerDisplayItem]? = nil,
        autoDrawTimer: AutoDrawTimerPayload? = nil,
        pauseState: PauseStatePayload? = nil,
        hasFreeSpace: Bool? = nil,
        showColumn: Bool = true,
        waitToShowColumn: Bool = false,
        showLabel: Bool = true,
        waitToShowLabel: Bool = false,
        showNumber: Bool? = nil,
        includeCurrentInHistory: Bool? = nil,
        finalDrawCompleted: Bool = false,
        finalDrawCompletedAtMs: Int64? = nil,
        remoteOverlayState: [String: Any]? = nil
    ) {
        let part = BingoPrng.partitionLibraryIntoColumns(library.items)
        let byKey = Dictionary(uniqueKeysWithValues: library.items.map { (BingoPrng.getItemKey($0), $0) })
        let currentItem = drawnKeys.last.flatMap { byKey[$0] }
        let shortCodes = BingoPrng.resolveColumnShortCodes(library.columns.labels)
        let fullNames = BingoPrng.resolveColumnFullNames(library.columns.fullNames)
        let colors = BingoPrng.resolveColumnColors(library.columns.colors)
        let playBase = getPlayBaseURL().trimmingCharacters(in: CharacterSet(charactersIn: "/"))

        let effectiveShowNumber = showNumber ?? displaySettings.showNumberOnOverlay
        let effectiveIncludeInHistory = includeCurrentInHistory ?? displaySettings.includeCurrentInHistory

        let itemsPayload: [[String: Any]] = part.sorted.map { item in
            let key = BingoPrng.getItemKey(item)
            return [
                "key": key,
                "number": item.number,
                "label": item.label,
                "column": part.columnByKey[key] ?? 1
            ]
        }

        let currentImageUrl: String
        if let ref = currentItem?.imageRef, !ref.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            currentImageUrl = resolveAssetUrl(ref)
        } else {
            currentImageUrl = ""
        }

        var payload: [String: Any] = [
            "libraryName": library.name,
            "hasFreeSpace": hasFreeSpace ?? library.hasFreeSpace,
            "columnLabels": shortCodes,
            "columnFullNames": fullNames,
            "columnColors": colors,
            "items": itemsPayload,
            "drawnKeys": drawnKeys,
            "currentImageUrl": currentImageUrl,
            "showQrLobby": showQrLobby,
            "showColumn": showColumn,
            "waitToShowColumn": waitToShowColumn,
            "showLabel": showLabel,
            "waitToShowLabel": waitToShowLabel,
            "showNumber": effectiveShowNumber,
            "includeCurrentInHistory": effectiveIncludeInHistory,
            "finalDrawCompleted": finalDrawCompleted,
            "finalDrawCompletedAtMs": finalDrawCompletedAtMs ?? NSNull(),
            "players": Self.buildPlayersPayload(players),
            "displaySettings": Self.buildDisplaySettingsPayload(
                displaySettings,
                showColumn: showColumn,
                waitToShowColumn: waitToShowColumn,
                showLabel: showLabel,
                waitToShowLabel: waitToShowLabel,
                showNumber: showNumber,
                includeCurrentInHistory: includeCurrentInHistory
            )
        ]

        if let gameCode {
            payload["gameCode"] = gameCode
            payload["joinUrl"] = "\(playBase)/play/?code=\(Self.encodeQueryValue(gameCode))"
            payload["joinUrlShort"] = Self.joinUrlShort(from: playBase)
        }

        if let roundNumber, let roundWinners {
            payload["roundSummary"] = Self.buildRoundSummaryPayload(roundNumber: roundNumber, winners: roundWinners)
        } else {
            payload["roundSummary"] = NSNull()
        }

        if let overlay {
            let linesText = overlay.winningLines.count > 1 ? "Multiple" : (overlay.winningLines.first?.name ?? "")
            let detailText: String
            if !overlay.isRegistered {
                detailText = "Card #\(overlay.seed) is not registered"
            } else if overlay.hasBingo {
                detailText = "Card #\(overlay.seed) · \(linesText)"
            } else {
                detailText = "Card #\(overlay.seed)"
            }
            payload["overlayState"] = [
                "status": overlay.hasBingo ? "bingo" : "no-bingo",
                "seed": overlay.seed,
                "linesText": linesText,
                "detailText": detailText
            ]
        } else if let remoteOverlayState {
            payload["overlayState"] = remoteOverlayState
        }

        if let autoDrawTimer {
            payload["autoDrawTimer"] = Self.buildAutoDrawTimerPayload(autoDrawTimer)
        }

        if let pauseState {
            payload["pauseState"] = [
                "paused": pauseState.paused,
                "showOverlay": pauseState.showOverlay
            ]
        }

        sendEnvelope(type: "STATE_SYNC", payload: payload)
        sendPreloadImagesIfNeeded(library: library)
    }

    public func sendDrawUpdate(
        library: BingoLibrary,
        drawnKeys: [String],
        gameCode: String?,
        showQrLobby: Bool? = nil,
        players: [LobbyPlayerDisplayItem]? = nil,
        autoDrawTimer: AutoDrawTimerPayload? = nil,
        showColumn: Bool? = nil,
        waitToShowColumn: Bool? = nil,
        showLabel: Bool? = nil,
        waitToShowLabel: Bool? = nil,
        showNumber: Bool? = nil,
        includeCurrentInHistory: Bool? = nil
    ) {
        let byKey = Dictionary(uniqueKeysWithValues: library.items.map { (BingoPrng.getItemKey($0), $0) })
        let currentKey = drawnKeys.last
        let currentItem = currentKey.flatMap { byKey[$0] }
        let playBase = getPlayBaseURL().trimmingCharacters(in: CharacterSet(charactersIn: "/"))

        let currentImageUrl: String
        if let ref = currentItem?.imageRef, !ref.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            currentImageUrl = resolveAssetUrl(ref)
        } else {
            currentImageUrl = ""
        }

        var payload: [String: Any] = [
            "drawnKeys": drawnKeys,
            "currentImageUrl": currentImageUrl,
            "clearOverlay": true
        ]

        if let currentKey {
            payload["currentKey"] = currentKey
        }
        if let gameCode {
            payload["gameCode"] = gameCode
            payload["joinUrl"] = "\(playBase)/play/?code=\(Self.encodeQueryValue(gameCode))"
            payload["joinUrlShort"] = Self.joinUrlShort(from: playBase)
        }
        if let showQrLobby { payload["showQrLobby"] = showQrLobby }
        if let showColumn { payload["showColumn"] = showColumn }
        if let waitToShowColumn { payload["waitToShowColumn"] = waitToShowColumn }
        if let showLabel { payload["showLabel"] = showLabel }
        if let waitToShowLabel { payload["waitToShowLabel"] = waitToShowLabel }
        if let showNumber { payload["showNumber"] = showNumber }
        if let includeCurrentInHistory { payload["includeCurrentInHistory"] = includeCurrentInHistory }
        if let players { payload["players"] = Self.buildPlayersPayload(players) }
        if let autoDrawTimer { payload["autoDrawTimer"] = Self.buildAutoDrawTimerPayload(autoDrawTimer) }

        sendEnvelope(type: "DRAW_UPDATE", payload: payload)
    }

    public func sendAutoDrawTimer(active: Bool, paused: Bool, durationSec: Int, remainingSec: Int) {
        sendEnvelope(
            type: "AUTO_DRAW_TIMER",
            payload: Self.buildAutoDrawTimerPayload(
                AutoDrawTimerPayload(
                    active: active,
                    paused: paused,
                    durationSec: durationSec,
                    remainingSec: remainingSec
                )
            )
        )
    }

    public func sendPauseState(paused: Bool, showOverlay: Bool, autoDrawTimer: AutoDrawTimerPayload? = nil) {
        var payload: [String: Any] = [
            "paused": paused,
            "showOverlay": showOverlay
        ]
        if let autoDrawTimer {
            payload["autoDrawTimer"] = Self.buildAutoDrawTimerPayload(autoDrawTimer)
        }
        sendEnvelope(type: "PAUSE_STATE", payload: payload)
    }

    public func sendClaimVerifying(claimId: Int64, playerName: String, durationMs: Int64 = 3000) {
        sendEnvelope(
            type: "CLAIM_VERIFYING",
            payload: [
                "claimId": claimId,
                "playerName": playerName,
                "durationMs": durationMs
            ]
        )
    }

    public func sendClaimFalseX(
        claimId: Int64,
        playerName: String,
        xFlashMs: Int64 = 700,
        noBingoMs: Int64 = 2000
    ) {
        sendEnvelope(
            type: "CLAIM_FALSE_X",
            payload: [
                "claimId": claimId,
                "playerName": playerName,
                "xFlashMs": xFlashMs,
                "noBingoMs": noBingoMs
            ]
        )
    }

    public func sendVerifyOverlay(
        result: VerificationResult?,
        playerName: String? = nil,
        winningCards: [WinningCardDisplayItem] = []
    ) {
        sendEnvelope(
            type: "VERIFY_OVERLAY",
            payload: Self.buildVerifyOverlayPayload(
                result: result,
                playerName: playerName,
                winningCards: winningCards
            )
        )
    }

    public func sendRoundSummary(
        roundNumber: Int,
        winners: [RoundWinnerDisplayItem],
        sessionEnded: Bool = false
    ) {
        sendEnvelope(
            type: "ROUND_SUMMARY",
            payload: Self.buildRoundSummaryPayload(
                roundNumber: roundNumber,
                winners: winners,
                sessionEnded: sessionEnded
            )
        )
    }

    public func sendDisplaySettings(
        _ settings: DisplaySettings,
        showColumn: Bool? = nil,
        waitToShowColumn: Bool? = nil,
        showLabel: Bool? = nil,
        waitToShowLabel: Bool? = nil,
        showNumber: Bool? = nil,
        includeCurrentInHistory: Bool? = nil
    ) {
        sendEnvelope(
            type: "DISPLAY_SETTINGS",
            payload: Self.buildDisplaySettingsPayload(
                settings,
                showColumn: showColumn,
                waitToShowColumn: waitToShowColumn,
                showLabel: showLabel,
                waitToShowLabel: waitToShowLabel,
                showNumber: showNumber,
                includeCurrentInHistory: includeCurrentInHistory
            )
        )
    }

    public func sendStandby() {
        sendEnvelope(
            type: "STANDBY",
            payload: [
                "title": "Spotlight Bingo",
                "subtitle": "Connected to TV · Waiting for the caller to select a game…",
                "pill": "Ready for Next Game"
            ]
        )
    }

    public func disconnect() {
        sendEnvelope(type: "EXIT", payload: [:])
        #if canImport(GoogleCast)
        if GCKCastContext.isSharedInstanceInitialized() {
            _ = GCKCastContext.sharedInstance().sessionManager.endSessionAndStopCasting(true)
        }
        detachSession()
        #endif
    }

    // MARK: - Session Management

    #if canImport(GoogleCast)
    private func attachSession(_ session: GCKCastSession) {
        if let prevSession = activeSession, let prevChannel = activeChannel {
            prevSession.remove(prevChannel)
        }
        activeSession = session
        let channel = BingoCastChannel(namespace: namespace) { [weak self] in
            Task { @MainActor [weak self] in
                self?.onRequestFullSync?()
            }
        }
        session.add(channel)
        activeChannel = channel

        let friendly = session.device.friendlyName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        connected = true
        connecting = false
        deviceName = friendly.isEmpty ? "Chromecast TV" : friendly

        startPingLoop()
        onRequestFullSync?()
    }

    private func detachSession() {
        pingTask?.cancel()
        pingTask = nil
        if let prevSession = activeSession, let prevChannel = activeChannel {
            prevSession.remove(prevChannel)
        }
        activeSession = nil
        activeChannel = nil
        connected = false
        connecting = false
        deviceName = ""
    }
    #endif
}

#if canImport(GoogleCast)
extension BingoCastManager: GCKSessionManagerListener {
    nonisolated public func sessionManager(_ sessionManager: GCKSessionManager, willStart session: GCKCastSession) {
        let name = session.device.friendlyName ?? ""
        Task { @MainActor in
            self.connected = false
            self.connecting = true
            self.deviceName = name
        }
    }

    nonisolated public func sessionManager(_ sessionManager: GCKSessionManager, didStart session: GCKCastSession) {
        Task { @MainActor in
            self.attachSession(session)
        }
    }

    nonisolated public func sessionManager(_ sessionManager: GCKSessionManager, willResumeCastSession session: GCKCastSession) {
        let name = session.device.friendlyName ?? ""
        Task { @MainActor in
            self.connected = false
            self.connecting = true
            self.deviceName = name
        }
    }

    nonisolated public func sessionManager(_ sessionManager: GCKSessionManager, didResumeCastSession session: GCKCastSession) {
        Task { @MainActor in
            self.attachSession(session)
        }
    }

    nonisolated public func sessionManager(
        _ sessionManager: GCKSessionManager,
        didEnd session: GCKCastSession,
        withError error: (any Error)?
    ) {
        Task { @MainActor in
            self.detachSession()
        }
    }

    nonisolated public func sessionManager(
        _ sessionManager: GCKSessionManager,
        didFailToStart session: GCKCastSession,
        withError error: any Error
    ) {
        Task { @MainActor in
            self.detachSession()
        }
    }

    nonisolated public func sessionManager(
        _ sessionManager: GCKSessionManager,
        didFailToResumeCastSession session: GCKCastSession,
        withError error: any Error
    ) {
        Task { @MainActor in
            self.detachSession()
        }
    }
}

/// SwiftUI wrapper around the official Google Cast button (`GCKUICastButton`).
public struct CastButtonView: UIViewRepresentable {
    public var tintColor: Color

    public init(tintColor: Color = .white) {
        self.tintColor = tintColor
    }

    public func makeUIView(context: Context) -> GCKUICastButton {
        let button = GCKUICastButton(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
        button.tintColor = UIColor(tintColor)
        return button
    }

    public func updateUIView(_ uiView: GCKUICastButton, context: Context) {
        uiView.tintColor = UIColor(tintColor)
    }
}
#else
/// Fallback placeholder when building without the GoogleCast SDK linked (e.g., host-side previews).
public struct CastButtonView: View {
    public var tintColor: Color

    public init(tintColor: Color = .white) {
        self.tintColor = tintColor
    }

    public var body: some View {
        EmptyView()
    }
}
#endif
