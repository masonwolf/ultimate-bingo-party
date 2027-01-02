package com.spotlightbingo.caller.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import com.spotlightbingo.caller.BuildConfig
import com.spotlightbingo.caller.cast.AutoDrawTimerPayload
import com.spotlightbingo.caller.cast.BingoCastManager
import com.spotlightbingo.caller.cast.CastUiState
import com.spotlightbingo.caller.core.AuthoritativeSessionStateDto
import com.spotlightbingo.caller.core.BingoLibrary
import com.spotlightbingo.caller.core.BingoPrng
import com.spotlightbingo.caller.core.CallRevealSettings
import com.spotlightbingo.caller.core.CallerStateDto
import com.spotlightbingo.caller.core.CatalogPackSummary
import com.spotlightbingo.caller.core.DisplaySettings
import com.spotlightbingo.caller.core.GameSession
import com.spotlightbingo.caller.core.IssuedSeedEntry
import com.spotlightbingo.caller.core.LobbyPlayer
import com.spotlightbingo.caller.core.PauseStatePayload
import com.spotlightbingo.caller.core.PendingBingoClaim
import com.spotlightbingo.caller.core.PostBingoWinnerState
import com.spotlightbingo.caller.core.RoundSummaryState
import com.spotlightbingo.caller.core.RoundWinner
import com.spotlightbingo.caller.core.SeedCounts
import com.spotlightbingo.caller.core.UserProfile
import com.spotlightbingo.caller.core.VerificationResult
import com.spotlightbingo.caller.core.WinningCardPayload
import com.spotlightbingo.caller.data.ApiException
import com.spotlightbingo.caller.data.BingoApiClient
import com.spotlightbingo.caller.data.TokenStore

enum class AppScreen {
    SPLASH,
    AUTH,
    LIBRARIES,
    CALLER
}

data class CallerUiState(
    val screen: AppScreen = AppScreen.SPLASH,
    val busy: Boolean = false,
    val errorMessage: String? = null,
    val statusToast: String? = null,
    val googleClientId: String = "",
    val user: UserProfile? = null,
    val displaySettings: DisplaySettings = DisplaySettings(),
    val libraries: List<BingoLibrary> = emptyList(),
    val catalogPacks: List<CatalogPackSummary> = emptyList(),
    val activeSessions: List<GameSession> = emptyList(),
    val selectedLibrary: BingoLibrary? = null,
    val activeSession: GameSession? = null,
    val sessionIssuedSeeds: Map<String, IssuedSeedEntry> = emptyMap(),
    val sessionSeedCounts: SeedCounts = SeedCounts(),
    val sessionHasFreeSpace: Boolean = true,
    val activePaperBatches: List<String>? = null,
    val drawnKeys: List<String> = emptyList(),
    val verifyResult: VerificationResult? = null,
    val showFlashboard: Boolean = true,
    val showHistory: Boolean = false,
    val showQrSheet: Boolean = false,
    val showCatalogSheet: Boolean = false,
    val showCastSettingsSheet: Boolean = false,
    val showPaperVerifier: Boolean = false,
    // Milestone M8.4: Lobby, Play-Along, FIFO Claims & Post-Round
    val lobbyPlayers: List<LobbyPlayer> = emptyList(),
    val roundNumber: Int = 1,
    val roundWinners: List<RoundWinner> = emptyList(),
    val showQrLobby: Boolean = true,
    val showCallColumn: Boolean = true,
    val waitToShowCallColumn: Boolean = false,
    val showCallLabel: Boolean = true,
    val waitToShowCallLabel: Boolean = false,
    val showCallNumber: Boolean = false,
    val includeCurrentInHistory: Boolean = true,
    val timedDrawsEnabled: Boolean = false,
    val playAlongEnabled: Boolean = false,
    val gamePaused: Boolean = false,
    val pauseOverlayVisible: Boolean = false,
    val hostPlayerName: String = "",
    val autoDrawSeconds: Int = 15,
    val autoDrawRunning: Boolean = false,
    val autoDrawRemainingSec: Int = 15,
    val hostPlayerToken: String? = null,
    val hostSeeds: List<Long> = emptyList(),
    val hostWonSeeds: Set<Long> = emptySet(),
    val hostDaubedKeysBySeed: Map<Long, Set<String>> = emptyMap(),
    val hostLastClaimedDraw: Int = -1,
    val isPlayAlongPlaying: Boolean = false,
    val activeClaimBanner: String? = null,
    val postBingoWinner: PostBingoWinnerState? = null,
    val roundSummaryMode: Boolean = false,
    val castDisconnectBanner: String? = null,
    // Phase C: Server-authoritative multi-controller sync state
    val stateVersion: Int = 0,
    val clockOffsetMs: Long = 0L,
    val drawInFlight: Boolean = false,
    val activeOverlayId: String? = null,
    val timerActive: Boolean = false,
    val timerNextAtMs: Long? = null,
    val timerRemainingMs: Long? = null,
    val finalDrawCompleted: Boolean = false,
    val finalDrawCompletedAtMs: Long? = null,
    val shouldExitApp: Boolean = false
)

class CallerViewModel(application: Application) : AndroidViewModel(application) {

    private val tokenStore = TokenStore(application)
    val api = BingoApiClient(tokenStore)

    private val _ui = MutableStateFlow(
        CallerUiState(
            hostPlayerName = tokenStore.getHostPlayerName()
        )
    )
    val ui: StateFlow<CallerUiState> = _ui.asStateFlow()

    val castManager = BingoCastManager(
        context = application,
        resolveAssetUrl = { api.resolveAssetUrl(it) },
        onRequestFullSync = { pushFullCastSync() },
        getPlayBaseUrl = { tokenStore.getEffectivePlayBaseUrl() }
    )
    val castState: StateFlow<CastUiState> = castManager.state

    private var ledgerPollJob: Job? = null
    private var sessionPollJob: Job? = null
    private var claimQueueJob: Job? = null
    private var autoDrawJob: Job? = null
    private var settingsSaveJob: Job? = null
    private var guestExpiryJob: Job? = null

    private var wasCastConnected: Boolean = false
    private var autoDrawWasRunningBeforeClaim: Boolean = false
    private var hostExitedSessionCode: String? = null
    private var pendingDeepLinkLibraryId: Int? = null
    private var hasPendingDeepLink: Boolean = false
    private var bootstrapJob: Job? = null
    private var handoffJob: Job? = null
    @Volatile
    private var handoffInProgress: Boolean = false
    private var autoDrawBackoffUntilMs: Long = 0L
    private var lastPushedOverlayKey: String? = null

    init {
        bootstrap()
        // Auto-collapse flashboard on Cast connect; do NOT pause the global server timer on Cast disconnect
        viewModelScope.launch {
            castState.collect { cs ->
                if (cs.connected) {
                    if (!wasCastConnected) {
                        _ui.update {
                            it.copy(
                                showFlashboard = if (it.screen == AppScreen.CALLER) false else it.showFlashboard,
                                castDisconnectBanner = null
                            )
                        }
                    }
                }
                wasCastConnected = cs.connected
            }
        }
    }

    fun clearToast() {
        _ui.update { it.copy(statusToast = null) }
    }

    fun clearError() {
        _ui.update { it.copy(errorMessage = null) }
    }

    fun dismissCastDisconnectBanner() {
        _ui.update { it.copy(castDisconnectBanner = null) }
    }

    private fun showToast(msg: String) {
        _ui.update { it.copy(statusToast = msg) }
    }

    private fun bootstrap() {
        bootstrapJob = viewModelScope.launch {
            if (handoffInProgress) return@launch
            if (tokenStore.getToken() == null) {
                if (!handoffInProgress) {
                    _ui.update { it.copy(screen = AppScreen.AUTH) }
                    // Best-effort fetch of public auth config (e.g., googleClientId)
                    runCatching { api.getMe() }.onSuccess { me ->
                        if (me.googleClientId.isNotBlank()) {
                            _ui.update { it.copy(googleClientId = me.googleClientId) }
                        }
                    }
                }
                return@launch
            }
            runCatching { api.getMe() }
                .onSuccess { me ->
                    if (handoffInProgress) return@onSuccess
                    if (me.googleClientId.isNotBlank()) {
                        _ui.update { it.copy(googleClientId = me.googleClientId) }
                    }
                    if (me.authenticated && me.user != null && !me.user.isGuest) {
                        onAuthenticated(me.user)
                    } else {
                        tokenStore.clearToken()
                        _ui.update { it.copy(screen = AppScreen.AUTH) }
                    }
                }
                .onFailure { err ->
                    if (handoffInProgress) return@onFailure
                    _ui.update { it.copy(screen = AppScreen.AUTH, errorMessage = err.message) }
                }
        }
    }

    fun signIn(login: String, password: String) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.login(login, password) }
                .onSuccess { (_, user) -> onAuthenticated(user) }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Sign in failed.") } }
        }
    }

    fun signInWithGoogle(idToken: String, marketingOptIn: Boolean = false) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.signInWithGoogle(idToken, marketingOptIn) }
                .onSuccess { (_, user) -> onAuthenticated(user) }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Google sign-in failed.") } }
        }
    }

    fun playAsGuest(playerName: String) {
        val cleanName = playerName.trim().take(15)
        if (cleanName.isBlank()) {
            _ui.update { it.copy(errorMessage = "Enter your player name to play as a guest.") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.playAsGuest(cleanName) }
                .onSuccess { res ->
                    tokenStore.saveHostPlayerName(res.guestPlayerName)
                    startGuestExpiryTimer()
                    _ui.update { it.copy(hostPlayerName = res.guestPlayerName) }
                    onAuthenticated(res.user.copy(isGuest = true))
                }
                .onFailure { e ->
                    _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Could not start guest mode.") }
                }
        }
    }

    private fun startGuestExpiryTimer() {
        guestExpiryJob?.cancel()
        guestExpiryJob = viewModelScope.launch {
            delay(60L * 60L * 1000L) // 1 hour guest session limit
            if (_ui.value.user?.isGuest == true) {
                val activeCode = _ui.value.activeSession?.code
                val endedRoundNumber = _ui.value.roundNumber
                val endedWinners = _ui.value.roundWinners
                val castConnected = castManager.state.value.connected
                if (activeCode != null) {
                    runCatching { api.endSession(activeCode) }
                }
                if (castConnected) {
                    castManager.sendRoundSummary(endedRoundNumber, endedWinners, sessionEnded = true)
                }
                exitGuestApp(sendCastStandby = !castConnected, flushCastOutro = castConnected)
            }
        }
    }

    private fun exitGuestApp(sendCastStandby: Boolean = true, flushCastOutro: Boolean = false) {
        guestExpiryJob?.cancel()
        guestExpiryJob = null
        stopAllSessionLoops()
        if (sendCastStandby) {
            castManager.sendStandby()
        }
        viewModelScope.launch {
            if (flushCastOutro) {
                delay(350L) // allow SESSION_ENDED ("Thanks for playing") Cast message to flush before Activity exits
            }
            runCatching { api.revokeCurrentToken() }
            tokenStore.clearToken()
            _ui.update { it.copy(shouldExitApp = true) }
        }
    }

    fun registerFromGuest(
        email: String,
        username: String,
        password: String,
        onSuccess: () -> Unit,
        onError: (String) -> Unit
    ) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.register(email, username, password) }
                .onSuccess { user ->
                    guestExpiryJob?.cancel()
                    guestExpiryJob = null
                    stopAllSessionLoops()
                    onSuccess()
                    showToast("Account created! Welcome, ${user.username}.")
                    onAuthenticated(user)
                }
                .onFailure { e ->
                    val msg = e.message ?: "Could not create account."
                    _ui.update { it.copy(busy = false) }
                    onError(msg)
                }
        }
    }

    fun register(email: String, username: String, password: String, marketingOptIn: Boolean = false) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            runCatching { api.register(email, username, password, marketingOptIn) }
                .onSuccess { user ->
                    showToast("Account created! Welcome, ${user.username}.")
                    onAuthenticated(user)
                }
                .onFailure { e -> _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Could not create account.") } }
        }
    }

    private suspend fun onAuthenticated(user: UserProfile) {
        _ui.update {
            it.copy(
                user = user,
                displaySettings = user.displaySettings,
                screen = AppScreen.LIBRARIES,
                busy = true,
                errorMessage = null
            )
        }
        refreshLibrariesAndSessions()
    }

    fun handleCallerDeepLink(
        libraryId: Int?,
        handoffToken: String? = null,
        expectedUserId: Int? = null
    ) {
        val state = _ui.value
        if (expectedUserId != null && state.user?.id == expectedUserId && state.libraries.isNotEmpty()) {
            if (libraryId != null) {
                val match = state.libraries.firstOrNull { it.id == libraryId }
                if (match != null) {
                    pendingDeepLinkLibraryId = null
                    hasPendingDeepLink = false
                    if (state.screen != AppScreen.CALLER || state.selectedLibrary?.id != match.id) {
                        openLibrary(match)
                    }
                } else {
                    pendingDeepLinkLibraryId = libraryId
                    hasPendingDeepLink = true
                    refreshLibrariesAndSessions()
                }
            } else {
                pendingDeepLinkLibraryId = null
                hasPendingDeepLink = false
                if (state.screen != AppScreen.CALLER && state.screen != AppScreen.LIBRARIES) {
                    _ui.update { it.copy(screen = AppScreen.LIBRARIES) }
                }
            }
            return
        }

        if (!handoffToken.isNullOrBlank()) {
            val previousUserId = state.user?.id
            handoffInProgress = true
            bootstrapJob?.cancel()
            handoffJob?.cancel()
            stopAllSessionLoops()
            _ui.update { it.copy(busy = true, errorMessage = null) }

            handoffJob = viewModelScope.launch {
                val thisJob = coroutineContext[Job]
                try {
                    val res = api.redeemAppHandoff(handoffToken)
                    val targetLibId = res.libraryId ?: libraryId
                    pendingDeepLinkLibraryId = targetLibId
                    hasPendingDeepLink = true
                    _ui.value = CallerUiState(
                        hostPlayerName = tokenStore.getHostPlayerName(),
                        user = res.user,
                        displaySettings = res.user.displaySettings,
                        screen = AppScreen.LIBRARIES,
                        busy = true,
                        errorMessage = null
                    )
                    if (previousUserId != null && previousUserId != res.user.id) {
                        showToast("Signed in as @${res.user.username}")
                    }
                    refreshLibrariesAndSessions()
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (err: Throwable) {
                    if (expectedUserId != null && _ui.value.user?.id != expectedUserId) {
                        tokenStore.clearToken()
                        stopAllSessionLoops()
                        pendingDeepLinkLibraryId = null
                        hasPendingDeepLink = false
                        _ui.value = CallerUiState(
                            hostPlayerName = tokenStore.getHostPlayerName(),
                            screen = AppScreen.AUTH,
                            errorMessage = "Browser sign-in link expired. Please sign in to continue."
                        )
                    } else {
                        _ui.update {
                            it.copy(
                                busy = false,
                                errorMessage = err.message ?: "Browser sign-in link expired. Please sign in to continue."
                            )
                        }
                    }
                } finally {
                    if (handoffJob === thisJob) {
                        handoffInProgress = false
                    }
                }
            }
            return
        }

        if (expectedUserId != null && state.user != null && state.user.id != expectedUserId) {
            tokenStore.clearToken()
            stopAllSessionLoops()
            pendingDeepLinkLibraryId = null
            hasPendingDeepLink = false
            _ui.value = CallerUiState(
                hostPlayerName = tokenStore.getHostPlayerName(),
                screen = AppScreen.AUTH,
                errorMessage = "You were signed into a different account in your browser. Please sign in to continue."
            )
            return
        }

        if (state.user != null && state.libraries.isNotEmpty()) {
            if (libraryId != null) {
                val match = state.libraries.firstOrNull { it.id == libraryId }
                if (match != null) {
                    pendingDeepLinkLibraryId = null
                    hasPendingDeepLink = false
                    if (state.screen != AppScreen.CALLER || state.selectedLibrary?.id != match.id) {
                        openLibrary(match)
                    }
                } else {
                    pendingDeepLinkLibraryId = libraryId
                    hasPendingDeepLink = true
                    refreshLibrariesAndSessions()
                }
            } else {
                pendingDeepLinkLibraryId = null
                hasPendingDeepLink = false
                if (state.screen != AppScreen.CALLER && state.screen != AppScreen.LIBRARIES) {
                    _ui.update { it.copy(screen = AppScreen.LIBRARIES) }
                }
            }
        } else {
            pendingDeepLinkLibraryId = libraryId
            hasPendingDeepLink = true
        }
    }

    fun refreshLibrariesAndSessions() {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true, errorMessage = null) }
            try {
                val libs = api.listLibraries()
                val sessions = api.listActiveSessions()
                val prevSelected = _ui.value.selectedLibrary
                val refreshedSelected = prevSelected?.let { sel -> libs.firstOrNull { it.id == sel.id } ?: sel }
                _ui.update {
                    it.copy(
                        busy = false,
                        libraries = libs,
                        selectedLibrary = refreshedSelected,
                        activeSessions = sessions
                    )
                }
                if (prevSelected != null && refreshedSelected != null && refreshedSelected != prevSelected) {
                    pushFullCastSync()
                }
                if (hasPendingDeepLink) {
                    val targetId = pendingDeepLinkLibraryId
                    pendingDeepLinkLibraryId = null
                    hasPendingDeepLink = false
                    if (targetId != null) {
                        val match = libs.firstOrNull { it.id == targetId }
                        if (match != null) {
                            openLibrary(match)
                        } else {
                            showToast("Selected library not found.")
                        }
                    }
                }
            } catch (e: ApiException) {
                if (e.statusCode == 401) {
                    if (_ui.value.user?.isGuest == true) {
                        exitGuestApp(sendCastStandby = true)
                    } else {
                        tokenStore.clearToken()
                        _ui.update { CallerUiState(screen = AppScreen.AUTH, errorMessage = "Session expired. Please sign in again.") }
                    }
                } else {
                    _ui.update { it.copy(busy = false, errorMessage = e.message) }
                }
            } catch (e: Throwable) {
                _ui.update { it.copy(busy = false, errorMessage = e.message ?: "Failed to load libraries.") }
            }
        }
    }

    fun signOut() {
        stopAllSessionLoops()
        castManager.sendStandby()
        viewModelScope.launch {
            api.revokeCurrentToken()
            _ui.value = CallerUiState(screen = AppScreen.AUTH)
        }
    }

    private fun stopAllSessionLoops() {
        ledgerPollJob?.cancel()
        sessionPollJob?.cancel()
        claimQueueJob?.cancel()
        claimQueueJob = null
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
    }

    // ==================== SHARED CATALOG ====================
    fun openCatalogSheet() {
        _ui.update { it.copy(showCatalogSheet = true) }
        viewModelScope.launch {
            runCatching { api.listCatalog() }
                .onSuccess { packs -> _ui.update { it.copy(catalogPacks = packs) } }
                .onFailure { e -> showToast(e.message ?: "Could not load Shared Catalog.") }
        }
    }

    fun closeCatalogSheet() {
        _ui.update { it.copy(showCatalogSheet = false) }
    }

    fun importCatalogPack(pack: CatalogPackSummary, customName: String, hasFreeSpace: Boolean) {
        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching { api.importCatalogPack(pack.id, customName.ifBlank { pack.name }, hasFreeSpace) }
                .onSuccess { imported ->
                    _ui.update {
                        it.copy(
                            busy = false,
                            showCatalogSheet = false,
                            libraries = listOf(imported) + it.libraries.filterNot { l -> l.id == imported.id }
                        )
                    }
                    showToast("Imported \"${imported.name}\"!")
                }
                .onFailure { e ->
                    _ui.update { it.copy(busy = false) }
                    showToast(e.message ?: "Import failed.")
                }
        }
    }

    // ==================== OPEN / RESUME / END GAME ====================
    fun openLibrary(library: BingoLibrary, resumeSession: GameSession? = null) {
        stopAllSessionLoops()
        // Auto-attach if an active session already exists for this library
        val matchingSession = resumeSession
            ?: _ui.value.activeSessions.firstOrNull { it.libraryId == library.id }
        val initialDraws = matchingSession?.drawnKeys ?: emptyList()
        val casting = castState.value.connected
        val isFree = _ui.value.displaySettings.cardPriceCents == 0 && (matchingSession?.cardPriceCents ?: 0) == 0
        val resumePlayAlong = (matchingSession?.playAlongEnabled == true) && isFree
        hostExitedSessionCode = null

        val matchingForLib = matchingSession?.takeIf { it.libraryId == library.id }
        val cs = matchingForLib?.callerState
        val resolvedAutoSec = if (matchingForLib != null) {
            (cs?.autoDrawSeconds ?: matchingForLib.autoDrawSeconds ?: 15).coerceIn(5, 60)
        } else {
            15
        }
        _ui.update {
            if (matchingForLib != null) {
                it.copy(
                    screen = AppScreen.CALLER,
                    selectedLibrary = library,
                    activeSession = matchingForLib,
                    drawnKeys = initialDraws,
                    sessionIssuedSeeds = emptyMap(),
                    sessionSeedCounts = matchingForLib.seedCounts,
                    sessionHasFreeSpace = if (library.items.size < 25) true else matchingForLib.hasFreeSpace,
                    verifyResult = null,
                    showFlashboard = !casting,
                    showHistory = false,
                    showQrSheet = false,
                    showPaperVerifier = false,
                    lobbyPlayers = emptyList(),
                    roundNumber = matchingForLib.roundNumber,
                    roundWinners = emptyList(),
                    showQrLobby = cs?.showQrLobby ?: matchingForLib.showQrLobby,
                    showCallColumn = cs?.showColumn ?: library.callReveal.showColumn,
                    waitToShowCallColumn = cs?.waitToShowColumn ?: library.callReveal.waitToShowColumn,
                    showCallLabel = cs?.showLabel ?: library.callReveal.showLabel,
                    waitToShowCallLabel = cs?.waitToShowLabel ?: library.callReveal.waitToShowLabel,
                    showCallNumber = cs?.showNumber ?: library.callReveal.showNumber,
                    includeCurrentInHistory = cs?.includeCurrentInHistory ?: library.callReveal.includeCurrentInHistory,
                    playAlongEnabled = resumePlayAlong,
                    timedDrawsEnabled = cs?.timedDrawsEnabled ?: resumePlayAlong,
                    gamePaused = (cs?.timerPaused == true) || (cs?.pauseOverlayVisible == true),
                    pauseOverlayVisible = cs?.pauseOverlayVisible ?: false,
                    autoDrawSeconds = resolvedAutoSec,
                    autoDrawRunning = (cs?.timerActive == true) && (cs.timerPaused == false) && (cs.pauseOverlayVisible == false) && cs.roundSummary == null,
                    autoDrawRemainingSec = resolvedAutoSec,
                    stateVersion = 0, // force full hydrate from first poll
                    drawInFlight = false,
                    activeOverlayId = cs?.overlayId,
                    timerActive = cs?.timerActive ?: false,
                    timerNextAtMs = cs?.timerNextAtMs,
                    timerRemainingMs = cs?.timerRemainingMs,
                    hostPlayerToken = null,
                    hostSeeds = emptyList(),
                    hostWonSeeds = emptySet(),
                    hostDaubedKeysBySeed = emptyMap(),
                    hostLastClaimedDraw = -1,
                    isPlayAlongPlaying = false,
                    activeClaimBanner = null,
                    postBingoWinner = null,
                    roundSummaryMode = cs?.roundSummary != null,
                    castDisconnectBanner = null
                )
            } else {
                it.copy(
                    screen = AppScreen.CALLER,
                    selectedLibrary = library,
                    activeSession = null,
                    drawnKeys = emptyList(),
                    sessionIssuedSeeds = emptyMap(),
                    sessionSeedCounts = SeedCounts(paper = library.paperSeeds.size),
                    sessionHasFreeSpace = if (library.items.size < 25) true else library.hasFreeSpace,
                    verifyResult = null,
                    showFlashboard = !casting,
                    showHistory = false,
                    showQrSheet = false,
                    showPaperVerifier = false,
                    lobbyPlayers = emptyList(),
                    roundNumber = 1,
                    roundWinners = emptyList(),
                    showQrLobby = true,
                    showCallColumn = library.callReveal.showColumn,
                    waitToShowCallColumn = library.callReveal.waitToShowColumn,
                    showCallLabel = library.callReveal.showLabel,
                    waitToShowCallLabel = library.callReveal.waitToShowLabel,
                    showCallNumber = library.callReveal.showNumber,
                    includeCurrentInHistory = library.callReveal.includeCurrentInHistory,
                    playAlongEnabled = it.user?.isGuest == true,
                    timedDrawsEnabled = it.user?.isGuest == true,
                    gamePaused = false,
                    pauseOverlayVisible = false,
                    autoDrawSeconds = 15,
                    autoDrawRunning = false,
                    autoDrawRemainingSec = 15,
                    stateVersion = 0,
                    drawInFlight = false,
                    activeOverlayId = null,
                    timerActive = false,
                    timerNextAtMs = null,
                    timerRemainingMs = null,
                    hostPlayerToken = null,
                    hostSeeds = emptyList(),
                    hostWonSeeds = emptySet(),
                    hostDaubedKeysBySeed = emptyMap(),
                    hostLastClaimedDraw = -1,
                    isPlayAlongPlaying = false,
                    activeClaimBanner = null,
                    postBingoWinner = null,
                    roundSummaryMode = false,
                    castDisconnectBanner = null
                )
            }
        }

        pushFullCastSync()
        if (matchingForLib != null) {
            startLedgerPolling(matchingForLib.code)
            startSessionPolling(matchingForLib.code)
            viewModelScope.launch { pollSessionOnce(matchingForLib.code) }
            if (resumePlayAlong) {
                joinHostForPlayAlong(matchingForLib.code)
            }
        }
    }

    fun resumeSessionFromBanner(session: GameSession) {
        val lib = _ui.value.libraries.firstOrNull { it.id == session.libraryId }
        if (lib != null) {
            openLibrary(lib, resumeSession = session)
        } else {
            showToast("Library for session ${session.code} not found.")
        }
    }

    fun backToLibraries() {
        stopAllSessionLoops()
        castManager.sendStandby()
        _ui.update {
            it.copy(
                screen = AppScreen.LIBRARIES,
                verifyResult = null,
                showQrSheet = false,
                showCastSettingsSheet = false,
                roundSummaryMode = false,
                isPlayAlongPlaying = false,
                gamePaused = false,
                pauseOverlayVisible = false,
                postBingoWinner = null,
                activeClaimBanner = null,
                castDisconnectBanner = null
            )
        }
        refreshLibrariesAndSessions()
    }

    fun switchLibraryFromRoundSummary() = backToLibraries()

    fun switchSessionToLibrary(library: BingoLibrary, session: GameSession) {
        stopAllSessionLoops()
        val showQr = _ui.value.showQrLobby
        val isFree = _ui.value.displaySettings.cardPriceCents == 0 && session.cardPriceCents == 0
        val playAlong = _ui.value.playAlongEnabled && isFree
        val autoSec = _ui.value.autoDrawSeconds
        val effectiveFree = if (library.items.size < 25) true else library.hasFreeSpace

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.startNewRound(
                    code = session.code,
                    showQrLobby = showQr,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoSec,
                    libraryId = library.id,
                    hasFreeSpace = effectiveFree
                )
            }.onSuccess { updatedSess ->
                tokenStore.saveLocalDraws(library.id, emptyList())
                hostExitedSessionCode = null
                val casting = castState.value.connected
                val updatedSessions = _ui.value.activeSessions.map {
                    if (it.code == updatedSess.code) updatedSess else it
                }
                _ui.update {
                    it.copy(
                        busy = false,
                        screen = AppScreen.CALLER,
                        selectedLibrary = library,
                        activeSession = updatedSess,
                        activeSessions = updatedSessions,
                        roundNumber = updatedSess.roundNumber,
                        drawnKeys = emptyList(),
                        sessionIssuedSeeds = emptyMap(),
                        sessionSeedCounts = updatedSess.seedCounts,
                        sessionHasFreeSpace = if (library.items.size < 25) true else updatedSess.hasFreeSpace,
                        hostPlayerToken = null,
                        hostSeeds = emptyList(),
                        hostWonSeeds = emptySet(),
                        hostDaubedKeysBySeed = emptyMap(),
                        hostLastClaimedDraw = -1,
                        postBingoWinner = null,
                        activeClaimBanner = null,
                        roundSummaryMode = false,
                        gamePaused = false,
                        pauseOverlayVisible = false,
                        isPlayAlongPlaying = false,
                        verifyResult = null,
                        showFlashboard = !casting,
                        showHistory = false,
                        showQrSheet = false,
                        showPaperVerifier = false,
                        lobbyPlayers = emptyList(),
                        roundWinners = emptyList(),
                        showCallColumn = updatedSess.callerState?.showColumn ?: library.callReveal.showColumn,
                        waitToShowCallColumn = updatedSess.callerState?.waitToShowColumn ?: library.callReveal.waitToShowColumn,
                        showCallLabel = updatedSess.callerState?.showLabel ?: library.callReveal.showLabel,
                        waitToShowCallLabel = updatedSess.callerState?.waitToShowLabel ?: library.callReveal.waitToShowLabel,
                        showCallNumber = updatedSess.callerState?.showNumber ?: library.callReveal.showNumber,
                        includeCurrentInHistory = updatedSess.callerState?.includeCurrentInHistory ?: library.callReveal.includeCurrentInHistory,
                        playAlongEnabled = playAlong,
                        timedDrawsEnabled = playAlong,
                        autoDrawRunning = false,
                        autoDrawRemainingSec = autoSec,
                        castDisconnectBanner = null
                    )
                }
                pushFullCastSync()
                startLedgerPolling(updatedSess.code)
                startSessionPolling(updatedSess.code)
                if (playAlong) {
                    joinHostForPlayAlong(updatedSess.code)
                }
                showToast("Game ${updatedSess.code} switched to ${library.name} — Round ${updatedSess.roundNumber}")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not switch game library.")
            }
        }
    }

    // ==================== LIVE CALLER ACTIONS (SERVER-AUTHORITATIVE) ====================
    private fun attachedSessionForSelectedLibrary(): GameSession? {
        val s = _ui.value
        val sess = s.activeSession ?: return null
        val lib = s.selectedLibrary ?: return null
        return if (sess.libraryId == lib.id) sess else null
    }

    private fun serverNowMs(): Long = System.currentTimeMillis() + _ui.value.clockOffsetMs

    private fun applyCallerStateToUi(
        serverNowMs: Long,
        stateVersion: Int,
        libraryId: Int,
        hasFreeSpace: Boolean,
        drawnKeys: List<String>,
        roundNumber: Int,
        started: Boolean,
        cs: CallerStateDto
    ) {
        val offset = if (serverNowMs > 0L) serverNowMs - System.currentTimeMillis() else _ui.value.clockOffsetMs
        val nowServer = System.currentTimeMillis() + offset
        val durationSec = cs.autoDrawSeconds.coerceIn(5, 120)
        val remainingSec = when {
            cs.timerActive && cs.timerPaused && cs.timerRemainingMs != null ->
                kotlin.math.ceil(cs.timerRemainingMs / 1000.0).toInt().coerceIn(0, durationSec)
            cs.timerActive && !cs.timerPaused && cs.timerNextAtMs != null ->
                kotlin.math.ceil((cs.timerNextAtMs - nowServer) / 1000.0).toInt().coerceIn(0, durationSec)
            else -> durationSec
        }
        val isPaused = cs.timerPaused || cs.pauseOverlayVisible
        val isRunning = cs.timerActive && !cs.timerPaused && !cs.pauseOverlayVisible && cs.roundSummary == null && cs.overlayState == null
        val shouldSwitchLib = libraryId > 0 && _ui.value.selectedLibrary?.id != libraryId

        _ui.update { st ->
            val reveal = CallRevealSettings(
                showColumn = cs.showColumn,
                waitToShowColumn = cs.waitToShowColumn,
                showLabel = cs.showLabel,
                waitToShowLabel = cs.waitToShowLabel,
                showNumber = cs.showNumber,
                includeCurrentInHistory = cs.includeCurrentInHistory
            )
            val baseLib = if (shouldSwitchLib) {
                st.libraries.firstOrNull { it.id == libraryId } ?: st.selectedLibrary
            } else {
                st.selectedLibrary
            }
            val nextLib = if (baseLib != null && (libraryId <= 0 || baseLib.id == libraryId)) {
                baseLib.copy(callReveal = reveal)
            } else {
                baseLib
            }
            val targetLibId = if (libraryId > 0) libraryId else nextLib?.id
            val nextLibraries = if (targetLibId != null) {
                st.libraries.map { l -> if (l.id == targetLibId) l.copy(callReveal = reveal) else l }
            } else {
                st.libraries
            }
            st.copy(
                clockOffsetMs = offset,
                stateVersion = stateVersion,
                libraries = nextLibraries,
                selectedLibrary = nextLib,
                drawnKeys = drawnKeys,
                roundNumber = roundNumber,
                sessionHasFreeSpace = if ((nextLib?.items?.size ?: 25) < 25) true else hasFreeSpace,
                showCallColumn = cs.showColumn,
                waitToShowCallColumn = cs.waitToShowColumn,
                showCallLabel = cs.showLabel,
                waitToShowCallLabel = cs.waitToShowLabel,
                showCallNumber = cs.showNumber,
                includeCurrentInHistory = cs.includeCurrentInHistory,
                showQrLobby = cs.showQrLobby,
                timedDrawsEnabled = cs.timedDrawsEnabled,
                autoDrawSeconds = durationSec,
                gamePaused = isPaused,
                pauseOverlayVisible = cs.pauseOverlayVisible,
                activeOverlayId = cs.overlayId,
                timerActive = cs.timerActive,
                timerNextAtMs = cs.timerNextAtMs,
                timerRemainingMs = cs.timerRemainingMs,
                finalDrawCompleted = cs.finalDrawCompleted,
                finalDrawCompletedAtMs = cs.finalDrawCompletedAtMs,
                autoDrawRunning = isRunning,
                autoDrawRemainingSec = remainingSec,
                roundSummaryMode = cs.roundSummary != null,
                activePaperBatches = cs.activePaperBatches,
                verifyResult = if (cs.overlayState == null) null else st.verifyResult,
                activeSession = st.activeSession?.copy(
                    libraryId = if (libraryId > 0) libraryId else st.activeSession.libraryId,
                    hasFreeSpace = hasFreeSpace,
                    drawnKeys = drawnKeys,
                    drawnCount = drawnKeys.size,
                    roundNumber = roundNumber,
                    started = started,
                    stateVersion = stateVersion,
                    showQrLobby = cs.showQrLobby,
                    autoDrawSeconds = durationSec,
                    callerState = cs
                )
            )
        }

        if (shouldSwitchLib && _ui.value.libraries.none { it.id == libraryId }) {
            viewModelScope.launch {
                runCatching { api.listLibraries() }.onSuccess { libs ->
                    val found = libs.firstOrNull { it.id == libraryId }
                    _ui.update { st ->
                        st.copy(
                            libraries = libs,
                            selectedLibrary = found ?: st.selectedLibrary
                        )
                    }
                    pushFullCastSync()
                }
            }
        }

        if (cs.timerActive && !cs.timerPaused && cs.timerNextAtMs != null && cs.roundSummary == null && cs.overlayState == null) {
            ensureServerTimerTickerRunning()
        } else {
            autoDrawJob?.cancel()
            autoDrawJob = null
        }

        val overlayObj = cs.overlayState
        val overlayStatus = overlayObj?.get("status")?.jsonPrimitive?.contentOrNull?.lowercase()
            ?: overlayObj?.get("type")?.jsonPrimitive?.contentOrNull?.lowercase()
        val overlayKey = if (overlayObj == null || overlayStatus.isNullOrBlank()) {
            null
        } else {
            "${cs.overlayId.orEmpty()}:$overlayStatus"
        }

        if (overlayKey != lastPushedOverlayKey) {
            lastPushedOverlayKey = overlayKey
            val localClaimActive = claimQueueJob?.isActive == true
            val castConnected = castManager.state.value.connected
            when {
                overlayObj == null || overlayStatus.isNullOrBlank() || overlayStatus == "clear" -> {
                    if (!localClaimActive) {
                        _ui.update { it.copy(activeClaimBanner = null, postBingoWinner = null) }
                        if (castConnected) {
                            castManager.sendVerifyOverlay(null)
                        }
                    }
                }
                overlayStatus == "verifying" -> {
                    val claimId = overlayObj["claimId"]?.jsonPrimitive?.longOrNull ?: 0L
                    val playerName = overlayObj["playerName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "Player"
                    if (!localClaimActive) {
                        _ui.update { it.copy(activeClaimBanner = "$playerName — Verifying...") }
                        if (castConnected) {
                            castManager.sendClaimVerifying(claimId, playerName, durationMs = 3000L)
                        }
                    }
                }
                overlayStatus == "bingo" -> {
                    val claimId = overlayObj["claimId"]?.jsonPrimitive?.longOrNull ?: 0L
                    val playerName = overlayObj["playerName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "Player"
                    val winningSeed = overlayObj["winningSeed"]?.jsonPrimitive?.longOrNull
                        ?: overlayObj["seed"]?.jsonPrimitive?.longOrNull
                        ?: 0L
                    val linesText = overlayObj["linesText"]?.jsonPrimitive?.contentOrNull
                        ?: overlayObj["detailText"]?.jsonPrimitive?.contentOrNull
                        ?: overlayObj["detail"]?.jsonPrimitive?.contentOrNull
                        ?: ""
                    val winningCards = runCatching {
                        overlayObj["winningCards"]?.jsonArray?.mapNotNull { elem ->
                            val o = elem.jsonObject
                            val seed = o["seed"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null
                            val cardLines = o["linesText"]?.jsonPrimitive?.contentOrNull ?: ""
                            val cardNum = o["cardNumber"]?.jsonPrimitive?.intOrNull ?: 1
                            WinningCardPayload(seed = seed, linesText = cardLines, cardNumber = cardNum)
                        }.orEmpty()
                    }.getOrDefault(emptyList())
                    if (!localClaimActive) {
                        _ui.update {
                            it.copy(
                                activeClaimBanner = null,
                                postBingoWinner = PostBingoWinnerState(
                                    claimId = claimId,
                                    playerName = playerName,
                                    winningSeed = winningSeed,
                                    linesText = linesText,
                                    winningCards = winningCards
                                )
                            )
                        }
                        if (castConnected) {
                            castManager.sendRemoteVerifyOverlay(overlayObj)
                        }
                    }
                }
                overlayStatus == "no-bingo" -> {
                    val claimId = overlayObj["claimId"]?.jsonPrimitive?.longOrNull ?: 0L
                    val playerName = overlayObj["playerName"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "Player"
                    if (!localClaimActive) {
                        _ui.update { it.copy(activeClaimBanner = "$playerName — No Bingo, resuming...") }
                        if (castConnected) {
                            castManager.sendClaimFalseX(claimId, playerName, xFlashMs = 700L, noBingoMs = 2000L)
                        }
                    }
                }
            }
        }

        pushFullCastSync()
    }

    private fun applyAuthoritativeState(state: AuthoritativeSessionStateDto) {
        applyCallerStateToUi(
            serverNowMs = state.serverNowMs,
            stateVersion = state.stateVersion,
            libraryId = state.libraryId,
            hasFreeSpace = state.hasFreeSpace,
            drawnKeys = state.drawnKeys,
            roundNumber = state.roundNumber,
            started = state.started,
            cs = state.callerState
        )
    }

    private fun ensureServerTimerTickerRunning() {
        if (autoDrawJob?.isActive == true) return
        autoDrawJob = viewModelScope.launch {
            while (isActive) {
                delay(250L)
                val st = _ui.value
                val sess = attachedSessionForSelectedLibrary() ?: break
                if (!st.timerActive || st.gamePaused || st.activeClaimBanner != null || st.postBingoWinner != null || st.roundSummaryMode) {
                    continue
                }
                val nextAt = st.timerNextAtMs ?: continue
                val nowServer = System.currentTimeMillis() + st.clockOffsetMs
                val remMs = nextAt - nowServer
                val remSec = kotlin.math.ceil(remMs / 1000.0).toInt().coerceIn(0, st.autoDrawSeconds.coerceIn(5, 120))
                if (remSec != st.autoDrawRemainingSec) {
                    _ui.update { it.copy(autoDrawRemainingSec = remSec) }
                }
                if (remMs <= 0L && !st.drawInFlight && System.currentTimeMillis() >= autoDrawBackoffUntilMs) {
                    _ui.update { it.copy(drawInFlight = true) }
                    val res = runCatching { api.drawNext(sess.code, expectedVersion = null, reason = "auto_draw") }
                    _ui.update { it.copy(drawInFlight = false) }
                    res.onSuccess { resp ->
                        resp.sessionState?.let { applyAuthoritativeState(it) }
                        if (resp.noop) {
                            autoDrawBackoffUntilMs = System.currentTimeMillis() + 1000L
                            if (resp.reason == "deck_empty") {
                                showToast("All labels have been drawn!")
                            }
                        }
                    }.onFailure {
                        autoDrawBackoffUntilMs = System.currentTimeMillis() + 1000L
                    }
                }
            }
        }
    }

    fun drawNext(): Boolean {
        val sess = attachedSessionForSelectedLibrary()
        if (sess == null) {
            showToast("Start a round first to draw.")
            return false
        }
        val s = _ui.value
        if (s.drawInFlight) return false
        _ui.update { it.copy(drawInFlight = true) }
        viewModelScope.launch {
            runCatching { api.drawNext(sess.code, expectedVersion = s.stateVersion.takeIf { it > 0 }, reason = "manual") }
                .onSuccess { resp ->
                    _ui.update { it.copy(drawInFlight = false) }
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                    if (resp.conflict) {
                        showToast("Synced latest draw from another controller.")
                    } else if (resp.noop && resp.reason == "deck_empty") {
                        showToast("All labels have been drawn!")
                    }
                }
                .onFailure { e ->
                    _ui.update { it.copy(drawInFlight = false) }
                    showToast(e.message ?: "Could not draw next item.")
                }
        }
        return true
    }

    fun undoDraw() {
        val sess = attachedSessionForSelectedLibrary()
        if (sess == null) {
            showToast("Start a round first.")
            return
        }
        if (_ui.value.drawnKeys.isEmpty() || _ui.value.drawInFlight) return
        val expected = _ui.value.stateVersion.takeIf { it > 0 }
        _ui.update { it.copy(drawInFlight = true) }
        viewModelScope.launch {
            runCatching { api.undoLastDraw(sess.code, expectedVersion = expected) }
                .onSuccess { resp ->
                    _ui.update { it.copy(drawInFlight = false) }
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                    if (resp.conflict) {
                        showToast("Synced latest state from another controller.")
                    }
                }
                .onFailure { e ->
                    _ui.update { it.copy(drawInFlight = false) }
                    showToast(e.message ?: "Could not undo draw.")
                }
        }
    }

    fun resetGame() {
        val sess = attachedSessionForSelectedLibrary()
        if (sess == null) {
            showToast("Start a round first.")
            return
        }
        startNewRoundSameLibrary()
    }

    // ==================== SETTINGS: PRICING & PLAY-ALONG ====================
    fun updateGamePricing(cardPriceCents: Int, maxCardsPerPlayer: Int) {
        val isPro = _ui.value.user?.isPro == true
        val clampedMax = maxCardsPerPlayer.coerceIn(1, 20)
        val normalizedPrice = when {
            !isPro -> 0
            cardPriceCents <= 0 -> 0
            else -> cardPriceCents.coerceIn(100, 50000)
        }
        val nextSettings = _ui.value.displaySettings.copy(
            cardPriceCents = normalizedPrice,
            maxCardsPerPlayer = clampedMax
        )
        val disablePlayAlong = normalizedPrice > 0
        val prevHostToken = if (disablePlayAlong) _ui.value.hostPlayerToken else null
        if (disablePlayAlong) {
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
        }
        _ui.update {
            it.copy(
                displaySettings = nextSettings,
                playAlongEnabled = if (disablePlayAlong) false else it.playAlongEnabled,
                isPlayAlongPlaying = if (disablePlayAlong) false else it.isPlayAlongPlaying,
                hostSeeds = if (disablePlayAlong) emptyList() else it.hostSeeds,
                hostWonSeeds = if (disablePlayAlong) emptySet() else it.hostWonSeeds,
                hostPlayerToken = if (disablePlayAlong) null else it.hostPlayerToken,
                hostDaubedKeysBySeed = if (disablePlayAlong) emptyMap() else it.hostDaubedKeysBySeed,
                lobbyPlayers = if (disablePlayAlong) it.lobbyPlayers.filterNot { p -> p.isHost } else it.lobbyPlayers
            )
        }
        if (disablePlayAlong) {
            pushFullCastSync()
        }
        settingsSaveJob?.cancel()
        settingsSaveJob = viewModelScope.launch {
            runCatching { api.saveDisplaySettings(nextSettings) }
            val sess = _ui.value.activeSession
            val lib = _ui.value.selectedLibrary
            if (sess != null && lib != null) {
                if (disablePlayAlong && !prevHostToken.isNullOrBlank()) {
                    runCatching { api.leaveSession(sess.code, prevHostToken) }
                }
                runCatching {
                    api.publishSession(
                        libraryId = lib.id,
                        code = sess.code,
                        oldCode = null,
                        forceNewCode = false,
                        cardPriceCents = normalizedPrice,
                        maxCardsPerPlayer = clampedMax,
                        drawnKeys = _ui.value.drawnKeys,
                        showQrLobby = _ui.value.showQrLobby,
                        playAlongEnabled = if (disablePlayAlong) false else _ui.value.playAlongEnabled,
                        autoDrawSeconds = _ui.value.autoDrawSeconds,
                        hasFreeSpace = _ui.value.sessionHasFreeSpace
                    )
                }.onSuccess { updated ->
                    _ui.update { it.copy(activeSession = updated) }
                    if (disablePlayAlong) {
                        pollSessionOnce(sess.code)
                        pushFullCastSync()
                    }
                }
            }
        }
    }

    fun setPlayAlongEnabled(enabled: Boolean) {
        if (enabled) {
            val alreadySeatedAsHost = _ui.value.lobbyPlayers.any { it.isHost }
            if (!alreadySeatedAsHost && _ui.value.hostPlayerName.isBlank()) {
                showToast("Enter your player name first.")
                return
            }
            val ds = _ui.value.displaySettings
            if (ds.cardPriceCents > 0) {
                showToast("Play-Along Mode is only available on free games (\$0.00/card).")
                return
            }
            if (!alreadySeatedAsHost && (_ui.value.drawnKeys.isNotEmpty() || _ui.value.activeSession?.started == true)) {
                showToast("Cannot join Play-Along after the game has already started.")
                return
            }
            hostExitedSessionCode = null
            val seatedName = _ui.value.lobbyPlayers.firstOrNull { it.isHost }?.displayName.orEmpty()
            _ui.update {
                it.copy(
                    playAlongEnabled = true,
                    timedDrawsEnabled = true,
                    hostPlayerName = it.hostPlayerName.ifBlank { seatedName },
                    autoDrawRemainingSec = it.autoDrawSeconds
                )
            }
            val sess = _ui.value.activeSession
            if (sess != null) {
                joinHostForPlayAlong(sess.code)
                syncSessionFlagsToServer(sess.code, playAlong = true)
            }
        } else {
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
            val prevToken = _ui.value.hostPlayerToken
            val sess = _ui.value.activeSession
            if (sess != null) {
                hostExitedSessionCode = sess.code
            }
            _ui.update {
                it.copy(
                    playAlongEnabled = false,
                    isPlayAlongPlaying = false,
                    hostPlayerToken = null,
                    hostSeeds = emptyList(),
                    hostWonSeeds = emptySet(),
                    hostDaubedKeysBySeed = emptyMap(),
                    hostLastClaimedDraw = -1,
                    lobbyPlayers = it.lobbyPlayers.filterNot { p -> p.isHost }
                )
            }
            pushFullCastSync()
            if (sess != null) {
                syncSessionFlagsToServer(sess.code, playAlong = false)
                if (!prevToken.isNullOrBlank()) {
                    viewModelScope.launch {
                        runCatching { api.leaveSession(sess.code, prevToken) }
                        pollSessionOnce(sess.code)
                        pushFullCastSync()
                    }
                }
            }
        }
    }

    fun setTimedDrawsEnabled(enabled: Boolean) {
        val sess = attachedSessionForSelectedLibrary()
        if (enabled && sess == null) {
            showToast("Start a round first to use Timed Draws.")
            return
        }
        if (enabled) {
            _ui.update {
                it.copy(
                    timedDrawsEnabled = true,
                    autoDrawRemainingSec = if (it.autoDrawRunning) it.autoDrawRemainingSec else it.autoDrawSeconds
                )
            }
        } else {
            if (_ui.value.playAlongEnabled) {
                showToast("Timed Draws is always on while playing along.")
                return
            }
            pauseAutoDrawInternal()
            autoDrawWasRunningBeforeClaim = false
            _ui.update { it.copy(timedDrawsEnabled = false) }
        }
        if (sess != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("timedDrawsEnabled", enabled)
                            put("autoDrawSeconds", _ui.value.autoDrawSeconds)
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        }
    }

    fun toggleHostPause() {
        val sess = attachedSessionForSelectedLibrary()
        val s = _ui.value
        val nextPaused = !s.gamePaused
        if (sess != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("action", if (nextPaused) "pause" else "resume")
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
            return
        }
        if (nextPaused) {
            autoDrawJob?.cancel()
            autoDrawJob = null
            autoDrawWasRunningBeforeClaim = false
            _ui.update {
                it.copy(
                    autoDrawRunning = false,
                    gamePaused = true,
                    pauseOverlayVisible = true
                )
            }
            castManager.sendPauseState(
                paused = true,
                showOverlay = true,
                autoDrawTimer = currentAutoDrawTimerPayload()
            )
        } else {
            _ui.update { it.copy(gamePaused = false, pauseOverlayVisible = false) }
            castManager.sendPauseState(
                paused = false,
                showOverlay = false,
                autoDrawTimer = currentAutoDrawTimerPayload()
            )
        }
    }

    fun dismissPauseOverlay() {
        if (!_ui.value.gamePaused) return
        val sess = attachedSessionForSelectedLibrary()
        if (sess != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject { put("action", "dismiss_pause_overlay") }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
            return
        }
        _ui.update { it.copy(pauseOverlayVisible = false) }
        castManager.sendPauseState(
            paused = true,
            showOverlay = false,
            autoDrawTimer = currentAutoDrawTimerPayload()
        )
    }

    fun exitPlayAlongPlayerSeat() {
        val code = _ui.value.activeSession?.code
        val token = _ui.value.hostPlayerToken
        val hadNoDraws = _ui.value.drawnKeys.isEmpty()
        if (!code.isNullOrBlank()) {
            hostExitedSessionCode = code
        }
        // Keep timedDrawsEnabled = true and leave autoDrawJob / gamePaused / pauseOverlayVisible running!
        _ui.update {
            it.copy(
                isPlayAlongPlaying = false,
                playAlongEnabled = false,
                timedDrawsEnabled = true,
                hostPlayerToken = null,
                hostSeeds = emptyList(),
                hostWonSeeds = emptySet(),
                hostDaubedKeysBySeed = emptyMap(),
                hostLastClaimedDraw = -1,
                castDisconnectBanner = null,
                lobbyPlayers = it.lobbyPlayers.filterNot { p -> p.isHost }
            )
        }
        if (hadNoDraws) {
            pushFullCastSync()
        }
        if (!code.isNullOrBlank() && !token.isNullOrBlank()) {
            viewModelScope.launch {
                runCatching { api.leaveSession(code, token) }
                pollSessionOnce(code)
                if (_ui.value.drawnKeys.isEmpty()) {
                    pushFullCastSync()
                }
            }
        }
        showToast("Returned to Host Controls. Timed draws keep running!")
    }

    fun setAutoDrawSeconds(seconds: Int) {
        val clamped = seconds.coerceIn(5, 60)
        _ui.update {
            it.copy(
                autoDrawSeconds = clamped,
                autoDrawRemainingSec = if (it.autoDrawRunning) it.autoDrawRemainingSec.coerceAtMost(clamped) else clamped
            )
        }
        attachedSessionForSelectedLibrary()?.let { sess ->
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject { put("autoDrawSeconds", clamped) }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        }
    }

    fun setHostPlayerName(name: String) {
        val cur = _ui.value
        // Name is locked while seated in the game (same as players: leave and re-join to change it)
        if (cur.playAlongEnabled) {
            showToast("To change your name, turn off \"I want to play too\" and rejoin.")
            return
        }
        val sanitized = name.replace(Regex("[\\u0000-\\u001F\\u007F]+"), "").take(15)
        _ui.update { it.copy(hostPlayerName = sanitized) }
        tokenStore.saveHostPlayerName(sanitized)
    }

    fun setShowQrLobby(show: Boolean) {
        _ui.update { it.copy(showQrLobby = show) }
        val sess = attachedSessionForSelectedLibrary()
        if (sess != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject { put("showQrLobby", show) }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        } else if (_ui.value.drawnKeys.isEmpty()) {
            pushFullCastSync()
        }
    }

    private fun updateCallReveal(
        transform: (CallRevealSettings) -> CallRevealSettings,
        patchBuilder: (CallRevealSettings, CallRevealSettings) -> JsonObject
    ) {
        val currentState = _ui.value
        val previous = CallRevealSettings(
            showColumn = currentState.showCallColumn,
            waitToShowColumn = currentState.waitToShowCallColumn,
            showLabel = currentState.showCallLabel,
            waitToShowLabel = currentState.waitToShowCallLabel,
            showNumber = currentState.showCallNumber,
            includeCurrentInHistory = currentState.includeCurrentInHistory
        )
        val next = transform(previous)
        val lib = currentState.selectedLibrary

        _ui.update { st ->
            val updatedLib = st.selectedLibrary?.copy(callReveal = next)
            val updatedLibs = if (updatedLib != null) {
                st.libraries.map { l -> if (l.id == updatedLib.id) l.copy(callReveal = next) else l }
            } else {
                st.libraries
            }
            st.copy(
                libraries = updatedLibs,
                selectedLibrary = updatedLib,
                showCallColumn = next.showColumn,
                waitToShowCallColumn = next.waitToShowColumn,
                showCallLabel = next.showLabel,
                waitToShowCallLabel = next.waitToShowLabel,
                showCallNumber = next.showNumber,
                includeCurrentInHistory = next.includeCurrentInHistory
            )
        }

        val sess = attachedSessionForSelectedLibrary()
        if (sess != null) {
            val patch = patchBuilder(previous, next)
            castManager.sendDisplaySettings(
                _ui.value.displaySettings,
                showColumn = next.showColumn,
                waitToShowColumn = next.waitToShowColumn,
                showLabel = next.showLabel,
                waitToShowLabel = next.waitToShowLabel,
                showNumber = next.showNumber,
                includeCurrentInHistory = next.includeCurrentInHistory
            )
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(sess.code, patch)
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        } else {
            pushFullCastSync()
            if (lib != null) {
                viewModelScope.launch {
                    runCatching {
                        api.updateLibraryCallReveal(lib.id, next)
                    }.onSuccess { normalized ->
                        _ui.update { st ->
                            val matchesSelected = st.selectedLibrary?.id == lib.id
                            val updatedLibs = st.libraries.map { l ->
                                if (l.id == lib.id) l.copy(callReveal = normalized) else l
                            }
                            st.copy(
                                libraries = updatedLibs,
                                selectedLibrary = if (matchesSelected) st.selectedLibrary?.copy(callReveal = normalized) else st.selectedLibrary,
                                showCallColumn = if (matchesSelected) normalized.showColumn else st.showCallColumn,
                                waitToShowCallColumn = if (matchesSelected) normalized.waitToShowColumn else st.waitToShowCallColumn,
                                showCallLabel = if (matchesSelected) normalized.showLabel else st.showCallLabel,
                                waitToShowCallLabel = if (matchesSelected) normalized.waitToShowLabel else st.waitToShowCallLabel,
                                showCallNumber = if (matchesSelected) normalized.showNumber else st.showCallNumber,
                                includeCurrentInHistory = if (matchesSelected) normalized.includeCurrentInHistory else st.includeCurrentInHistory
                            )
                        }
                    }
                }
            }
        }
    }

    fun setShowCallColumn(show: Boolean) {
        updateCallReveal(
            transform = { it.copy(showColumn = show) },
            patchBuilder = { _, next -> buildJsonObject { put("showColumn", next.showColumn) } }
        )
    }

    fun setWaitToShowCallColumn(wait: Boolean) {
        updateCallReveal(
            transform = { it.copy(waitToShowColumn = wait) },
            patchBuilder = { _, next -> buildJsonObject { put("waitToShowColumn", next.waitToShowColumn) } }
        )
    }

    fun setShowCallLabel(show: Boolean) {
        updateCallReveal(
            transform = { it.copy(showLabel = show) },
            patchBuilder = { _, next -> buildJsonObject { put("showLabel", next.showLabel) } }
        )
    }

    fun setWaitToShowCallLabel(wait: Boolean) {
        updateCallReveal(
            transform = { prev ->
                val turningOn = !prev.waitToShowLabel && wait
                prev.copy(
                    waitToShowLabel = wait,
                    includeCurrentInHistory = if (turningOn) false else prev.includeCurrentInHistory
                )
            },
            patchBuilder = { prev, next ->
                val turningOn = !prev.waitToShowLabel && next.waitToShowLabel
                buildJsonObject {
                    put("waitToShowLabel", next.waitToShowLabel)
                    if (turningOn) {
                        put("includeCurrentInHistory", false)
                    }
                }
            }
        )
    }

    fun setShowCallNumber(enabled: Boolean) {
        updateCallReveal(
            transform = { it.copy(showNumber = enabled) },
            patchBuilder = { _, next -> buildJsonObject { put("showNumber", next.showNumber) } }
        )
    }

    fun setIncludeCurrentInHistory(enabled: Boolean) {
        updateCallReveal(
            transform = { it.copy(includeCurrentInHistory = enabled) },
            patchBuilder = { _, next -> buildJsonObject { put("includeCurrentInHistory", next.includeCurrentInHistory) } }
        )
    }

    private fun syncSessionFlagsToServer(
        code: String,
        playAlong: Boolean = _ui.value.playAlongEnabled,
        autoDraw: Int = _ui.value.autoDrawSeconds
    ) {
        val lib = _ui.value.selectedLibrary ?: return
        val ds = _ui.value.displaySettings
        viewModelScope.launch {
            runCatching {
                api.publishSession(
                    libraryId = lib.id,
                    code = code,
                    oldCode = null,
                    forceNewCode = false,
                    cardPriceCents = ds.cardPriceCents,
                    maxCardsPerPlayer = ds.maxCardsPerPlayer,
                    drawnKeys = _ui.value.drawnKeys,
                    showQrLobby = _ui.value.showQrLobby,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoDraw,
                    hasFreeSpace = _ui.value.sessionHasFreeSpace
                )
            }.onSuccess { updated ->
                _ui.update { if (it.activeSession?.code == code) it.copy(activeSession = updated) else it }
            }
        }
    }

    private fun joinHostForPlayAlong(code: String) {
        val hostName = _ui.value.hostPlayerName.trim().ifBlank { "Host" }
        val existingTok = _ui.value.hostPlayerToken
        viewModelScope.launch {
            runCatching { api.hostJoinSession(code, displayName = hostName, playerToken = existingTok) }
                .onSuccess { res ->
                    _ui.update {
                        if (it.activeSession?.code != code) it
                        else it.copy(
                            hostPlayerToken = res.playerToken,
                            hostSeeds = res.seeds,
                            hostWonSeeds = it.hostWonSeeds + res.wonSeeds.toSet()
                        )
                    }
                    pollSessionOnce(code)
                    if (_ui.value.activeSession?.code == code && _ui.value.drawnKeys.isEmpty()) {
                        pushFullCastSync()
                    }
                }
                .onFailure { e -> showToast(e.message ?: "Could not deal host play-along card.") }
        }
    }

    // ==================== PLAY-ALONG & TIMED AUTO-DRAW ====================
    fun toggleAutoDrawPlayPause() {
        val s = _ui.value
        val lib = s.selectedLibrary ?: return
        val currentSess = attachedSessionForSelectedLibrary()
        if (currentSess == null) {
            showToast("Start a round first to use Timed Draws.")
            return
        }

        // Standalone Timed Draws mode (works on free & paid games, with or without Cast)
        if (s.timedDrawsEnabled && !s.playAlongEnabled) {
            if (s.autoDrawRunning || s.gamePaused) {
                toggleHostPause()
                return
            }
            if (s.drawnKeys.size >= lib.items.size) {
                showToast("All labels have been drawn!")
                return
            }
            startAutoDrawLoop(sendAtomicStateSync = s.drawnKeys.isEmpty())
            return
        }

        if (s.isPlayAlongPlaying && (s.autoDrawRunning || s.gamePaused)) {
            toggleHostPause()
            return
        }
        if (s.displaySettings.cardPriceCents > 0) {
            showToast("Auto-Draw Play-Along is only for free games.")
            return
        }
        if (!s.isPlayAlongPlaying && s.hostPlayerToken != null && s.hostSeeds.isNotEmpty() && s.drawnKeys.isNotEmpty()) {
            _ui.update { it.copy(isPlayAlongPlaying = true) }
            if (!s.autoDrawRunning && !s.gamePaused && s.drawnKeys.size < lib.items.size) {
                startAutoDrawLoop(sendAtomicStateSync = false)
            }
            return
        }
        if (s.drawnKeys.size >= lib.items.size) {
            showToast("All labels have been drawn!")
            return
        }

        viewModelScope.launch {
            // Ensure host is joined BEFORE draw #1 marks the session started
            if (_ui.value.hostPlayerToken == null || _ui.value.hostSeeds.isEmpty()) {
                runCatching {
                    api.hostJoinSession(
                        currentSess.code,
                        displayName = _ui.value.hostPlayerName.trim().ifBlank { "Host" },
                        playerToken = _ui.value.hostPlayerToken
                    )
                }.onSuccess { res ->
                    _ui.update {
                        if (it.activeSession?.code != currentSess.code) it
                        else it.copy(
                            hostPlayerToken = res.playerToken,
                            hostSeeds = res.seeds,
                            hostWonSeeds = it.hostWonSeeds + res.wonSeeds.toSet()
                        )
                    }
                }
            }
            _ui.update {
                it.copy(
                    isPlayAlongPlaying = true,
                    gamePaused = false,
                    pauseOverlayVisible = false
                )
            }
            startAutoDrawLoop(sendAtomicStateSync = true)
        }
    }

    fun exitPlayAlongToPanel() {
        _ui.update {
            it.copy(
                isPlayAlongPlaying = false,
                castDisconnectBanner = null
            )
        }
    }

    fun disconnectAndEndPlayAlongGame() {
        castManager.disconnect()
        showToast("Disconnected from Chromecast.")
    }

    private fun currentAutoDrawTimerPayload(): AutoDrawTimerPayload {
        val s = _ui.value
        val active = (s.timedDrawsEnabled || s.playAlongEnabled) &&
            (s.autoDrawRunning || s.gamePaused || s.isPlayAlongPlaying) &&
            s.drawnKeys.isNotEmpty() &&
            !s.finalDrawCompleted &&
            !s.roundSummaryMode &&
            s.screen == AppScreen.CALLER
        val duration = s.autoDrawSeconds.coerceIn(5, 60)
        val remaining = s.autoDrawRemainingSec.coerceIn(0, duration)
        val paused = active && (!s.autoDrawRunning || s.gamePaused || s.activeClaimBanner != null || s.postBingoWinner != null)
        return AutoDrawTimerPayload(
            active = active,
            paused = paused,
            durationSec = duration,
            remainingSec = remaining
        )
    }

    private fun startAutoDrawLoop(sendAtomicStateSync: Boolean = false, clearPauseOverlay: Boolean = false) {
        val sess = attachedSessionForSelectedLibrary() ?: run {
            showToast("Start a round first.")
            return
        }
        val isFreshStart = _ui.value.drawnKeys.isEmpty()
        if (isFreshStart) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("timedDrawsEnabled", true)
                            put("autoDrawSeconds", _ui.value.autoDrawSeconds.coerceIn(5, 60))
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                    drawNext()
                }
            }
        } else {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("timedDrawsEnabled", true)
                            put("action", "resume")
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        }
    }

    private fun pauseAutoDrawInternal() {
        autoDrawJob?.cancel()
        autoDrawJob = null
        _ui.update { it.copy(autoDrawRunning = false) }
        val s = _ui.value
        val active = (s.timedDrawsEnabled || s.playAlongEnabled) && s.drawnKeys.isNotEmpty() && !s.roundSummaryMode && s.screen == AppScreen.CALLER
        val duration = s.autoDrawSeconds.coerceIn(5, 60)
        val remaining = s.autoDrawRemainingSec.coerceIn(0, duration)
        castManager.sendAutoDrawTimer(
            active = active,
            paused = active,
            durationSec = duration,
            remainingSec = remaining
        )
    }

    fun toggleHostCardDaub(seed: Long, itemKey: String) {
        if (itemKey == "FREE") return
        _ui.update { st ->
            val current = st.hostDaubedKeysBySeed[seed].orEmpty()
            val next = if (current.contains(itemKey)) current - itemKey else current + itemKey
            st.copy(hostDaubedKeysBySeed = st.hostDaubedKeysBySeed + (seed to next))
        }
    }

    fun submitHostBingoClaim() {
        val s = _ui.value
        val sess = s.activeSession ?: return
        val lib = s.selectedLibrary ?: return
        val token = s.hostPlayerToken ?: run {
            showToast("Host play-along card not ready yet.")
            return
        }
        val minDraws = if (_ui.value.sessionHasFreeSpace) 4 else 5
        val drawnCount = s.drawnKeys.size
        if (s.hostSeeds.isNotEmpty() && s.hostSeeds.all { it in s.hostWonSeeds }) {
            showToast("All of your cards have already won this round!")
            return
        }
        if (drawnCount < minDraws) {
            showToast("BINGO! unlocks after draw #$minDraws.")
            return
        }
        if (drawnCount <= s.hostLastClaimedDraw) {
            showToast("You already pressed BINGO! on draw #$drawnCount.")
            return
        }
        viewModelScope.launch {
            runCatching { api.submitBingoClaim(sess.code, token) }
                .onSuccess { res ->
                    _ui.update { it.copy(hostLastClaimedDraw = drawnCount) }
                    showToast("BINGO! claim submitted (#${res.queuePosition} in queue).")
                    pollSessionOnce(sess.code)
                }
                .onFailure { e ->
                    val msg = e.message ?: "Could not submit BINGO! claim."
                    if (msg.contains("already won", ignoreCase = true)) {
                        _ui.update { st ->
                            st.copy(hostWonSeeds = st.hostWonSeeds + st.hostSeeds.toSet())
                        }
                        pollSessionOnce(sess.code)
                    }
                    showToast(msg)
                }
        }
    }

    // ==================== HOST POLL LOOP & FIFO CLAIM QUEUE ====================
    private fun startSessionPolling(code: String) {
        sessionPollJob?.cancel()
        sessionPollJob = viewModelScope.launch {
            while (isActive) {
                pollSessionOnce(code)
                delay(1800L)
            }
        }
    }

    private suspend fun pollSessionOnce(code: String) {
        runCatching { api.pollSession(code) }
            .onSuccess { poll ->
                val prev = _ui.value
                if (prev.activeSession?.code != code) return@onSuccess
                val playersChanged = prev.lobbyPlayers != poll.players
                val hostLobbyPlayer = poll.players.firstOrNull { it.isHost }
                val hostPlayerId = hostLobbyPlayer?.id
                val wonFromWinners = poll.roundWinners
                    .mapNotNull { w ->
                        val seed = w.winningSeed ?: return@mapNotNull null
                        if (seed in prev.hostSeeds || (hostPlayerId != null && w.playerId == hostPlayerId)) seed else null
                    }
                    .toSet()
                val syncedHostWon = poll.hostWonSeeds.toSet() + wonFromWinners
                val shouldRestoreHostSeat = hostLobbyPlayer != null &&
                    hostExitedSessionCode != code &&
                    prev.hostSeeds.isEmpty() &&
                    prev.displaySettings.cardPriceCents == 0 &&
                    !prev.roundSummaryMode
                val shouldReseatActiveHost = hostLobbyPlayer == null &&
                    prev.playAlongEnabled &&
                    prev.hostPlayerName.isNotBlank() &&
                    prev.drawnKeys.isEmpty() &&
                    !poll.started &&
                    hostExitedSessionCode != code &&
                    prev.displaySettings.cardPriceCents == 0 &&
                    !prev.roundSummaryMode
                val versionAdvanced = poll.stateVersion > prev.stateVersion
                _ui.update {
                    if (it.activeSession?.code != code) it
                    else it.copy(
                        lobbyPlayers = poll.players,
                        roundNumber = poll.roundNumber,
                        roundWinners = mergeRoundWinnersWithLocalPaper(
                            existing = it.roundWinners,
                            polled = poll.roundWinners,
                            currentRound = it.roundNumber,
                            polledRound = poll.roundNumber,
                            hadDraws = it.drawnKeys.isNotEmpty(),
                            polledDrawnCount = poll.drawnKeys.size
                        ),
                        hostWonSeeds = if (syncedHostWon.isNotEmpty()) it.hostWonSeeds + syncedHostWon else it.hostWonSeeds,
                        playAlongEnabled = if (shouldRestoreHostSeat) true else it.playAlongEnabled,
                        hostPlayerName = if (shouldRestoreHostSeat && it.hostPlayerName.isBlank()) hostLobbyPlayer!!.displayName else it.hostPlayerName
                    )
                }
                if (versionAdvanced) {
                    applyCallerStateToUi(
                        serverNowMs = poll.serverNowMs,
                        stateVersion = poll.stateVersion,
                        libraryId = poll.libraryId,
                        hasFreeSpace = poll.hasFreeSpace,
                        drawnKeys = poll.drawnKeys,
                        roundNumber = poll.roundNumber,
                        started = poll.started,
                        cs = poll.callerState
                    )
                } else if (playersChanged && _ui.value.drawnKeys.isEmpty()) {
                    pushFullCastSync()
                }
                val remoteDs = poll.displaySettings
                if (remoteDs != null) {
                    val curUi = _ui.value
                    val curDs = curUi.displaySettings
                    val mergedDs = curDs.copy(
                        theme = remoteDs.theme,
                        imageFit = remoteDs.imageFit,
                        boardFontScale = remoteDs.boardFontScale,
                        enableBingoFlash = remoteDs.enableBingoFlash,
                        showVerifiedCardOnDisplay = remoteDs.showVerifiedCardOnDisplay,
                        disqualifyOnFalseBingo = remoteDs.disqualifyOnFalseBingo,
                        bingoMessage = remoteDs.bingoMessage,
                        bingoColor = remoteDs.bingoColor,
                        bingoFlashSpeed = remoteDs.bingoFlashSpeed,
                        noBingoMessage = remoteDs.noBingoMessage,
                        noBingoColor = remoteDs.noBingoColor,
                        cardPriceCents = remoteDs.cardPriceCents,
                        maxCardsPerPlayer = remoteDs.maxCardsPerPlayer,
                        castAppId = remoteDs.castAppId
                    )
                    if (mergedDs != curDs) {
                        _ui.update { it.copy(displaySettings = mergedDs) }
                        if (castManager.state.value.connected) {
                            castManager.sendDisplaySettings(
                                mergedDs,
                                showColumn = curUi.showCallColumn,
                                waitToShowColumn = curUi.waitToShowCallColumn,
                                showLabel = curUi.showCallLabel,
                                waitToShowLabel = curUi.waitToShowCallLabel,
                                showNumber = curUi.showCallNumber,
                                includeCurrentInHistory = curUi.includeCurrentInHistory
                            )
                        }
                    }
                }
                if (shouldRestoreHostSeat || shouldReseatActiveHost) {
                    joinHostForPlayAlong(code)
                }
                if (poll.pendingClaims.isNotEmpty() && claimQueueJob?.isActive != true && _ui.value.postBingoWinner == null) {
                    startClaimVerificationQueue(code, poll.pendingClaims)
                }
            }
            .onFailure { err ->
                if (err is ApiException && (err.statusCode == 404 || err.statusCode == 410 || err.statusCode == 401) && _ui.value.activeSession?.code == code) {
                    val isGuest = _ui.value.user?.isGuest == true
                    val endedRoundNumber = _ui.value.roundNumber
                    val endedWinners = _ui.value.roundWinners
                    val castConnected = castManager.state.value.connected
                    stopAllSessionLoops()
                    _ui.update {
                        it.copy(
                            activeSession = null,
                            activeSessions = it.activeSessions.filterNot { s -> s.code == code },
                            sessionIssuedSeeds = emptyMap(),
                            sessionSeedCounts = SeedCounts(paper = it.selectedLibrary?.paperSeeds?.size ?: 0),
                            lobbyPlayers = emptyList(),
                            roundWinners = emptyList(),
                            hostPlayerToken = null,
                            hostSeeds = emptyList(),
                            hostWonSeeds = emptySet(),
                            hostDaubedKeysBySeed = emptyMap(),
                            playAlongEnabled = false,
                            isPlayAlongPlaying = false,
                            gamePaused = false,
                            pauseOverlayVisible = false,
                            activeClaimBanner = null,
                            postBingoWinner = null,
                            roundSummaryMode = false,
                            showQrSheet = false
                        )
                    }
                    if (castConnected) {
                        castManager.sendRoundSummary(endedRoundNumber, endedWinners, sessionEnded = true)
                    } else {
                        pushFullCastSync()
                    }
                    if (isGuest) {
                        exitGuestApp(sendCastStandby = false, flushCastOutro = castConnected)
                    } else {
                        showToast("Game $code has ended.")
                    }
                }
            }
    }

    private fun startClaimVerificationQueue(code: String, initialClaims: List<PendingBingoClaim>) {
        if (claimQueueJob?.isActive == true) return
        autoDrawWasRunningBeforeClaim = _ui.value.autoDrawRunning
        if (_ui.value.autoDrawRunning) {
            pauseAutoDrawInternal()
        }

        claimQueueJob = viewModelScope.launch {
            try {
                var queue = initialClaims.sortedBy { it.id }
                val processedIds = mutableSetOf<Long>()
                var wonRound = false

                while (isActive && queue.isNotEmpty() && !wonRound) {
                    val claim = queue.firstOrNull { it.id !in processedIds } ?: break
                    processedIds.add(claim.id)

                    if (_ui.value.activeSession?.code != code) break
                    val lib = _ui.value.selectedLibrary ?: break

                    // Acquire atomic server-side verification lease before running the 3s animation
                    val leaseResp = runCatching { api.resolveClaim(code, claim.id, result = "verifying") }.getOrNull()
                    if (leaseResp?.alreadyClaimed == true) {
                        leaseResp.sessionState?.let { applyAuthoritativeState(it) }
                        continue
                    }
                    leaseResp?.sessionState?.let { applyAuthoritativeState(it) }

                    _ui.update { it.copy(activeClaimBanner = "${claim.displayName} — Verifying...") }
                    castManager.sendClaimVerifying(claim.id, claim.displayName, durationMs = 3000L)

                    delay(3000L)

                    val drawnSet = _ui.value.drawnKeys.toSet()
                    val alreadyWonSet = claim.wonSeeds.toSet()
                    val allPlayerSeeds = claim.allSeeds.ifEmpty { claim.seeds }
                    val seedsToCheck = claim.seeds.filter { it !in alreadyWonSet }
                    val registeredMap = seedsToCheck.associate { it.toString() to IssuedSeedEntry(source = "mobile") }
                    val winningResults = mutableListOf<Pair<VerificationResult, WinningCardPayload>>()

                    for (seed in seedsToCheck) {
                        val vr = runCatching {
                            BingoPrng.verifyCardBingo(
                                items = lib.items,
                                rawSeed = seed.toString(),
                                drawnKeys = drawnSet,
                                freeSpace = _ui.value.sessionHasFreeSpace,
                                paperSeeds = emptySet(),
                                sessionSeeds = registeredMap
                            )
                        }.getOrNull()
                        if (vr != null && vr.hasBingo) {
                            val cardNum = (allPlayerSeeds.indexOf(seed).takeIf { it >= 0 } ?: winningResults.size) + 1
                            val cardLines = if (vr.winningLines.size > 1) "Multiple" else vr.winningLines.firstOrNull()?.name.orEmpty()
                            winningResults.add(
                                vr to WinningCardPayload(
                                    seed = vr.seed,
                                    linesText = cardLines,
                                    cardNumber = cardNum
                                )
                            )
                        }
                    }

                    if (winningResults.isNotEmpty()) {
                        val firstResult = winningResults.first().first
                        val winningCards = winningResults.map { it.second }
                        val linesText = if (winningCards.size == 1) {
                            winningCards.first().linesText
                        } else {
                            winningCards.joinToString(" · ") { wc ->
                                if (wc.linesText.isNotBlank()) "Card ${wc.cardNumber}: ${wc.linesText}" else "Card ${wc.cardNumber}"
                            }
                        }
                        runCatching {
                            api.resolveClaim(
                                code = code,
                                claimId = claim.id,
                                result = "bingo",
                                winningSeed = firstResult.seed,
                                winningDetail = linesText,
                                winningCards = winningCards,
                                supersedeRemaining = false
                            )
                        }
                        val newlyWonSeeds = winningCards.map { it.seed }.toSet()
                        val hostPlayerId = _ui.value.lobbyPlayers.firstOrNull { it.isHost }?.id
                        val isHostClaim = _ui.value.hostSeeds.any { it in newlyWonSeeds } ||
                            (hostPlayerId != null && claim.playerId == hostPlayerId)
                        castManager.sendVerifyOverlay(
                            result = firstResult,
                            playerName = claim.displayName,
                            winningCards = winningCards
                        )
                        _ui.update {
                            it.copy(
                                activeClaimBanner = null,
                                hostWonSeeds = if (isHostClaim) it.hostWonSeeds + newlyWonSeeds else it.hostWonSeeds,
                                postBingoWinner = PostBingoWinnerState(
                                    claimId = claim.id,
                                    playerName = claim.displayName,
                                    winningSeed = firstResult.seed,
                                    linesText = linesText,
                                    winningCards = winningCards
                                )
                            )
                        }
                        // Refresh winners immediately
                        runCatching { api.pollSession(code) }.onSuccess { p ->
                            val polledHostId = p.players.firstOrNull { it.isHost }?.id ?: hostPlayerId
                            val wonFromRound = p.roundWinners
                                .mapNotNull { w ->
                                    val seed = w.winningSeed ?: return@mapNotNull null
                                    if (seed in _ui.value.hostSeeds || (polledHostId != null && w.playerId == polledHostId)) seed else null
                                }
                                .toSet()
                            val polledHostWon = p.hostWonSeeds.toSet() + wonFromRound
                            _ui.update { st ->
                                if (st.activeSession?.code != code) st
                                else st.copy(
                                    roundWinners = mergeRoundWinnersWithLocalPaper(
                                        existing = st.roundWinners,
                                        polled = p.roundWinners,
                                        currentRound = st.roundNumber,
                                        polledRound = p.roundNumber,
                                        hadDraws = st.drawnKeys.isNotEmpty(),
                                        polledDrawnCount = p.drawnKeys.size
                                    ),
                                    lobbyPlayers = p.players,
                                    hostWonSeeds = if (polledHostWon.isNotEmpty()) st.hostWonSeeds + polledHostWon else st.hostWonSeeds
                                )
                            }
                        }
                        wonRound = true
                        break
                    } else {
                        _ui.update { it.copy(activeClaimBanner = "${claim.displayName} — No Bingo, resuming...") }
                        runCatching { api.resolveClaim(code, claim.id, result = "no_bingo") }
                        castManager.sendClaimFalseX(claim.id, claim.displayName, xFlashMs = 700L, noBingoMs = 2000L)
                        delay(2750L)

                        // Re-fetch pending claims in case more arrived during animation
                        val nextPoll = runCatching { api.pollSession(code) }.getOrNull()
                        queue = nextPoll?.pendingClaims
                            ?.filter { it.id !in processedIds }
                            ?.sortedBy { it.id }
                            .orEmpty()
                    }
                }

                if (!wonRound) {
                    _ui.update { it.copy(activeClaimBanner = null) }
                    if ((autoDrawWasRunningBeforeClaim || _ui.value.isPlayAlongPlaying || _ui.value.timedDrawsEnabled) &&
                        (_ui.value.timedDrawsEnabled || _ui.value.playAlongEnabled) &&
                        !_ui.value.gamePaused &&
                        _ui.value.postBingoWinner == null &&
                        !_ui.value.roundSummaryMode
                    ) {
                        autoDrawWasRunningBeforeClaim = false
                        startAutoDrawLoop()
                    } else {
                        autoDrawWasRunningBeforeClaim = false
                    }
                }
            } finally {
                claimQueueJob = null
            }
        }
    }

    // ==================== POST-BINGO & CHAMPION TROPHY FLOW ====================
    fun keepPlayingAfterBingo() {
        val overlayId = _ui.value.activeOverlayId
        castManager.sendVerifyOverlay(null)
        _ui.update { it.copy(postBingoWinner = null, activeClaimBanner = null, activeOverlayId = null) }
        val activeCode = attachedSessionForSelectedLibrary()?.code
        if (activeCode != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        activeCode,
                        buildJsonObject {
                            put("action", "dismiss_overlay")
                            if (!overlayId.isNullOrBlank()) put("overlayId", overlayId)
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
                pollSessionOnce(activeCode)
            }
        }
    }

    fun endRoundWithTrophy() {
        claimQueueJob?.cancel()
        claimQueueJob = null
        pauseAutoDrawInternal()
        autoDrawWasRunningBeforeClaim = false
        val s = _ui.value
        _ui.update {
            it.copy(
                postBingoWinner = null,
                activeClaimBanner = null,
                roundSummaryMode = true,
                gamePaused = false,
                pauseOverlayVisible = false,
                isPlayAlongPlaying = false
            )
        }
        castManager.sendRoundSummary(s.roundNumber, s.roundWinners)
        attachedSessionForSelectedLibrary()?.let { sess ->
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("action", "end_round_summary")
                            put("roundSummary", buildJsonObject {
                                put("roundNumber", s.roundNumber)
                                put("winners", buildJsonArray {
                                    s.roundWinners.forEach { w ->
                                        add(buildJsonObject {
                                            put("playerName", w.displayName)
                                            put("displayName", w.displayName)
                                            if (w.winningSeed != null) put("winningSeed", w.winningSeed)
                                            if (w.linesText.isNotBlank()) put("linesText", w.linesText)
                                        })
                                    }
                                })
                            })
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        }
    }

    fun resetBoardKeepCards() {
        val sess = _ui.value.activeSession ?: return
        val lib = _ui.value.selectedLibrary ?: return
        if (_ui.value.roundWinners.isNotEmpty() && !_ui.value.roundSummaryMode) {
            endRoundWithTrophy()
            showToast("Showing round winners — tap Play Again (Keep Cards) when ready to clear the board.")
            return
        }
        val showQr = _ui.value.showQrLobby
        val playAlong = _ui.value.playAlongEnabled && _ui.value.displaySettings.cardPriceCents == 0
        val autoSec = _ui.value.autoDrawSeconds

        claimQueueJob?.cancel()
        claimQueueJob = null
        autoDrawJob?.cancel()
        autoDrawJob = null
        autoDrawWasRunningBeforeClaim = false
        lastPushedOverlayKey = null

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.startNewRound(
                    code = sess.code,
                    showQrLobby = showQr,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoSec,
                    keepCards = true
                )
            }.onSuccess { updatedSess ->
                tokenStore.saveLocalDraws(lib.id, emptyList())
                hostExitedSessionCode = null
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = updatedSess,
                        roundNumber = updatedSess.roundNumber,
                        drawnKeys = emptyList(),
                        roundWinners = emptyList(),
                        hostWonSeeds = emptySet(),
                        hostDaubedKeysBySeed = emptyMap(),
                        hostLastClaimedDraw = -1,
                        postBingoWinner = null,
                        activeClaimBanner = null,
                        roundSummaryMode = false,
                        gamePaused = false,
                        pauseOverlayVisible = false,
                        isPlayAlongPlaying = false,
                        verifyResult = null,
                        activeOverlayId = null,
                        timerActive = false,
                        timerNextAtMs = null,
                        timerRemainingMs = null,
                        finalDrawCompleted = false,
                        finalDrawCompletedAtMs = null,
                        stateVersion = updatedSess.stateVersion.takeIf { v -> v > 0 } ?: it.stateVersion,
                        showCallColumn = updatedSess.callerState?.showColumn ?: it.showCallColumn,
                        waitToShowCallColumn = updatedSess.callerState?.waitToShowColumn ?: it.waitToShowCallColumn,
                        showCallLabel = updatedSess.callerState?.showLabel ?: it.showCallLabel,
                        waitToShowCallLabel = updatedSess.callerState?.waitToShowLabel ?: it.waitToShowCallLabel,
                        showCallNumber = updatedSess.callerState?.showNumber ?: it.showCallNumber,
                        includeCurrentInHistory = updatedSess.callerState?.includeCurrentInHistory ?: it.includeCurrentInHistory,
                        playAlongEnabled = playAlong,
                        autoDrawRunning = false,
                        autoDrawRemainingSec = autoSec
                    )
                }
                pushFullCastSync()
                showToast("Board reset — Round ${updatedSess.roundNumber} ready (cards kept)!")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not reset board.")
            }
        }
    }

    fun startNewRoundSameLibrary(forceSkipSummary: Boolean = false) {
        val sess = _ui.value.activeSession ?: return
        val lib = _ui.value.selectedLibrary ?: return
        if (!forceSkipSummary && _ui.value.roundWinners.isNotEmpty() && !_ui.value.roundSummaryMode) {
            endRoundWithTrophy()
            showToast("Showing round winners — tap New Round (New Cards) when ready to deal fresh cards.")
            return
        }
        val showQr = _ui.value.showQrLobby
        val playAlong = _ui.value.playAlongEnabled && _ui.value.displaySettings.cardPriceCents == 0
        val autoSec = _ui.value.autoDrawSeconds

        claimQueueJob?.cancel()
        claimQueueJob = null
        autoDrawJob?.cancel()
        autoDrawJob = null
        autoDrawWasRunningBeforeClaim = false
        lastPushedOverlayKey = null

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.startNewRound(
                    code = sess.code,
                    showQrLobby = showQr,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = autoSec,
                    keepCards = false
                )
            }.onSuccess { updatedSess ->
                tokenStore.saveLocalDraws(lib.id, emptyList())
                hostExitedSessionCode = null
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = updatedSess,
                        roundNumber = updatedSess.roundNumber,
                        drawnKeys = emptyList(),
                        hostWonSeeds = emptySet(),
                        hostDaubedKeysBySeed = emptyMap(),
                        hostLastClaimedDraw = -1,
                        postBingoWinner = null,
                        activeClaimBanner = null,
                        roundSummaryMode = false,
                        gamePaused = false,
                        pauseOverlayVisible = false,
                        isPlayAlongPlaying = false,
                        verifyResult = null,
                        activeOverlayId = null,
                        timerActive = false,
                        timerNextAtMs = null,
                        timerRemainingMs = null,
                        finalDrawCompleted = false,
                        finalDrawCompletedAtMs = null,
                        stateVersion = updatedSess.stateVersion.takeIf { v -> v > 0 } ?: it.stateVersion,
                        roundWinners = emptyList(),
                        showCallColumn = updatedSess.callerState?.showColumn ?: it.showCallColumn,
                        waitToShowCallColumn = updatedSess.callerState?.waitToShowColumn ?: it.waitToShowCallColumn,
                        showCallLabel = updatedSess.callerState?.showLabel ?: it.showCallLabel,
                        waitToShowCallLabel = updatedSess.callerState?.waitToShowLabel ?: it.waitToShowCallLabel,
                        showCallNumber = updatedSess.callerState?.showNumber ?: it.showCallNumber,
                        includeCurrentInHistory = updatedSess.callerState?.includeCurrentInHistory ?: it.includeCurrentInHistory,
                        playAlongEnabled = playAlong,
                        autoDrawRunning = false,
                        autoDrawRemainingSec = autoSec
                    )
                }
                if (playAlong) {
                    joinHostForPlayAlong(updatedSess.code)
                }
                pushFullCastSync()
                showToast("Round ${updatedSess.roundNumber} ready!")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not start new round.")
            }
        }
    }

    // ==================== MANUAL PAPER-CARD VERIFICATION ====================
    fun togglePaperVerifier() = _ui.update { it.copy(showPaperVerifier = !it.showPaperVerifier) }

    fun setSessionHasFreeSpace(enabled: Boolean) {
        val s = _ui.value
        val lib = s.selectedLibrary ?: return
        if (lib.items.size < 25) {
            showToast("Add at least 25 items to play without a FREE space.")
            return
        }
        if (s.drawnKeys.isNotEmpty() || s.lobbyPlayers.isNotEmpty()) {
            showToast("Locked once players join or the round starts.")
            return
        }
        _ui.update { it.copy(sessionHasFreeSpace = enabled) }
        val sess = attachedSessionForSelectedLibrary()
        if (sess != null) {
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject { put("hasFreeSpace", enabled) }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }.onFailure { e ->
                    showToast(e.message ?: "Could not update free space setting.")
                }
            }
        } else {
            pushFullCastSync()
        }
    }

    private fun effectiveActivePaperBatches(lib: BingoLibrary): Set<String>? {
        val bundles = lib.paperBundles
        if (bundles.isEmpty()) return emptySet()
        val valid = bundles.map { it.batchLabel }.toSet()
        val raw = _ui.value.activePaperBatches
        if (raw != null) {
            val selected = raw.filter { it in valid }.toSet()
            return if (selected.isEmpty() && bundles.size > 1) null else selected
        }
        return if (bundles.size == 1) setOf(bundles[0].batchLabel) else null
    }

    fun togglePaperBatch(batchLabel: String) {
        val lib = _ui.value.selectedLibrary ?: return
        val bundles = lib.paperBundles
        val current = (_ui.value.activePaperBatches ?: if (bundles.size == 1) listOf(bundles[0].batchLabel) else emptyList()).toMutableSet()
        if (batchLabel in current) {
            current.remove(batchLabel)
        } else {
            current.add(batchLabel)
        }
        val nextList = current.toList()
        _ui.update { it.copy(activePaperBatches = nextList) }
        val sess = attachedSessionForSelectedLibrary() ?: return
        viewModelScope.launch {
            runCatching {
                val patch = kotlinx.serialization.json.buildJsonObject {
                    put("action", kotlinx.serialization.json.JsonPrimitive("set_active_paper_batches"))
                    put(
                        "batches",
                        kotlinx.serialization.json.buildJsonArray {
                            nextList.forEach { add(kotlinx.serialization.json.JsonPrimitive(it)) }
                        }
                    )
                }
                val resp = api.updateCallerState(sess.code, patch)
                resp.sessionState?.let { applyAuthoritativeState(it) }
            }
        }
    }

    private fun mergeRoundWinnersWithLocalPaper(
        existing: List<RoundWinner>,
        polled: List<RoundWinner>,
        currentRound: Int,
        polledRound: Int,
        hadDraws: Boolean,
        polledDrawnCount: Int
    ): List<RoundWinner> {
        val resetToEmpty = hadDraws && polledDrawnCount == 0
        if (polledRound != currentRound || resetToEmpty) return polled
        val polledSeeds = polled.mapNotNull { it.winningSeed }.toSet()
        val localPaper = existing.filter { w ->
            w.claimId < 0L && w.winningSeed != null && w.winningSeed !in polledSeeds
        }
        return if (localPaper.isEmpty()) polled else polled + localPaper
    }

    fun verifyCard(rawSeed: String) {
        val lib = _ui.value.selectedLibrary ?: return
        val parsedSeed = rawSeed.filter { it.isDigit() }.toLongOrNull()
        val allPaperSet = lib.paperSeeds.toSet()
        val isPhoneSeed = parsedSeed != null &&
            _ui.value.sessionIssuedSeeds[parsedSeed.toString()]?.source == "mobile"
        val allowedBatches = effectiveActivePaperBatches(lib)
        if (!isPhoneSeed && parsedSeed != null && parsedSeed in allPaperSet) {
            if (allowedBatches == null) {
                showToast("Select which paper bundle(s) are in play before verifying paper Card #$parsedSeed.")
                return
            }
            val cardBatch = lib.paperSeedBatchLabel(parsedSeed)
            if (lib.paperBundles.isNotEmpty() && cardBatch !in allowedBatches) {
                val labelText = cardBatch.ifBlank { "(Unlabeled Batch)" }
                showToast("Card #$parsedSeed belongs to bundle \"$labelText\", which is not in play.")
                return
            }
        }
        val filteredPaperSeeds = if (lib.paperBundles.isEmpty()) {
            allPaperSet
        } else if (allowedBatches == null) {
            emptySet()
        } else {
            allPaperSet.filter { lib.paperSeedBatchLabel(it) in allowedBatches }.toSet()
        }
        val isPaperSeed = parsedSeed != null && parsedSeed in filteredPaperSeeds && !isPhoneSeed
        val effectiveFreeSpace = if (isPaperSeed) {
            lib.paperSeedHasFreeSpace(parsedSeed) ?: _ui.value.sessionHasFreeSpace
        } else {
            _ui.value.sessionHasFreeSpace
        }
        runCatching {
            BingoPrng.verifyCardBingo(
                items = lib.items,
                rawSeed = rawSeed,
                drawnKeys = _ui.value.drawnKeys.toSet(),
                freeSpace = effectiveFreeSpace,
                paperSeeds = filteredPaperSeeds,
                sessionSeeds = _ui.value.sessionIssuedSeeds
            )
        }.onSuccess { result ->
            _ui.update { state ->
                val updatedWinners = if (
                    result.hasBingo &&
                    result.isRegistered &&
                    state.roundWinners.none { it.winningSeed == result.seed }
                ) {
                    val linesText = when {
                        result.winningLines.size > 1 -> "Multiple"
                        else -> result.winningLines.joinToString(", ") { it.name }
                    }
                    state.roundWinners + RoundWinner(
                        claimId = -result.seed,
                        displayName = "Card #${result.seed}",
                        winningSeed = result.seed,
                        winningDetail = if (linesText.isNotBlank()) JsonPrimitive(linesText) else null
                    )
                } else {
                    state.roundWinners
                }
                state.copy(verifyResult = result, roundWinners = updatedWinners)
            }
            castManager.sendVerifyOverlay(result)
        }.onFailure { e ->
            showToast(e.message ?: "Enter a valid numeric card seed.")
        }
    }

    fun dismissVerification() {
        val overlayId = _ui.value.activeOverlayId
        _ui.update { it.copy(verifyResult = null, activeOverlayId = null) }
        castManager.sendVerifyOverlay(null)
        attachedSessionForSelectedLibrary()?.let { sess ->
            viewModelScope.launch {
                runCatching {
                    api.updateCallerState(
                        sess.code,
                        buildJsonObject {
                            put("action", "dismiss_overlay")
                            if (!overlayId.isNullOrBlank()) put("overlayId", overlayId)
                        }
                    )
                }.onSuccess { resp ->
                    resp.sessionState?.let { applyAuthoritativeState(it) }
                }
            }
        }
    }

    fun startNewSessionEndingOther(oldCode: String) {
        viewModelScope.launch {
            runCatching { api.endSession(oldCode) }
            _ui.update { it.copy(activeSessions = it.activeSessions.filterNot { s -> s.code == oldCode }) }
            publishGameCode(forceNewCode = false)
        }
    }

    fun endActiveSession() {
        val code = _ui.value.activeSession?.code ?: return
        endSession(code)
    }

    // ==================== PHONE GAME CODE & QR ====================
    fun publishGameCode(forceNewCode: Boolean) {
        val lib = _ui.value.selectedLibrary ?: return
        val needed = if (_ui.value.sessionHasFreeSpace) 24 else 25
        if (lib.items.size < needed) {
            showToast("Library needs at least $needed items before publishing a Game Code.")
            return
        }
        val prev = _ui.value.activeSession
        val ds = _ui.value.displaySettings
        val playAlong = if (ds.cardPriceCents > 0) false else _ui.value.playAlongEnabled

        viewModelScope.launch {
            _ui.update { it.copy(busy = true) }
            runCatching {
                api.publishSession(
                    libraryId = lib.id,
                    code = if (!forceNewCode) prev?.code else null,
                    oldCode = if (forceNewCode) prev?.code else null,
                    forceNewCode = forceNewCode,
                    cardPriceCents = ds.cardPriceCents,
                    maxCardsPerPlayer = ds.maxCardsPerPlayer,
                    drawnKeys = if (forceNewCode) emptyList() else _ui.value.drawnKeys,
                    showQrLobby = _ui.value.showQrLobby,
                    playAlongEnabled = playAlong,
                    autoDrawSeconds = _ui.value.autoDrawSeconds,
                    hasFreeSpace = _ui.value.sessionHasFreeSpace
                )
            }.onSuccess { session ->
                if (forceNewCode) {
                    tokenStore.saveLocalDraws(lib.id, emptyList())
                hostExitedSessionCode = null
                }
                _ui.update {
                    it.copy(
                        busy = false,
                        activeSession = session,
                        activeSessions = listOf(session) + it.activeSessions.filterNot { s -> s.code == session.code },
                        roundNumber = session.roundNumber,
                        stateVersion = 0, // force immediate hydrate from poll
                        drawnKeys = if (forceNewCode) emptyList() else it.drawnKeys,
                        verifyResult = if (forceNewCode) null else it.verifyResult,
                        lobbyPlayers = if (forceNewCode) emptyList() else it.lobbyPlayers,
                        roundWinners = if (forceNewCode) emptyList() else it.roundWinners,
                        postBingoWinner = if (forceNewCode) null else it.postBingoWinner,
                        roundSummaryMode = if (forceNewCode) false else it.roundSummaryMode,
                        hostSeeds = if (forceNewCode) emptyList() else it.hostSeeds,
                        hostWonSeeds = if (forceNewCode) emptySet() else it.hostWonSeeds,
                        hostDaubedKeysBySeed = if (forceNewCode) emptyMap() else it.hostDaubedKeysBySeed,
                        hostLastClaimedDraw = if (forceNewCode) -1 else it.hostLastClaimedDraw,
                        sessionSeedCounts = session.seedCounts,
                        showQrSheet = true
                    )
                }
                pushFullCastSync()
                startLedgerPolling(session.code)
                startSessionPolling(session.code)
                if (playAlong && (forceNewCode || _ui.value.hostPlayerToken == null)) {
                    joinHostForPlayAlong(session.code)
                }
                pollSessionOnce(session.code)
                showToast(if (forceNewCode) "New Game Code: ${session.code}" else "Published Game Code: ${session.code}")
            }.onFailure { e ->
                _ui.update { it.copy(busy = false) }
                showToast(e.message ?: "Could not publish Game Code.")
            }
        }
    }

    fun endSession(code: String) {
        viewModelScope.launch {
            runCatching { api.endSession(code) }
                .onSuccess {
                    val wasCurrent = _ui.value.activeSession?.code == code
                    val endedRoundNumber = _ui.value.roundNumber
                    val endedWinners = _ui.value.roundWinners
                    val castConnected = castManager.state.value.connected
                    if (wasCurrent) {
                        stopAllSessionLoops()
                    }
                    _ui.update {
                        it.copy(
                            activeSessions = it.activeSessions.filterNot { s -> s.code == code },
                            activeSession = if (wasCurrent) null else it.activeSession,
                            sessionIssuedSeeds = if (wasCurrent) emptyMap() else it.sessionIssuedSeeds,
                            sessionSeedCounts = if (wasCurrent) SeedCounts(paper = it.selectedLibrary?.paperSeeds?.size ?: 0) else it.sessionSeedCounts,
                            lobbyPlayers = if (wasCurrent) emptyList() else it.lobbyPlayers,
                            roundWinners = if (wasCurrent) emptyList() else it.roundWinners,
                            postBingoWinner = if (wasCurrent) null else it.postBingoWinner,
                            activeClaimBanner = if (wasCurrent) null else it.activeClaimBanner,
                            roundSummaryMode = if (wasCurrent) false else it.roundSummaryMode,
                            gamePaused = if (wasCurrent) false else it.gamePaused,
                            pauseOverlayVisible = if (wasCurrent) false else it.pauseOverlayVisible,
                            isPlayAlongPlaying = if (wasCurrent) false else it.isPlayAlongPlaying,
                            hostPlayerToken = if (wasCurrent) null else it.hostPlayerToken,
                            hostSeeds = if (wasCurrent) emptyList() else it.hostSeeds,
                            hostWonSeeds = if (wasCurrent) emptySet() else it.hostWonSeeds,
                            hostDaubedKeysBySeed = if (wasCurrent) emptyMap() else it.hostDaubedKeysBySeed,
                            showQrSheet = if (wasCurrent) false else it.showQrSheet
                        )
                    }
                    if (wasCurrent) {
                        if (castConnected) {
                            castManager.sendRoundSummary(endedRoundNumber, endedWinners, sessionEnded = true)
                        } else {
                            pushFullCastSync()
                        }
                    }
                    if (_ui.value.user?.isGuest == true) {
                        exitGuestApp(sendCastStandby = false, flushCastOutro = castConnected)
                    } else {
                        showToast("Ended Game Code $code.")
                    }
                }
                .onFailure { e ->
                    if (_ui.value.user?.isGuest == true && e is ApiException && (e.statusCode == 401 || e.statusCode == 404 || e.statusCode == 410)) {
                        exitGuestApp(sendCastStandby = true)
                    } else {
                        showToast(e.message ?: "Could not end session.")
                    }
                }
        }
    }

    private fun startLedgerPolling(code: String) {
        ledgerPollJob?.cancel()
        ledgerPollJob = viewModelScope.launch {
            while (isActive) {
                runCatching { api.getSessionLedger(code) }
                    .onSuccess { ledger ->
                        _ui.update {
                            if (it.activeSession?.code != code) it
                            else it.copy(
                                sessionIssuedSeeds = ledger.issuedSeeds,
                                sessionSeedCounts = ledger.seedCounts,
                                activeSession = it.activeSession.copy(
                                    started = ledger.started,
                                    drawnCount = ledger.drawnCount,
                                    seedCounts = ledger.seedCounts
                                )
                            )
                        }
                    }
                delay(12_000L)
            }
        }
    }

    fun buildJoinUrl(code: String): String =
        "${tokenStore.getEffectivePlayBaseUrl().trimEnd('/')}/play/?code=${android.net.Uri.encode(code)}"

    fun openStudioInBrowser(
        libraryId: Int? = _ui.value.selectedLibrary?.id,
        onUrlReady: (String) -> Unit
    ) {
        val fallbackUrl = "${tokenStore.getEffectivePlayBaseUrl().trimEnd('/')}/studio/"
        viewModelScope.launch {
            runCatching {
                api.requestWebHandoffUrl(libraryId)
            }.onSuccess { url ->
                onUrlReady(url)
            }.onFailure { err ->
                _ui.update {
                    it.copy(
                        statusToast = err.message ?: "Could not sign you in automatically — opening Studio."
                    )
                }
                onUrlReady(fallbackUrl)
            }
        }
    }

    // ==================== UI TOGGLES & LIVE CAST DISPLAY SETTINGS ====================
    fun toggleFlashboard() = _ui.update { it.copy(showFlashboard = !it.showFlashboard) }
    fun toggleHistory() = _ui.update { it.copy(showHistory = !it.showHistory) }
    fun setQrSheetVisible(show: Boolean) = _ui.update { it.copy(showQrSheet = show) }
    fun setCastSettingsSheetVisible(show: Boolean) {
        _ui.update { it.copy(showCastSettingsSheet = show) }
        if (!show && _ui.value.playAlongEnabled) {
            _ui.value.activeSession?.let { sess ->
                joinHostForPlayAlong(sess.code)
            }
        }
    }

    fun updateDisplaySettings(transform: (DisplaySettings) -> DisplaySettings) {
        val next = transform(_ui.value.displaySettings)
        _ui.update { it.copy(displaySettings = next) }
        castManager.sendDisplaySettings(
            next,
            showColumn = _ui.value.showCallColumn,
            waitToShowColumn = _ui.value.waitToShowCallColumn,
            showLabel = _ui.value.showCallLabel,
            waitToShowLabel = _ui.value.waitToShowCallLabel,
            showNumber = _ui.value.showCallNumber,
            includeCurrentInHistory = _ui.value.includeCurrentInHistory
        )

        settingsSaveJob?.cancel()
        settingsSaveJob = viewModelScope.launch {
            delay(400L)
            runCatching { api.saveDisplaySettings(next) }
        }
    }

    fun pushFullCastSync() {
        val s = _ui.value
        val lib = s.selectedLibrary
        val isAttached = lib != null && s.activeSession != null && s.activeSession.libraryId == lib.id
        if (s.screen == AppScreen.CALLER && isAttached) {
            val summary = if (s.roundSummaryMode) RoundSummaryState(s.roundNumber, s.roundWinners) else null
            castManager.sendStateSync(
                library = lib,
                drawnKeys = s.drawnKeys,
                gameCode = s.activeSession?.code,
                displaySettings = s.displaySettings,
                overlay = s.verifyResult,
                players = s.lobbyPlayers,
                showQrLobby = s.showQrLobby,
                roundSummary = summary,
                autoDrawTimer = currentAutoDrawTimerPayload(),
                pauseState = PauseStatePayload(paused = s.gamePaused, showOverlay = s.pauseOverlayVisible),
                hasFreeSpace = s.sessionHasFreeSpace,
                showColumn = s.showCallColumn,
                waitToShowColumn = s.waitToShowCallColumn,
                showLabel = s.showCallLabel,
                waitToShowLabel = s.waitToShowCallLabel,
                showNumber = s.showCallNumber,
                includeCurrentInHistory = s.includeCurrentInHistory,
                finalDrawCompleted = s.finalDrawCompleted,
                finalDrawCompletedAtMs = s.finalDrawCompletedAtMs,
                remoteOverlayState = s.activeSession?.callerState?.overlayState
            )
        } else {
            castManager.sendStandby()
        }
    }

    override fun onCleared() {
        super.onCleared()
        guestExpiryJob?.cancel()
        stopAllSessionLoops()
        castManager.destroy()
    }
}
