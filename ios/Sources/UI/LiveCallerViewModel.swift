import Combine
import Foundation

@MainActor
public final class LiveCallerViewModel: ObservableObject {
    @Published public var library: BingoLibrary? = nil
    @Published public var activeSession: GameSession? = nil
    @Published public var user: UserProfile? = nil
    @Published public var displaySettings: DisplaySettings = DisplaySettings()
    @Published public var drawnKeys: [String] = []
    @Published public var sessionIssuedSeeds: [String: IssuedSeedEntry] = [:]
    @Published public var sessionSeedCounts: SeedCounts = SeedCounts()
    @Published public var sessionHasFreeSpace: Bool = true
    @Published public var lobbyPlayers: [LobbyPlayer] = []
    @Published public var roundNumber: Int = 1
    @Published public var roundWinners: [RoundWinner] = []
    @Published public var verifyResult: VerificationResult? = nil
    @Published public var postBingoWinner: PostBingoWinnerState? = nil
    @Published public var activeClaimBanner: String? = nil
    @Published public var roundSummaryMode: Bool = false

    // Display & Call Reveal controls
    @Published public var showFlashboard: Bool = true
    @Published public var showHistory: Bool = false
    @Published public var showQrLobby: Bool = true
    @Published public var showCallColumn: Bool = true
    @Published public var waitToShowCallColumn: Bool = false
    @Published public var showCallLabel: Bool = true
    @Published public var waitToShowCallLabel: Bool = false
    @Published public var showCallNumber: Bool = false
    @Published public var includeCurrentInHistory: Bool = true

    // Timed Auto-Draw & Pause
    @Published public var timedDrawsEnabled: Bool = false
    @Published public var autoDrawSeconds: Int = 15
    @Published public var autoDrawRunning: Bool = false
    @Published public var autoDrawRemainingSec: Int = 15
    @Published public var gamePaused: Bool = false
    @Published public var pauseOverlayVisible: Bool = false

    // Play-Along Host Cards
    @Published public var playAlongEnabled: Bool = false
    @Published public var hostPlayerName: String = ""
    @Published public var hostPlayerToken: String? = nil
    @Published public var hostSeeds: [Int64] = []
    @Published public var hostWonSeeds: Set<Int64> = []
    @Published public var hostDaubedKeysBySeed: [Int64: Set<String>] = [:]
    @Published public var isPlayAlongPlaying: Bool = false

    // Sync & UI state
    @Published public var stateVersion: Int = 0
    @Published public var drawInFlight: Bool = false
    @Published public var busy: Bool = false
    @Published public var errorMessage: String? = nil
    @Published public var statusToast: String? = nil

    public let api: BingoApiServicing
    public let tokenStore: TokenStoring
    public let displayCoordinator: AudienceDisplayCoordinator

    // Internal background tasks & tracking
    private var cancellables = Set<AnyCancellable>()
    private var wasAnyDisplayConnected: Bool = false
    private var sessionPollTask: Task<Void, Never>?
    private var ledgerPollTask: Task<Void, Never>?
    private var autoDrawTask: Task<Void, Never>?
    private var claimQueueTask: Task<Void, Never>?
    private var maxCardsSaveTask: Task<Void, Never>?
    private var pendingClaimQueue: [PendingBingoClaim] = []
    private var processedClaimIds: Set<Int64> = []
    private var enqueuedClaimIds: Set<Int64> = []
    private var wasRunningBeforePause: Bool = false
    private var localRoundSummaryRound: Int? = nil
    private var cachedPartitionedLibId: Int?
    private var cachedPartitionedItemCount: Int = -1
    private var cachedPartition: BingoPrng.PartitionResult?

    public init(
        api: BingoApiServicing,
        tokenStore: TokenStoring,
        displayCoordinator: AudienceDisplayCoordinator
    ) {
        self.api = api
        self.tokenStore = tokenStore
        self.displayCoordinator = displayCoordinator
        self.hostPlayerName = tokenStore.getHostPlayerName()
        self.wasAnyDisplayConnected = displayCoordinator.state.isAnyConnected

        displayCoordinator.$state
            .receive(on: RunLoop.main)
            .sink { [weak self] nextState in
                guard let self else { return }
                let nowConnected = nextState.isAnyConnected
                if !self.wasAnyDisplayConnected && nowConnected {
                    self.showFlashboard = false
                }
                self.wasAnyDisplayConnected = nowConnected
            }
            .store(in: &cancellables)
    }

    deinit {
        sessionPollTask?.cancel()
        ledgerPollTask?.cancel()
        autoDrawTask?.cancel()
        claimQueueTask?.cancel()
    }

    // MARK: - Computed Helpers

    public var currentDrawnItem: BingoItem? {
        guard let library, let lastKey = drawnKeys.last else { return nil }
        return library.items.first { BingoPrng.getItemKey($0) == lastKey }
    }

    public var currentDrawnColumnIndex: Int? {
        guard let lastKey = drawnKeys.last, let part = partitionedLibrary else { return nil }
        return part.columnByKey[lastKey]
    }

    public var partitionedLibrary: BingoPrng.PartitionResult? {
        guard let library else { return nil }
        if cachedPartitionedLibId == library.id && cachedPartitionedItemCount == library.items.count,
           let cachedPartition {
            return cachedPartition
        }
        let computed = BingoPrng.partitionLibraryIntoColumns(library.items)
        cachedPartitionedLibId = library.id
        cachedPartitionedItemCount = library.items.count
        cachedPartition = computed
        return computed
    }

    public var isAllDrawn: Bool {
        guard let library, !library.items.isEmpty else { return false }
        let drawnSet = Set(drawnKeys)
        return library.items.allSatisfy { drawnSet.contains(BingoPrng.getItemKey($0)) }
    }

    public func buildJoinUrl() -> String? {
        guard let code = activeSession?.code.trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty else {
            return nil
        }
        let base = api.config.playBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !base.isEmpty else { return nil }
        let encoded = code.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? code
        return "\(base)/play/?code=\(encoded)"
    }

    public func resolveAssetUrl(_ ref: String) -> String {
        api.resolveAssetUrl(ref)
    }

    // MARK: - Lifecycle

    public func attach(library: BingoLibrary, session: GameSession?, user: UserProfile?) {
        stopBackgroundTasks()
        clearClaimTracking()

        self.library = library
        self.activeSession = session
        self.user = user
        self.displaySettings = user?.displaySettings ?? DisplaySettings()
        self.cachedPartitionedLibId = nil
        self.cachedPartitionedItemCount = -1
        self.cachedPartition = nil
        self.errorMessage = nil
        self.statusToast = nil
        self.verifyResult = nil
        self.postBingoWinner = nil
        self.activeClaimBanner = nil
        self.roundSummaryMode = false
        self.localRoundSummaryRound = nil
        self.gamePaused = false
        self.pauseOverlayVisible = false
        self.autoDrawRunning = false
        self.lobbyPlayers = []
        self.roundWinners = []
        self.sessionIssuedSeeds = [:]
        self.sessionSeedCounts = session?.seedCounts ?? SeedCounts()
        self.hostPlayerToken = nil
        self.hostSeeds = []
        self.hostWonSeeds = []
        self.hostDaubedKeysBySeed = [:]
        self.isPlayAlongPlaying = false

        if hostPlayerName.isEmpty {
            let stored = tokenStore.getHostPlayerName()
            if !stored.isEmpty {
                hostPlayerName = stored
            } else if let uname = user?.username, !uname.isEmpty {
                hostPlayerName = uname
            }
        }

        // Hydrate call reveal from session callerState if present, else library defaults
        let libReveal = library.callReveal
        if let session {
            self.sessionHasFreeSpace = session.hasFreeSpace
            self.drawnKeys = session.drawnKeys
            self.roundNumber = max(1, session.roundNumber)
            self.stateVersion = session.stateVersion
            self.showQrLobby = session.showQrLobby
            self.playAlongEnabled = session.playAlongEnabled
            let secs = session.autoDrawSeconds ?? session.callerState?.autoDrawSeconds ?? 15
            self.autoDrawSeconds = max(3, min(180, secs))
            self.autoDrawRemainingSec = self.autoDrawSeconds

            if let cs = session.callerState {
                self.showCallColumn = cs.showColumn
                self.waitToShowCallColumn = cs.waitToShowColumn
                self.showCallLabel = cs.showLabel
                self.waitToShowCallLabel = cs.waitToShowLabel
                self.showCallNumber = cs.showNumber
                self.includeCurrentInHistory = cs.includeCurrentInHistory
                self.showQrLobby = cs.showQrLobby
                self.timedDrawsEnabled = cs.timedDrawsEnabled
                self.pauseOverlayVisible = cs.pauseOverlayVisible
                self.gamePaused = cs.timerPaused || cs.pauseOverlayVisible
                self.roundSummaryMode = cs.roundSummary != nil
            } else {
                self.showCallColumn = libReveal.showColumn
                self.waitToShowCallColumn = libReveal.waitToShowColumn
                self.showCallLabel = libReveal.showLabel
                self.waitToShowCallLabel = libReveal.waitToShowLabel
                self.showCallNumber = libReveal.showNumber
                self.includeCurrentInHistory = libReveal.includeCurrentInHistory
                self.timedDrawsEnabled = (session.autoDrawSeconds ?? 0) > 0
            }
        } else {
            self.sessionHasFreeSpace = library.hasFreeSpace
            self.drawnKeys = tokenStore.loadLocalDraws(libraryId: library.id)
            self.roundNumber = 1
            self.stateVersion = 0
            self.showQrLobby = true
            self.playAlongEnabled = false
            self.timedDrawsEnabled = false
            self.autoDrawSeconds = 15
            self.autoDrawRemainingSec = 15
            self.showCallColumn = libReveal.showColumn
            self.waitToShowCallColumn = libReveal.waitToShowColumn
            self.showCallLabel = libReveal.showLabel
            self.waitToShowCallLabel = libReveal.waitToShowLabel
            self.showCallNumber = libReveal.showNumber
            self.includeCurrentInHistory = libReveal.includeCurrentInHistory
        }

        self.showFlashboard = !displayCoordinator.state.isAnyConnected

        pushFullDisplaySync()

        if activeSession != nil {
            startPollingLoops()
        }
    }

    public func detach() {
        stopBackgroundTasks()
        clearClaimTracking()
        localRoundSummaryRound = nil
        autoDrawRunning = false
        displayCoordinator.sendStandby()
    }

    // MARK: - Session & Round Controls

    public func publishGameCode(forceNewCode: Bool = false) async {
        guard let library else { return }
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let previousCode = activeSession?.code
            let published = try await api.publishSession(
                libraryId: library.id,
                code: forceNewCode ? nil : previousCode,
                oldCode: forceNewCode ? previousCode : nil,
                forceNewCode: forceNewCode,
                cardPriceCents: displaySettings.cardPriceCents,
                maxCardsPerPlayer: displaySettings.maxCardsPerPlayer,
                drawnKeys: forceNewCode ? [] : drawnKeys,
                showQrLobby: showQrLobby,
                playAlongEnabled: playAlongEnabled,
                autoDrawSeconds: timedDrawsEnabled ? autoDrawSeconds : nil,
                hasFreeSpace: sessionHasFreeSpace
            )
            activeSession = published
            sessionHasFreeSpace = published.hasFreeSpace
            drawnKeys = published.drawnKeys
            roundNumber = max(1, published.roundNumber)
            stateVersion = published.stateVersion
            sessionSeedCounts = published.seedCounts
            if forceNewCode {
                roundWinners = []
                lobbyPlayers = []
                sessionIssuedSeeds = [:]
                verifyResult = nil
                postBingoWinner = nil
                roundSummaryMode = false
                localRoundSummaryRound = nil
                clearClaimTracking()
                resetHostPlayAlongState()
            }
            statusToast = forceNewCode
                ? "New game code: \(published.code)"
                : "Live game code: \(published.code)"
            pushFullDisplaySync()
            startPollingLoops()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func endCurrentSession() async {
        guard let code = activeSession?.code else { return }
        busy = true
        errorMessage = nil
        defer { busy = false }

        stopBackgroundTasks()
        autoDrawRunning = false

        let endedRoundNumber = roundNumber
        let endedWinners = buildRoundWinnerDisplayItems()

        do {
            try await api.endSession(code: code)
            activeSession = nil
            lobbyPlayers = []
            sessionIssuedSeeds = [:]
            sessionSeedCounts = SeedCounts()
            roundWinners = []
            postBingoWinner = nil
            verifyResult = nil
            activeClaimBanner = nil
            roundSummaryMode = false
            localRoundSummaryRound = nil
            gamePaused = false
            pauseOverlayVisible = false
            resetHostPlayAlongState()
            clearClaimTracking()
            statusToast = "Ended session \(code)"
            displayCoordinator.externalDisplay.showStandby()
            displayCoordinator.sendRoundSummary(
                roundNumber: endedRoundNumber,
                winners: endedWinners,
                sessionEnded: true
            )
        } catch {
            errorMessage = error.localizedDescription
            startPollingLoops()
        }
    }

    public func startNewRound(keepCards: Bool = false) async {
        guard let library else { return }
        pauseAutoDrawLoop()
        clearClaimTracking()
        verifyResult = nil
        postBingoWinner = nil
        activeClaimBanner = nil
        roundSummaryMode = false
        localRoundSummaryRound = nil
        gamePaused = false
        pauseOverlayVisible = false
        autoDrawRemainingSec = autoDrawSeconds

        if let code = activeSession?.code {
            busy = true
            errorMessage = nil
            defer { busy = false }

            do {
                let updated = try await api.startNewRound(
                    code: code,
                    showQrLobby: showQrLobby,
                    playAlongEnabled: playAlongEnabled,
                    autoDrawSeconds: timedDrawsEnabled ? autoDrawSeconds : nil,
                    libraryId: library.id,
                    hasFreeSpace: sessionHasFreeSpace,
                    keepCards: keepCards
                )
                activeSession = updated
                drawnKeys = updated.drawnKeys
                roundNumber = max(1, updated.roundNumber)
                stateVersion = updated.stateVersion
                roundWinners = []
                hostWonSeeds = []
                hostDaubedKeysBySeed = [:]
                if !keepCards {
                    sessionIssuedSeeds = [:]
                    sessionSeedCounts = updated.seedCounts
                    resetHostPlayAlongState()
                }
                statusToast = "Round \(roundNumber) started"
                pushFullDisplaySync()
            } catch {
                errorMessage = error.localizedDescription
            }
        } else {
            drawnKeys = []
            roundNumber += 1
            roundWinners = []
            tokenStore.saveLocalDraws(libraryId: library.id, drawnKeys: [])
            statusToast = "Round \(roundNumber) started"
            pushFullDisplaySync()
        }
    }

    // MARK: - Calling

    public func drawNext(reason: String = "manual") async {
        guard let library, !drawInFlight else { return }
        guard !isAllDrawn else {
            pauseAutoDrawLoop()
            statusToast = "All items have been drawn."
            return
        }

        drawInFlight = true
        errorMessage = nil
        defer { drawInFlight = false }
        let wasBeforeFirstDraw = drawnKeys.isEmpty

        if let code = activeSession?.code {
            do {
                let resp = try await api.drawNext(
                    code: code,
                    expectedVersion: stateVersion,
                    reason: reason
                )
                if resp.conflict {
                    await pollSessionOnce()
                    return
                }
                if let state = resp.sessionState {
                    applyAuthoritativeState(state)
                } else if let key = resp.drawnKey, !key.isEmpty, !drawnKeys.contains(key) {
                    drawnKeys.append(key)
                } else if !resp.ok, let err = resp.error, !err.isEmpty {
                    errorMessage = err
                    return
                }

                verifyResult = nil
                roundSummaryMode = false
                autoDrawRemainingSec = autoDrawSeconds
                if wasBeforeFirstDraw && playAlongEnabled && !hostSeeds.isEmpty {
                    isPlayAlongPlaying = true
                }
                displayCoordinator.sendDrawUpdate(
                    library: library,
                    drawnKeys: drawnKeys,
                    gameCode: code,
                    showQrLobby: showQrLobby,
                    players: buildLobbyPlayerDisplayItems(),
                    autoDrawTimer: currentAutoDrawTimerPayload(),
                    showColumn: showCallColumn,
                    waitToShowColumn: waitToShowCallColumn,
                    showLabel: showCallLabel,
                    waitToShowLabel: waitToShowCallLabel,
                    showNumber: showCallNumber,
                    includeCurrentInHistory: includeCurrentInHistory
                )
            } catch {
                errorMessage = error.localizedDescription
            }
        } else {
            guard let picked = BingoPrng.drawRandomUnselected(items: library.items, drawnKeys: Set(drawnKeys)) else {
                pauseAutoDrawLoop()
                return
            }
            let key = BingoPrng.getItemKey(picked)
            drawnKeys.append(key)
            tokenStore.saveLocalDraws(libraryId: library.id, drawnKeys: drawnKeys)
            verifyResult = nil
            roundSummaryMode = false
            autoDrawRemainingSec = autoDrawSeconds
            displayCoordinator.sendDrawUpdate(
                library: library,
                drawnKeys: drawnKeys,
                gameCode: nil,
                showQrLobby: showQrLobby,
                players: nil,
                autoDrawTimer: currentAutoDrawTimerPayload(),
                showColumn: showCallColumn,
                waitToShowColumn: waitToShowCallColumn,
                showLabel: showCallLabel,
                waitToShowLabel: waitToShowCallLabel,
                showNumber: showCallNumber,
                includeCurrentInHistory: includeCurrentInHistory
            )
        }
    }

    public func undoLastDraw() async {
        guard let library, !drawnKeys.isEmpty, !drawInFlight else { return }
        drawInFlight = true
        errorMessage = nil
        defer { drawInFlight = false }

        if let code = activeSession?.code {
            do {
                let resp = try await api.undoLastDraw(code: code, expectedVersion: stateVersion)
                if resp.conflict {
                    await pollSessionOnce()
                    return
                }
                if let state = resp.sessionState {
                    applyAuthoritativeState(state)
                } else if resp.ok {
                    drawnKeys.removeLast()
                } else if let err = resp.error, !err.isEmpty {
                    errorMessage = err
                    return
                }
                displayCoordinator.sendDrawUpdate(
                    library: library,
                    drawnKeys: drawnKeys,
                    gameCode: code,
                    showQrLobby: showQrLobby,
                    players: buildLobbyPlayerDisplayItems(),
                    autoDrawTimer: currentAutoDrawTimerPayload(),
                    showColumn: showCallColumn,
                    waitToShowColumn: waitToShowCallColumn,
                    showLabel: showCallLabel,
                    waitToShowLabel: waitToShowCallLabel,
                    showNumber: showCallNumber,
                    includeCurrentInHistory: includeCurrentInHistory
                )
            } catch {
                errorMessage = error.localizedDescription
            }
        } else {
            drawnKeys.removeLast()
            tokenStore.saveLocalDraws(libraryId: library.id, drawnKeys: drawnKeys)
            displayCoordinator.sendDrawUpdate(
                library: library,
                drawnKeys: drawnKeys,
                gameCode: nil,
                showQrLobby: showQrLobby,
                players: nil,
                autoDrawTimer: currentAutoDrawTimerPayload(),
                showColumn: showCallColumn,
                waitToShowColumn: waitToShowCallColumn,
                showLabel: showCallLabel,
                waitToShowLabel: waitToShowCallLabel,
                showNumber: showCallNumber,
                includeCurrentInHistory: includeCurrentInHistory
            )
        }
    }

    public func resetLocalGame() async {
        guard let library else { return }
        pauseAutoDrawLoop()
        drawnKeys = []
        verifyResult = nil
        postBingoWinner = nil
        roundSummaryMode = false
        gamePaused = false
        pauseOverlayVisible = false
        autoDrawRemainingSec = autoDrawSeconds
        tokenStore.saveLocalDraws(libraryId: library.id, drawnKeys: [])
        pushFullDisplaySync()
        statusToast = "Draws reset"
    }

    // MARK: - Verification

    static func mergeRoundWinnersWithLocalPaper(
        existing: [RoundWinner],
        polled: [RoundWinner],
        currentRound: Int,
        polledRound: Int,
        hadDraws: Bool,
        polledDrawnCount: Int
    ) -> [RoundWinner] {
        let resetToEmpty = hadDraws && polledDrawnCount == 0
        if polledRound != currentRound || resetToEmpty {
            return polled
        }
        let polledSeeds = Set(polled.compactMap(\.winningSeed))
        let localPaper = existing.filter { w in
            w.claimId < 0 && w.winningSeed.map { !polledSeeds.contains($0) } == true
        }
        return localPaper.isEmpty ? polled : polled + localPaper
    }

    public func verifyCard(rawSeed: String) {
        guard let library else { return }
        errorMessage = nil

        let paperSeeds = Set(library.paperSeeds)
        let parsedSeed = BingoPrng.parseSeedInput(rawSeed)
        let freeSpace = parsedSeed.flatMap { library.paperSeedHasFreeSpace($0) } ?? sessionHasFreeSpace

        do {
            let result = try BingoPrng.verifyCardBingo(
                items: library.items,
                rawSeed: rawSeed,
                drawnKeys: Set(drawnKeys),
                freeSpace: freeSpace,
                paperSeeds: paperSeeds,
                sessionSeeds: sessionIssuedSeeds
            )
            verifyResult = result
            if result.hasBingo && result.isRegistered && !roundWinners.contains(where: { $0.winningSeed == result.seed }) {
                let linesText = result.winningLines.count > 1
                    ? "Multiple"
                    : result.winningLines.map(\.name).joined(separator: ", ")
                roundWinners.append(
                    RoundWinner(
                        claimId: -result.seed,
                        displayName: "Card #\(result.seed)",
                        winningSeed: result.seed,
                        winningDetail: linesText.isEmpty ? nil : .string(linesText)
                    )
                )
            }
            displayCoordinator.sendVerifyOverlay(result: result)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func dismissVerification() {
        verifyResult = nil
        displayCoordinator.sendVerifyOverlay(result: nil)
    }

    // MARK: - Timed Auto-Draw & Pause

    public func setMaxCardsPerPlayer(_ count: Int) {
        let clamped = max(1, min(20, count))
        guard displaySettings.maxCardsPerPlayer != clamped else { return }
        var updated = displaySettings
        updated.maxCardsPerPlayer = clamped
        displaySettings = updated
        if var u = user {
            u.displaySettings = updated
            user = u
        }
        maxCardsSaveTask?.cancel()
        maxCardsSaveTask = Task { [weak self] in
            guard let self, !Task.isCancelled else { return }
            _ = try? await self.api.saveDisplaySettings(updated)
            guard !Task.isCancelled else { return }
            if let lib = self.library, self.activeSession != nil {
                if let refreshed = try? await self.api.publishSession(
                    libraryId: lib.id,
                    forceNewCode: false,
                    cardPriceCents: updated.cardPriceCents,
                    maxCardsPerPlayer: clamped,
                    drawnKeys: self.drawnKeys,
                    showQrLobby: self.showQrLobby,
                    playAlongEnabled: self.playAlongEnabled,
                    autoDrawSeconds: self.timedDrawsEnabled ? self.autoDrawSeconds : nil,
                    hasFreeSpace: self.sessionHasFreeSpace
                ), !Task.isCancelled {
                    self.activeSession = refreshed
                    self.sessionSeedCounts = refreshed.seedCounts
                }
            }
        }
    }

    public func setTimedDrawsEnabled(_ enabled: Bool) {
        timedDrawsEnabled = enabled
        if !enabled {
            pauseAutoDrawLoop()
        } else {
            autoDrawRemainingSec = autoDrawSeconds
        }
        syncCallerStatePatch([
            "timedDrawsEnabled": .bool(enabled),
            "autoDrawSeconds": .int(autoDrawSeconds),
            "timerActive": .bool(autoDrawRunning),
            "timerPaused": .bool(gamePaused)
        ])
        displayCoordinator.sendAutoDrawTimer(
            active: autoDrawRunning,
            paused: gamePaused,
            durationSec: autoDrawSeconds,
            remainingSec: autoDrawRemainingSec
        )
    }

    public func setAutoDrawSeconds(_ seconds: Int) {
        let clamped = max(3, min(180, seconds))
        autoDrawSeconds = clamped
        if !autoDrawRunning {
            autoDrawRemainingSec = clamped
        }
        syncCallerStatePatch([
            "autoDrawSeconds": .int(clamped)
        ])
        displayCoordinator.sendAutoDrawTimer(
            active: autoDrawRunning,
            paused: gamePaused,
            durationSec: autoDrawSeconds,
            remainingSec: autoDrawRemainingSec
        )
    }

    public func toggleAutoDrawPlayPause() {
        if autoDrawRunning {
            pauseAutoDrawLoop()
            gamePaused = true
            syncCallerStatePatch([
                "timerActive": .bool(false),
                "timerPaused": .bool(true),
                "timerRemainingMs": .int(autoDrawRemainingSec * 1000)
            ])
            displayCoordinator.sendAutoDrawTimer(
                active: false,
                paused: true,
                durationSec: autoDrawSeconds,
                remainingSec: autoDrawRemainingSec
            )
        } else {
            if !timedDrawsEnabled {
                timedDrawsEnabled = true
            }
            gamePaused = false
            pauseOverlayVisible = false
            if autoDrawRemainingSec <= 0 {
                autoDrawRemainingSec = autoDrawSeconds
            }
            if playAlongEnabled && !hostSeeds.isEmpty {
                isPlayAlongPlaying = true
            }
            startAutoDrawLoop()
            syncCallerStatePatch([
                "timedDrawsEnabled": .bool(true),
                "timerActive": .bool(true),
                "timerPaused": .bool(false),
                "pauseOverlayVisible": .bool(false),
                "timerRemainingMs": .int(autoDrawRemainingSec * 1000)
            ])
            displayCoordinator.sendAutoDrawTimer(
                active: true,
                paused: false,
                durationSec: autoDrawSeconds,
                remainingSec: autoDrawRemainingSec
            )
        }
    }

    public func toggleHostPause() {
        if pauseOverlayVisible || gamePaused {
            pauseOverlayVisible = false
            gamePaused = false
            if wasRunningBeforePause && timedDrawsEnabled {
                startAutoDrawLoop()
            }
            wasRunningBeforePause = false
        } else {
            wasRunningBeforePause = autoDrawRunning
            pauseAutoDrawLoop()
            gamePaused = true
            pauseOverlayVisible = true
        }
        let timerPayload = currentAutoDrawTimerPayload()
        syncCallerStatePatch([
            "timerActive": .bool(autoDrawRunning),
            "timerPaused": .bool(gamePaused),
            "pauseOverlayVisible": .bool(pauseOverlayVisible)
        ])
        displayCoordinator.sendPauseState(
            paused: gamePaused,
            showOverlay: pauseOverlayVisible,
            autoDrawTimer: timerPayload
        )
    }

    public func dismissPauseOverlay() {
        pauseOverlayVisible = false
        gamePaused = false
        if wasRunningBeforePause && timedDrawsEnabled {
            startAutoDrawLoop()
        }
        wasRunningBeforePause = false
        syncCallerStatePatch([
            "timerActive": .bool(autoDrawRunning),
            "timerPaused": .bool(false),
            "pauseOverlayVisible": .bool(false)
        ])
        displayCoordinator.sendPauseState(
            paused: false,
            showOverlay: false,
            autoDrawTimer: currentAutoDrawTimerPayload()
        )
    }

    // MARK: - Play-Along

    public func setPlayAlongEnabled(_ enabled: Bool) {
        playAlongEnabled = enabled
        if !enabled {
            isPlayAlongPlaying = false
        }
    }

    public func setHostPlayerName(_ name: String) {
        let clean = String(name.prefix(15))
        hostPlayerName = clean
        tokenStore.saveHostPlayerName(clean)
    }

    public func joinHostForPlayAlong() async {
        guard let code = activeSession?.code else {
            errorMessage = "Publish a live game code before joining play-along."
            return
        }
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            let trimmed = hostPlayerName.trimmingCharacters(in: .whitespacesAndNewlines)
            let result = try await api.hostJoinSession(
                code: code,
                displayName: trimmed.isEmpty ? nil : trimmed,
                playerToken: hostPlayerToken
            )
            hostPlayerToken = result.playerToken
            if !result.displayName.isEmpty {
                hostPlayerName = result.displayName
                tokenStore.saveHostPlayerName(result.displayName)
            }
            hostSeeds = result.seeds
            hostWonSeeds = Set(result.wonSeeds)
            isPlayAlongPlaying = true
            playAlongEnabled = true
            statusToast = "Joined with \(hostSeeds.count) card\(hostSeeds.count == 1 ? "" : "s")"
            await pollSessionOnce()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func openPlayAlongCards() {
        guard !hostSeeds.isEmpty else { return }
        isPlayAlongPlaying = true
    }

    public func returnToControlPanel() {
        isPlayAlongPlaying = false
    }

    public func buildHostPlayAlongURL() -> URL? {
        guard
            let code = activeSession?.code, !code.isEmpty,
            let token = hostPlayerToken, !token.isEmpty,
            !hostSeeds.isEmpty
        else {
            return nil
        }
        let base = api.config.playBaseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?#"))
        let encCode = code.addingPercentEncoding(withAllowedCharacters: allowed) ?? code
        let trimmedName = hostPlayerName.trimmingCharacters(in: .whitespacesAndNewlines)
        let encName = (trimmedName.isEmpty ? "Host" : trimmedName).addingPercentEncoding(withAllowedCharacters: allowed) ?? "Host"
        let seedsStr = hostSeeds.map(String.init).joined(separator: ",")
        let encSeeds = seedsStr.addingPercentEncoding(withAllowedCharacters: allowed) ?? seedsStr
        let encToken = token.addingPercentEncoding(withAllowedCharacters: allowed) ?? token
        return URL(string: "\(base)/play/?code=\(encCode)&embedded=1&hostName=\(encName)&hostSeeds=\(encSeeds)#hostToken=\(encToken)")
    }

    public func exitPlayAlongSeat() async {
        let code = activeSession?.code
        let token = hostPlayerToken
        resetHostPlayAlongState()

        if let code, let token, !token.isEmpty {
            try? await api.leaveSession(code: code, playerToken: token)
            await pollSessionOnce()
        }
    }

    public func toggleHostCardDaub(seed: Int64, key: String) {
        var current = hostDaubedKeysBySeed[seed] ?? Set<String>()
        if current.contains(key) {
            current.remove(key)
        } else {
            current.insert(key)
        }
        hostDaubedKeysBySeed[seed] = current
    }

    public func submitHostBingoClaim() async {
        guard let code = activeSession?.code, let token = hostPlayerToken, !token.isEmpty else {
            errorMessage = "Join play-along first to claim Bingo."
            return
        }
        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            _ = try await api.submitBingoClaim(code: code, playerToken: token)
            statusToast = "Bingo claim submitted!"
            await pollSessionOnce()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - Post-Bingo Winner Actions

    public func keepPlayingAfterBingo() async {
        postBingoWinner = nil
        verifyResult = nil
        activeClaimBanner = nil
        roundSummaryMode = false
        localRoundSummaryRound = nil
        displayCoordinator.sendVerifyOverlay(result: nil)
        syncCallerStatePatch([
            "overlayId": .null,
            "overlayState": .null,
            "verifyingClaimId": .null
        ])
    }

    public func endRoundWithTrophy() async {
        pauseAutoDrawLoop()
        postBingoWinner = nil
        verifyResult = nil
        activeClaimBanner = nil
        isPlayAlongPlaying = false
        roundSummaryMode = true
        localRoundSummaryRound = roundNumber
        let winners = buildRoundWinnerDisplayItems()
        displayCoordinator.sendRoundSummary(
            roundNumber: roundNumber,
            winners: winners,
            sessionEnded: false
        )
        let winnersJson: [JSONValue] = winners.map { w in
            var obj: [String: JSONValue] = [
                "playerName": .string(w.displayName),
                "displayName": .string(w.displayName)
            ]
            if let seed = w.winningSeed {
                obj["winningSeed"] = .int(Int(seed))
            }
            if !w.linesText.isEmpty {
                obj["linesText"] = .string(w.linesText)
            }
            return .object(obj)
        }
        if let code = activeSession?.code {
            let patch: [String: JSONValue] = [
                "timerActive": .bool(false),
                "roundSummary": .object([
                    "roundNumber": .int(roundNumber),
                    "winners": .array(winnersJson)
                ])
            ]
            if let resp = try? await api.updateCallerState(code: code, patch: patch),
               let state = resp.sessionState {
                stateVersion = max(stateVersion, state.stateVersion)
            }
        }
    }

    // MARK: - Settings

    public func setShowQrLobby(_ show: Bool) {
        showQrLobby = show
        syncCallerStatePatch(["showQrLobby": .bool(show)])
        pushFullDisplaySync()
    }

    public func setSessionHasFreeSpace(_ enabled: Bool) {
        sessionHasFreeSpace = enabled
        pushFullDisplaySync()
    }

    public func updateDisplaySettings(_ settings: DisplaySettings) async {
        displaySettings = settings
        showCallColumn = settings.showCallColumn
        waitToShowCallColumn = settings.waitToShowCallColumn
        showCallLabel = settings.showCallLabel
        waitToShowCallLabel = settings.waitToShowCallLabel
        showCallNumber = settings.showNumberOnOverlay
        includeCurrentInHistory = settings.includeCurrentInHistory

        displayCoordinator.sendDisplaySettings(
            settings,
            showColumn: showCallColumn,
            waitToShowColumn: waitToShowCallColumn,
            showLabel: showCallLabel,
            waitToShowLabel: waitToShowCallLabel,
            showNumber: showCallNumber,
            includeCurrentInHistory: includeCurrentInHistory
        )

        do {
            let saved = try await api.saveDisplaySettings(settings)
            displaySettings = saved
            if var u = user {
                u.displaySettings = saved
                user = u
            }
            statusToast = "Display settings saved"
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    public func updateCallReveal(
        showColumn: Bool? = nil,
        waitToShowColumn: Bool? = nil,
        showLabel: Bool? = nil,
        waitToShowLabel: Bool? = nil,
        showNumber: Bool? = nil,
        includeCurrentInHistory: Bool? = nil
    ) {
        if let showColumn { showCallColumn = showColumn }
        if let waitToShowColumn { waitToShowCallColumn = waitToShowColumn }
        if let showLabel { showCallLabel = showLabel }
        if let waitToShowLabel { waitToShowCallLabel = waitToShowLabel }
        if let showNumber { showCallNumber = showNumber }
        if let includeCurrentInHistory { self.includeCurrentInHistory = includeCurrentInHistory }

        let updatedReveal = CallRevealSettings(
            showColumn: showCallColumn,
            waitToShowColumn: waitToShowCallColumn,
            showLabel: showCallLabel,
            waitToShowLabel: waitToShowCallLabel,
            showNumber: showCallNumber,
            includeCurrentInHistory: self.includeCurrentInHistory
        )
        if var lib = library {
            lib.callReveal = updatedReveal
            library = lib
        }

        displayCoordinator.sendDisplaySettings(
            displaySettings,
            showColumn: showCallColumn,
            waitToShowColumn: waitToShowCallColumn,
            showLabel: showCallLabel,
            waitToShowLabel: waitToShowCallLabel,
            showNumber: showCallNumber,
            includeCurrentInHistory: self.includeCurrentInHistory
        )

        syncCallerStatePatch([
            "showColumn": .bool(showCallColumn),
            "waitToShowColumn": .bool(waitToShowCallColumn),
            "showLabel": .bool(showCallLabel),
            "waitToShowLabel": .bool(waitToShowCallLabel),
            "showNumber": .bool(showCallNumber),
            "includeCurrentInHistory": .bool(self.includeCurrentInHistory)
        ])

        if let libId = library?.id {
            Task { [weak self] in
                guard let self else { return }
                _ = try? await self.api.updateLibraryCallReveal(libraryId: libId, callReveal: updatedReveal)
            }
        }
    }

    // MARK: - Display Sync & Polling

    public func pushFullDisplaySync() {
        guard let library else { return }
        displayCoordinator.syncState(
            library: library,
            drawnKeys: drawnKeys,
            gameCode: activeSession?.code,
            displaySettings: displaySettings,
            overlay: verifyResult,
            players: buildLobbyPlayerDisplayItems(),
            showQrLobby: showQrLobby,
            roundNumber: roundSummaryMode ? roundNumber : nil,
            roundWinners: roundSummaryMode ? buildRoundWinnerDisplayItems() : nil,
            autoDrawTimer: currentAutoDrawTimerPayload(),
            pauseState: PauseStatePayload(paused: gamePaused, showOverlay: pauseOverlayVisible),
            hasFreeSpace: sessionHasFreeSpace,
            showColumn: showCallColumn,
            waitToShowColumn: waitToShowCallColumn,
            showLabel: showCallLabel,
            waitToShowLabel: waitToShowCallLabel,
            showNumber: showCallNumber,
            includeCurrentInHistory: includeCurrentInHistory,
            finalDrawCompleted: isAllDrawn
        )
    }

    public func pollSessionOnce() async {
        guard let code = activeSession?.code else { return }
        do {
            let poll = try await api.pollSession(code: code)
            let prevDrawnCount = drawnKeys.count
            let prevRoundNumber = roundNumber
            let nextRoundNumber = max(1, poll.roundNumber)

            roundWinners = Self.mergeRoundWinnersWithLocalPaper(
                existing: roundWinners,
                polled: poll.roundWinners,
                currentRound: prevRoundNumber,
                polledRound: nextRoundNumber,
                hadDraws: prevDrawnCount > 0,
                polledDrawnCount: poll.drawnKeys.count
            )
            drawnKeys = poll.drawnKeys
            stateVersion = max(stateVersion, poll.stateVersion)
            lobbyPlayers = poll.players
            roundNumber = nextRoundNumber
            showQrLobby = poll.showQrLobby
            sessionHasFreeSpace = poll.hasFreeSpace
            hostWonSeeds = Set(poll.hostWonSeeds)

            let cs = poll.callerState
            showCallColumn = cs.showColumn
            waitToShowCallColumn = cs.waitToShowColumn
            showCallLabel = cs.showLabel
            waitToShowCallLabel = cs.waitToShowLabel
            showCallNumber = cs.showNumber
            includeCurrentInHistory = cs.includeCurrentInHistory
            timedDrawsEnabled = cs.timedDrawsEnabled
            if cs.autoDrawSeconds >= 3 {
                autoDrawSeconds = min(180, cs.autoDrawSeconds)
            }
            pauseOverlayVisible = cs.pauseOverlayVisible
            if nextRoundNumber != prevRoundNumber {
                localRoundSummaryRound = nil
            }
            roundSummaryMode = (cs.roundSummary != nil) || (localRoundSummaryRound == nextRoundNumber)

            if prevDrawnCount == 0 && !drawnKeys.isEmpty && playAlongEnabled && !hostSeeds.isEmpty {
                isPlayAlongPlaying = true
            }

            if drawnKeys.count != prevDrawnCount, let library {
                displayCoordinator.sendDrawUpdate(
                    library: library,
                    drawnKeys: drawnKeys,
                    gameCode: code,
                    showQrLobby: showQrLobby,
                    players: buildLobbyPlayerDisplayItems(),
                    autoDrawTimer: currentAutoDrawTimerPayload(),
                    showColumn: showCallColumn,
                    waitToShowColumn: waitToShowCallColumn,
                    showLabel: showCallLabel,
                    waitToShowLabel: waitToShowCallLabel,
                    showNumber: showCallNumber,
                    includeCurrentInHistory: includeCurrentInHistory
                )
            }

            enqueuePendingClaims(poll.pendingClaims)
        } catch {
            // Silent poll failures prevent noisy toast churn during transient blips
        }
    }

    public func clearError() {
        errorMessage = nil
    }

    public func clearToast() {
        statusToast = nil
    }

    // MARK: - Private Helpers

    private func startPollingLoops() {
        sessionPollTask?.cancel()
        ledgerPollTask?.cancel()

        sessionPollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard !Task.isCancelled, let self, self.activeSession != nil else { break }
                await self.pollSessionOnce()
            }
        }

        ledgerPollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, let code = self.activeSession?.code else { break }
                if let ledger = try? await self.api.getSessionLedger(code: code) {
                    self.sessionIssuedSeeds = ledger.issuedSeeds
                    self.sessionSeedCounts = ledger.seedCounts
                }
                try? await Task.sleep(nanoseconds: 8_000_000_000)
            }
        }
    }

    private func stopBackgroundTasks() {
        sessionPollTask?.cancel()
        sessionPollTask = nil
        ledgerPollTask?.cancel()
        ledgerPollTask = nil
        autoDrawTask?.cancel()
        autoDrawTask = nil
        claimQueueTask?.cancel()
        claimQueueTask = nil
    }

    private func startAutoDrawLoop() {
        autoDrawTask?.cancel()
        autoDrawRunning = true
        autoDrawTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard !Task.isCancelled, let self else { break }
                guard self.autoDrawRunning, !self.gamePaused, !self.pauseOverlayVisible else { continue }
                if self.isAllDrawn {
                    self.pauseAutoDrawLoop()
                    break
                }
                if self.autoDrawRemainingSec > 1 {
                    self.autoDrawRemainingSec -= 1
                } else {
                    self.autoDrawRemainingSec = 0
                    await self.drawNext(reason: "auto")
                    if self.autoDrawRunning {
                        self.autoDrawRemainingSec = self.autoDrawSeconds
                    }
                }
            }
        }
    }

    private func pauseAutoDrawLoop() {
        autoDrawTask?.cancel()
        autoDrawTask = nil
        autoDrawRunning = false
    }

    private func clearClaimTracking() {
        pendingClaimQueue.removeAll()
        processedClaimIds.removeAll()
        enqueuedClaimIds.removeAll()
        claimQueueTask?.cancel()
        claimQueueTask = nil
    }

    private func resetHostPlayAlongState() {
        hostPlayerToken = nil
        hostSeeds = []
        hostWonSeeds = []
        hostDaubedKeysBySeed = [:]
        isPlayAlongPlaying = false
    }

    private func applyAuthoritativeState(_ state: AuthoritativeSessionStateDto) {
        drawnKeys = state.drawnKeys
        stateVersion = max(stateVersion, state.stateVersion)
        roundNumber = max(1, state.roundNumber)
        sessionHasFreeSpace = state.hasFreeSpace
        if var session = activeSession {
            session.drawnKeys = state.drawnKeys
            session.drawnCount = state.drawnCount
            session.stateVersion = state.stateVersion
            session.roundNumber = state.roundNumber
            session.hasFreeSpace = state.hasFreeSpace
            session.started = state.started
            session.callerState = state.callerState
            activeSession = session
        }
    }

    private func syncCallerStatePatch(_ patch: [String: JSONValue]) {
        guard let code = activeSession?.code else { return }
        Task { [weak self] in
            guard let self else { return }
            if let resp = try? await self.api.updateCallerState(code: code, patch: patch),
               let state = resp.sessionState {
                self.stateVersion = max(self.stateVersion, state.stateVersion)
            }
        }
    }

    private func enqueuePendingClaims(_ claims: [PendingBingoClaim]) {
        var added = false
        for claim in claims where claim.status == "pending" {
            if !processedClaimIds.contains(claim.id) && !enqueuedClaimIds.contains(claim.id) {
                pendingClaimQueue.append(claim)
                enqueuedClaimIds.insert(claim.id)
                added = true
            }
        }
        if added && claimQueueTask == nil {
            processClaimQueue()
        }
    }

    private func processClaimQueue() {
        claimQueueTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, !self.pendingClaimQueue.isEmpty else {
                    self?.claimQueueTask = nil
                    break
                }
                let claim = self.pendingClaimQueue.removeFirst()
                await self.verifyAndResolveClaim(claim)
                self.processedClaimIds.insert(claim.id)
                self.enqueuedClaimIds.remove(claim.id)
            }
        }
    }

    private func verifyAndResolveClaim(_ claim: PendingBingoClaim) async {
        guard let library, let code = activeSession?.code else { return }

        wasRunningBeforePause = autoDrawRunning
        pauseAutoDrawLoop()
        activeClaimBanner = "Verifying \(claim.displayName)'s Bingo…"
        displayCoordinator.sendClaimVerifying(claimId: claim.id, playerName: claim.displayName, durationMs: 2500)

        try? await Task.sleep(nanoseconds: 2_500_000_000)
        guard !Task.isCancelled else { return }

        let paperSeeds = Set(library.paperSeeds)
        let drawnSet = Set(drawnKeys)
        let candidateSeeds = !claim.seeds.isEmpty ? claim.seeds : claim.allSeeds
        var winningCards: [WinningCardPayload] = []
        var winningDisplayCards: [WinningCardDisplayItem] = []
        var primaryResult: VerificationResult?

        for (idx, seed) in candidateSeeds.enumerated() {
            let freeSpace = library.paperSeedHasFreeSpace(seed) ?? sessionHasFreeSpace
            if let result = try? BingoPrng.verifyCardBingo(
                items: library.items,
                rawSeed: String(seed),
                drawnKeys: drawnSet,
                freeSpace: freeSpace,
                paperSeeds: paperSeeds,
                sessionSeeds: sessionIssuedSeeds
            ), result.hasBingo {
                let linesText = result.winningLines.map(\.name).joined(separator: ", ")
                let cardNumber = idx + 1
                winningCards.append(WinningCardPayload(seed: seed, linesText: linesText, cardNumber: cardNumber))
                winningDisplayCards.append(WinningCardDisplayItem(seed: seed, linesText: linesText, cardNumber: cardNumber))
                if primaryResult == nil {
                    primaryResult = result
                }
            }
        }

        if let winner = primaryResult {
            let linesText = winner.winningLines.map(\.name).joined(separator: ", ")
            _ = try? await api.resolveClaim(
                code: code,
                claimId: claim.id,
                result: "bingo",
                winningSeed: winner.seed,
                winningDetail: linesText,
                winningCards: winningCards,
                supersedeRemaining: false
            )
            verifyResult = winner
            postBingoWinner = PostBingoWinnerState(
                claimId: claim.id,
                playerName: claim.displayName,
                winningSeed: winner.seed,
                linesText: linesText,
                winningCards: winningCards
            )
            activeClaimBanner = "BINGO! \(claim.displayName)"
            displayCoordinator.sendVerifyOverlay(
                result: winner,
                playerName: claim.displayName,
                winningCards: winningDisplayCards
            )
        } else {
            _ = try? await api.resolveClaim(
                code: code,
                claimId: claim.id,
                result: "no_bingo",
                winningSeed: nil,
                winningDetail: nil,
                winningCards: [],
                supersedeRemaining: false
            )
            activeClaimBanner = "No Bingo for \(claim.displayName)"
            displayCoordinator.sendClaimFalseX(claimId: claim.id, playerName: claim.displayName)
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            activeClaimBanner = nil
            if wasRunningBeforePause && timedDrawsEnabled && !gamePaused && !pauseOverlayVisible {
                startAutoDrawLoop()
            }
        }
    }

    private func buildLobbyPlayerDisplayItems() -> [LobbyPlayerDisplayItem] {
        lobbyPlayers.map { pl in
            LobbyPlayerDisplayItem(
                id: pl.id,
                displayName: pl.displayName,
                isHost: pl.isHost,
                cardCount: pl.cardCount
            )
        }
    }

    private func buildRoundWinnerDisplayItems() -> [RoundWinnerDisplayItem] {
        roundWinners.map { w in
            RoundWinnerDisplayItem(
                displayName: w.displayName,
                winningSeed: w.winningSeed,
                linesText: w.linesText
            )
        }
    }

    private func currentAutoDrawTimerPayload() -> AutoDrawTimerPayload? {
        guard timedDrawsEnabled else { return nil }
        return AutoDrawTimerPayload(
            active: autoDrawRunning,
            paused: gamePaused,
            durationSec: autoDrawSeconds,
            remainingSec: autoDrawRemainingSec
        )
    }
}
