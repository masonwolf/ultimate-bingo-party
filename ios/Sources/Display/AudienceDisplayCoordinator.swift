import Combine
import Foundation

/// Coordinates Dual TV Output across AirPlay / HDMI External Display and Google Chromecast
/// behind a single published `AudienceDisplayState` and unified caller API.
@MainActor
public final class AudienceDisplayCoordinator: ObservableObject {
    @Published public private(set) var state = AudienceDisplayState()

    public let externalDisplay: ExternalDisplayManager
    public let castManager: BingoCastManager
    private let getPlayBaseURL: () -> String
    private var cancellables = Set<AnyCancellable>()

    public init(
        externalDisplay: ExternalDisplayManager? = nil,
        castManager: BingoCastManager,
        getPlayBaseURL: @escaping () -> String = { AppConfig.current.playBaseURL }
    ) {
        self.externalDisplay = externalDisplay ?? .shared
        self.castManager = castManager
        self.getPlayBaseURL = getPlayBaseURL

        bindState()
    }

    private func bindState() {
        Publishers.CombineLatest4(
            externalDisplay.$isConnected,
            externalDisplay.$activeGameCode,
            castManager.$connected,
            Publishers.CombineLatest(castManager.$connecting, castManager.$deviceName)
        )
        .receive(on: RunLoop.main)
        .sink { [weak self] airPlayConnected, externalGameCode, castConnected, castMeta in
            guard let self else { return }
            let nextGameCode = externalGameCode ?? self.state.activeGameCode
            self.state = AudienceDisplayState(
                airPlayConnected: airPlayConnected,
                chromecastConnected: castConnected,
                chromecastConnecting: castMeta.0,
                chromecastDeviceName: castMeta.1,
                activeGameCode: nextGameCode
            )
        }
        .store(in: &cancellables)
    }

    public func syncState(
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
        state.activeGameCode = gameCode

        if let gameCode, !gameCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            externalDisplay.showGameDisplay(playBaseURL: getPlayBaseURL(), gameCode: gameCode)
        } else {
            externalDisplay.showStandby()
        }

        castManager.sendStateSync(
            library: library,
            drawnKeys: drawnKeys,
            gameCode: gameCode,
            displaySettings: displaySettings,
            overlay: overlay,
            players: players,
            showQrLobby: showQrLobby,
            roundNumber: roundNumber,
            roundWinners: roundWinners,
            autoDrawTimer: autoDrawTimer,
            pauseState: pauseState,
            hasFreeSpace: hasFreeSpace,
            showColumn: showColumn,
            waitToShowColumn: waitToShowColumn,
            showLabel: showLabel,
            waitToShowLabel: waitToShowLabel,
            showNumber: showNumber,
            includeCurrentInHistory: includeCurrentInHistory,
            finalDrawCompleted: finalDrawCompleted,
            finalDrawCompletedAtMs: finalDrawCompletedAtMs,
            remoteOverlayState: remoteOverlayState
        )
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
        if let gameCode, !gameCode.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            state.activeGameCode = gameCode
            externalDisplay.showGameDisplay(playBaseURL: getPlayBaseURL(), gameCode: gameCode)
        }

        castManager.sendDrawUpdate(
            library: library,
            drawnKeys: drawnKeys,
            gameCode: gameCode,
            showQrLobby: showQrLobby,
            players: players,
            autoDrawTimer: autoDrawTimer,
            showColumn: showColumn,
            waitToShowColumn: waitToShowColumn,
            showLabel: showLabel,
            waitToShowLabel: waitToShowLabel,
            showNumber: showNumber,
            includeCurrentInHistory: includeCurrentInHistory
        )
    }

    public func sendAutoDrawTimer(active: Bool, paused: Bool, durationSec: Int, remainingSec: Int) {
        castManager.sendAutoDrawTimer(
            active: active,
            paused: paused,
            durationSec: durationSec,
            remainingSec: remainingSec
        )
    }

    public func sendPauseState(paused: Bool, showOverlay: Bool, autoDrawTimer: AutoDrawTimerPayload? = nil) {
        castManager.sendPauseState(paused: paused, showOverlay: showOverlay, autoDrawTimer: autoDrawTimer)
    }

    public func sendClaimVerifying(claimId: Int64, playerName: String, durationMs: Int64 = 3000) {
        castManager.sendClaimVerifying(claimId: claimId, playerName: playerName, durationMs: durationMs)
    }

    public func sendClaimFalseX(
        claimId: Int64,
        playerName: String,
        xFlashMs: Int64 = 700,
        noBingoMs: Int64 = 2000
    ) {
        castManager.sendClaimFalseX(
            claimId: claimId,
            playerName: playerName,
            xFlashMs: xFlashMs,
            noBingoMs: noBingoMs
        )
    }

    public func sendVerifyOverlay(
        result: VerificationResult?,
        playerName: String? = nil,
        winningCards: [WinningCardDisplayItem] = []
    ) {
        castManager.sendVerifyOverlay(result: result, playerName: playerName, winningCards: winningCards)
    }

    public func sendRoundSummary(
        roundNumber: Int,
        winners: [RoundWinnerDisplayItem],
        sessionEnded: Bool = false
    ) {
        castManager.sendRoundSummary(roundNumber: roundNumber, winners: winners, sessionEnded: sessionEnded)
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
        castManager.sendDisplaySettings(
            settings,
            showColumn: showColumn,
            waitToShowColumn: waitToShowColumn,
            showLabel: showLabel,
            waitToShowLabel: waitToShowLabel,
            showNumber: showNumber,
            includeCurrentInHistory: includeCurrentInHistory
        )
    }

    public func sendStandby() {
        state.activeGameCode = nil
        externalDisplay.showStandby()
        castManager.sendStandby()
    }

    public func disconnectCast() {
        castManager.disconnect()
    }
}
