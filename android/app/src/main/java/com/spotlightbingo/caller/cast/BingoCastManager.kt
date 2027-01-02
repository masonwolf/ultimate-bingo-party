package com.spotlightbingo.caller.cast

import android.content.Context
import com.spotlightbingo.caller.BuildConfig
import com.spotlightbingo.caller.core.BingoLibrary
import com.spotlightbingo.caller.core.BingoPrng
import com.spotlightbingo.caller.core.DisplaySettings
import com.spotlightbingo.caller.core.LobbyPlayer
import com.spotlightbingo.caller.core.PauseStatePayload
import com.spotlightbingo.caller.core.RoundSummaryState
import com.spotlightbingo.caller.core.RoundWinner
import com.spotlightbingo.caller.core.VerificationResult
import com.spotlightbingo.caller.core.WinningCardPayload
import com.google.android.gms.cast.Cast
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManagerListener
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class CastUiState(
    val connected: Boolean = false,
    val connecting: Boolean = false,
    val deviceName: String = ""
)

data class AutoDrawTimerPayload(
    val active: Boolean,
    val paused: Boolean,
    val durationSec: Int,
    val remainingSec: Int
)

/**
 * Manages the Google Cast session & custom message protocol (urn:x-cast:com.custombingo.game)
 * between the native Android Caller App and the Custom Web Receiver on Chromecast / Google TV.
 */
class BingoCastManager(
    context: Context,
    private val resolveAssetUrl: (String) -> String,
    private val onRequestFullSync: () -> Unit,
    private val getPlayBaseUrl: () -> String = { BuildConfig.PLAY_BASE_URL.trimEnd('/') }
) {
    private val namespace = BuildConfig.CAST_NAMESPACE
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val json = Json { ignoreUnknownKeys = true }

    private val _state = MutableStateFlow(CastUiState())
    val state: StateFlow<CastUiState> = _state.asStateFlow()

    private var castContext: CastContext? = null
    private var activeSession: CastSession? = null
    private var pingJob: Job? = null

    /**
     * Optional mirror hook invoked for every non-PING display message so the Caller App
     * can relay live display state to remote Web Audience Displays even without Chromecast.
     */
    var onDisplayEnvelope: ((type: String, payload: JsonObject) -> Unit)? = null

    private val messageCallback = Cast.MessageReceivedCallback { _, _, message ->
        val type = runCatching {
            val obj = json.parseToJsonElement(message) as? JsonObject
            obj?.get("type")?.jsonPrimitive?.content
        }.getOrNull()
        if (type == "RECEIVER_READY") {
            onRequestFullSync()
        }
    }

    private val sessionListener = object : SessionManagerListener<CastSession> {
        override fun onSessionStarting(session: CastSession) {
            _state.value = CastUiState(connected = false, connecting = true, deviceName = session.castDevice?.friendlyName.orEmpty())
        }

        override fun onSessionStarted(session: CastSession, sessionId: String) {
            attachSession(session)
        }

        override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {
            attachSession(session)
        }

        override fun onSessionResuming(session: CastSession, sessionId: String) {
            _state.value = CastUiState(connected = false, connecting = true, deviceName = session.castDevice?.friendlyName.orEmpty())
        }

        override fun onSessionEnded(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionStartFailed(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionResumeFailed(session: CastSession, error: Int) {
            detachSession()
        }

        override fun onSessionEnding(session: CastSession) {}
        override fun onSessionSuspended(session: CastSession, reason: Int) {}
    }

    init {
        runCatching {
            val ctx = CastContext.getSharedInstance(context.applicationContext)
            castContext = ctx
            ctx.sessionManager.addSessionManagerListener(sessionListener, CastSession::class.java)
            ctx.sessionManager.currentCastSession?.let { attachSession(it) }
        }
    }

    private fun attachSession(session: CastSession) {
        activeSession = session
        runCatching { session.setMessageReceivedCallbacks(namespace, messageCallback) }
        _state.value = CastUiState(
            connected = true,
            connecting = false,
            deviceName = session.castDevice?.friendlyName.orEmpty().ifBlank { "Chromecast TV" }
        )
        startPingLoop()
        onRequestFullSync()
    }

    private fun detachSession() {
        pingJob?.cancel()
        pingJob = null
        activeSession = null
        _state.value = CastUiState(connected = false, connecting = false, deviceName = "")
    }

    private fun startPingLoop() {
        pingJob?.cancel()
        pingJob = scope.launch {
            while (isActive && activeSession != null) {
                delay(30_000L)
                sendEnvelope("PING", buildJsonObject { put("ts", System.currentTimeMillis()) })
            }
        }
    }

    private fun sendEnvelope(type: String, payload: JsonObject) {
        if (type != "PING" && type != "EXIT") {
            onDisplayEnvelope?.invoke(type, payload)
        }
        val session = activeSession ?: castContext?.sessionManager?.currentCastSession ?: return
        if (!session.isConnected) return
        if (activeSession == null) activeSession = session
        val envelope = buildJsonObject {
            put("type", type)
            put("payload", payload)
        }.toString()
        runCatching {
            session.sendMessage(namespace, envelope)
        }
    }

    private var lastPreloadedLibKey: String = ""

    private fun sendPreloadImagesIfNeeded(library: BingoLibrary, resolveAssetUrl: (String) -> String) {
        val libKey = "${library.id}:${library.items.size}"
        if (libKey == lastPreloadedLibKey) return
        lastPreloadedLibKey = libKey
        val urls = library.items
            .mapNotNull { item -> item.imageRef?.takeIf(String::isNotBlank)?.let(resolveAssetUrl) }
            .distinct()
            .take(120)
        urls.chunked(40).forEach { chunk ->
            sendEnvelope("PRELOAD_IMAGES", buildJsonObject {
                put("urls", buildJsonArray { chunk.forEach { url -> add(JsonPrimitive(url)) } })
            })
        }
    }

    fun sendStateSync(
        library: BingoLibrary,
        drawnKeys: List<String>,
        gameCode: String?,
        displaySettings: DisplaySettings,
        overlay: VerificationResult?,
        players: List<LobbyPlayer> = emptyList(),
        showQrLobby: Boolean = true,
        roundSummary: RoundSummaryState? = null,
        autoDrawTimer: AutoDrawTimerPayload? = null,
        pauseState: PauseStatePayload? = null,
        hasFreeSpace: Boolean = library.hasFreeSpace,
        showColumn: Boolean = true,
        waitToShowColumn: Boolean = false,
        showLabel: Boolean = true,
        waitToShowLabel: Boolean = false,
        showNumber: Boolean? = null,
        includeCurrentInHistory: Boolean? = null,
        finalDrawCompleted: Boolean = false,
        finalDrawCompletedAtMs: Long? = null,
        remoteOverlayState: JsonObject? = null
    ) {
        val part = BingoPrng.partitionLibraryIntoColumns(library.items)
        val byKey = library.items.associateBy { BingoPrng.getItemKey(it) }
        val currentItem = drawnKeys.lastOrNull()?.let { byKey[it] }
        val shortCodes = BingoPrng.resolveColumnShortCodes(library.columns.labels)
        val fullNames = BingoPrng.resolveColumnFullNames(library.columns.fullNames)
        val colors = BingoPrng.resolveColumnColors(library.columns.colors)
        val playBase = getPlayBaseUrl().trimEnd('/')
        val joinUrl = gameCode?.let { "$playBase/play/?code=${android.net.Uri.encode(it)}" }
        val joinUrlShort = playBase.removePrefix("https://").removePrefix("http://") + "/play"

        val payload = buildJsonObject {
            put("libraryName", library.name)
            put("hasFreeSpace", hasFreeSpace)
            put("columnLabels", buildJsonArray { shortCodes.forEach { add(JsonPrimitive(it)) } })
            put("columnFullNames", buildJsonArray { fullNames.forEach { add(JsonPrimitive(it)) } })
            put("columnColors", buildJsonArray { colors.forEach { add(JsonPrimitive(it)) } })
            put("items", buildJsonArray {
                part.sorted.forEach { item ->
                    val k = BingoPrng.getItemKey(item)
                    add(buildJsonObject {
                        put("key", k)
                        put("number", item.number)
                        put("label", item.label)
                        put("column", part.columnByKey[k] ?: 1)
                    })
                }
            })
            put("drawnKeys", buildJsonArray { drawnKeys.forEach { add(JsonPrimitive(it)) } })
            put("currentImageUrl", currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty())
            if (gameCode != null) {
                put("gameCode", gameCode)
                put("joinUrl", joinUrl ?: "")
                put("joinUrlShort", joinUrlShort)
            }
            put("showQrLobby", showQrLobby)
            put("showColumn", showColumn)
            put("waitToShowColumn", waitToShowColumn)
            put("showLabel", showLabel)
            put("waitToShowLabel", waitToShowLabel)
            val effectiveShowNumber = showNumber ?: displaySettings.showNumberOnOverlay
            val effectiveIncludeInHistory = includeCurrentInHistory ?: displaySettings.includeCurrentInHistory
            put("showNumber", effectiveShowNumber)
            put("includeCurrentInHistory", effectiveIncludeInHistory)
            put("finalDrawCompleted", finalDrawCompleted)
            if (finalDrawCompletedAtMs != null) {
                put("finalDrawCompletedAtMs", finalDrawCompletedAtMs)
            } else {
                put("finalDrawCompletedAtMs", kotlinx.serialization.json.JsonNull)
            }
            put("players", buildPlayersJson(players))
            if (roundSummary != null) {
                put("roundSummary", buildRoundSummaryJson(roundSummary.roundNumber, roundSummary.winners))
            } else {
                put("roundSummary", kotlinx.serialization.json.JsonNull)
            }
            put(
                "displaySettings",
                buildDisplaySettingsJson(
                    displaySettings,
                    showColumn,
                    waitToShowColumn,
                    showLabel,
                    waitToShowLabel,
                    showNumber,
                    includeCurrentInHistory
                )
            )
            if (overlay != null) {
                val overlayLinesText = if (overlay.winningLines.size > 1) "Multiple" else overlay.winningLines.firstOrNull()?.name.orEmpty()
                put("overlayState", buildJsonObject {
                    put("status", if (overlay.hasBingo) "bingo" else "no-bingo")
                    put("seed", overlay.seed)
                    put("linesText", overlayLinesText)
                    put(
                        "detailText",
                        if (!overlay.isRegistered) "Card #${overlay.seed} is not registered"
                        else if (overlay.hasBingo) "Card #${overlay.seed} · $overlayLinesText"
                        else "Card #${overlay.seed}"
                    )
                })
            } else if (remoteOverlayState != null) {
                put("overlayState", remoteOverlayState)
            }
            if (autoDrawTimer != null) {
                put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
            }
            if (pauseState != null) {
                put("pauseState", buildJsonObject {
                    put("paused", pauseState.paused)
                    put("showOverlay", pauseState.showOverlay)
                })
            }
        }
        sendEnvelope("STATE_SYNC", payload)
        sendPreloadImagesIfNeeded(library, resolveAssetUrl)
    }

    fun sendDrawUpdate(
        library: BingoLibrary,
        drawnKeys: List<String>,
        gameCode: String?,
        showQrLobby: Boolean? = null,
        players: List<LobbyPlayer>? = null,
        autoDrawTimer: AutoDrawTimerPayload? = null,
        showColumn: Boolean? = null,
        waitToShowColumn: Boolean? = null,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null,
        showNumber: Boolean? = null,
        includeCurrentInHistory: Boolean? = null
    ) {
        val byKey = library.items.associateBy { BingoPrng.getItemKey(it) }
        val currentKey = drawnKeys.lastOrNull()
        val currentItem = currentKey?.let { byKey[it] }
        val playBase = getPlayBaseUrl().trimEnd('/')
        val payload = buildJsonObject {
            put("drawnKeys", buildJsonArray { drawnKeys.forEach { add(JsonPrimitive(it)) } })
            if (currentKey != null) put("currentKey", currentKey)
            put("currentImageUrl", currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty())
            if (gameCode != null) {
                put("gameCode", gameCode)
                put("joinUrl", "$playBase/play/?code=${android.net.Uri.encode(gameCode)}")
                put("joinUrlShort", playBase.removePrefix("https://").removePrefix("http://") + "/play")
            }
            if (showQrLobby != null) put("showQrLobby", showQrLobby)
            if (showColumn != null) put("showColumn", showColumn)
            if (waitToShowColumn != null) put("waitToShowColumn", waitToShowColumn)
            if (showLabel != null) put("showLabel", showLabel)
            if (waitToShowLabel != null) put("waitToShowLabel", waitToShowLabel)
            if (showNumber != null) put("showNumber", showNumber)
            if (includeCurrentInHistory != null) put("includeCurrentInHistory", includeCurrentInHistory)
            if (players != null) put("players", buildPlayersJson(players))
            if (autoDrawTimer != null) put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
            put("clearOverlay", true)
        }
        sendEnvelope("DRAW_UPDATE", payload)
    }

    fun sendAutoDrawTimer(active: Boolean, paused: Boolean, durationSec: Int, remainingSec: Int) {
        sendEnvelope(
            "AUTO_DRAW_TIMER",
            buildAutoDrawTimerJson(
                AutoDrawTimerPayload(
                    active = active,
                    paused = paused,
                    durationSec = durationSec,
                    remainingSec = remainingSec
                )
            )
        )
    }

    fun sendPauseState(paused: Boolean, showOverlay: Boolean, autoDrawTimer: AutoDrawTimerPayload? = null) {
        sendEnvelope(
            "PAUSE_STATE",
            buildJsonObject {
                put("paused", paused)
                put("showOverlay", showOverlay)
                if (autoDrawTimer != null) {
                    put("autoDrawTimer", buildAutoDrawTimerJson(autoDrawTimer))
                }
            }
        )
    }

    private fun buildAutoDrawTimerJson(t: AutoDrawTimerPayload): JsonObject = buildJsonObject {
        put("active", t.active)
        put("paused", t.paused)
        put("durationSec", t.durationSec)
        put("remainingSec", t.remainingSec)
    }

    fun sendClaimVerifying(claimId: Long, playerName: String, durationMs: Long = 3000L) {
        val payload = buildJsonObject {
            put("claimId", claimId)
            put("playerName", playerName)
            put("durationMs", durationMs)
        }
        sendEnvelope("CLAIM_VERIFYING", payload)
    }

    fun sendClaimFalseX(claimId: Long, playerName: String, xFlashMs: Long = 700L, noBingoMs: Long = 2000L) {
        val payload = buildJsonObject {
            put("claimId", claimId)
            put("playerName", playerName)
            put("xFlashMs", xFlashMs)
            put("noBingoMs", noBingoMs)
        }
        sendEnvelope("CLAIM_FALSE_X", payload)
    }

    fun sendVerifyOverlay(
        result: VerificationResult?,
        playerName: String? = null,
        winningCards: List<WinningCardPayload> = emptyList()
    ) {
        val payload = if (result == null) {
            buildJsonObject { put("status", "clear") }
        } else {
            buildJsonObject {
                put("status", if (result.hasBingo) "bingo" else "no-bingo")
                if (!playerName.isNullOrBlank()) put("playerName", playerName)
                put("seed", result.seed)
                val joinedLines = if (result.winningLines.size > 1) "Multiple" else result.winningLines.firstOrNull()?.name.orEmpty()
                put("linesText", joinedLines)
                if (winningCards.isNotEmpty()) {
                    put("winningCards", buildJsonArray {
                        winningCards.forEach { wc ->
                            add(buildJsonObject {
                                put("seed", wc.seed)
                                put("linesText", wc.linesText)
                                put("cardNumber", wc.cardNumber)
                            })
                        }
                    })
                }
                put(
                    "detailText",
                    when {
                        winningCards.size > 1 -> winningCards.joinToString(" · ") { wc ->
                            if (wc.linesText.isNotBlank()) "Card ${wc.cardNumber}: ${wc.linesText}" else "Card ${wc.cardNumber}"
                        }
                        !result.isRegistered -> "Card #${result.seed} is not registered"
                        result.hasBingo -> "Card #${result.seed} · $joinedLines"
                        else -> "Card #${result.seed}"
                    }
                )
            }
        }
        sendEnvelope("VERIFY_OVERLAY", payload)
    }

    fun sendRemoteVerifyOverlay(overlay: JsonObject) {
        sendEnvelope("VERIFY_OVERLAY", overlay)
    }

    fun sendRoundSummary(roundNumber: Int, winners: List<RoundWinner>, sessionEnded: Boolean = false) {
        sendEnvelope("ROUND_SUMMARY", buildRoundSummaryJson(roundNumber, winners, sessionEnded))
    }

    private fun buildPlayersJson(players: List<LobbyPlayer>) = buildJsonArray {
        players.forEach { pl ->
            add(buildJsonObject {
                put("id", pl.id)
                put("displayName", pl.displayName)
                put("isHost", pl.isHost)
                put("cardCount", pl.cardCount)
            })
        }
    }

    private fun buildRoundSummaryJson(roundNumber: Int, winners: List<RoundWinner>, sessionEnded: Boolean = false) = buildJsonObject {
        put("roundNumber", roundNumber)
        if (sessionEnded) put("sessionEnded", true)
        put("winners", buildJsonArray {
            winners.forEach { w ->
                add(buildJsonObject {
                    put("playerName", w.displayName)
                    put("displayName", w.displayName)
                    if (w.winningSeed != null) put("winningSeed", w.winningSeed)
                    if (w.linesText.isNotBlank()) put("linesText", w.linesText)
                })
            }
        })
    }

    fun sendDisplaySettings(
        settings: DisplaySettings,
        showColumn: Boolean? = null,
        waitToShowColumn: Boolean? = null,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null,
        showNumber: Boolean? = null,
        includeCurrentInHistory: Boolean? = null
    ) {
        sendEnvelope(
            "DISPLAY_SETTINGS",
            buildDisplaySettingsJson(
                settings,
                showColumn,
                waitToShowColumn,
                showLabel,
                waitToShowLabel,
                showNumber,
                includeCurrentInHistory
            )
        )
    }

    fun sendStandby() {
        sendEnvelope("STANDBY", buildJsonObject {
            put("title", "Spotlight Bingo")
            put("subtitle", "Connected to TV · Waiting for the caller to select a game…")
            put("pill", "Ready for Next Game")
        })
    }

    private fun buildDisplaySettingsJson(
        s: DisplaySettings,
        showColumn: Boolean? = null,
        waitToShowColumn: Boolean? = null,
        showLabel: Boolean? = null,
        waitToShowLabel: Boolean? = null,
        showNumber: Boolean? = null,
        includeCurrentInHistory: Boolean? = null
    ): JsonObject = buildJsonObject {
        put("theme", s.theme)
        put("imageFit", s.imageFit)
        put("boardFontScale", s.boardFontScale)
        val effectiveShowNumber = showNumber ?: s.showNumberOnOverlay
        val effectiveIncludeInHistory = includeCurrentInHistory ?: s.includeCurrentInHistory
        put("showNumberOnOverlay", effectiveShowNumber)
        val effectiveShowCol = showColumn ?: s.showCallColumn
        val effectiveWaitCol = waitToShowColumn ?: s.waitToShowCallColumn
        val effectiveShow = showLabel ?: s.showCallLabel
        val effectiveWait = waitToShowLabel ?: s.waitToShowCallLabel
        put("includeCurrentInHistory", effectiveIncludeInHistory)
        put("enableBingoFlash", s.enableBingoFlash)
        put("showVerifiedCardOnDisplay", s.showVerifiedCardOnDisplay)
        put("disqualifyOnFalseBingo", s.disqualifyOnFalseBingo)
        put("bingoMessage", s.bingoMessage)
        put("bingoColor", s.bingoColor)
        put("bingoFlashSpeed", s.bingoFlashSpeed)
        put("noBingoMessage", s.noBingoMessage)
        put("noBingoColor", s.noBingoColor)
        put("showColumn", effectiveShowCol)
        put("waitToShowColumn", effectiveWaitCol)
        put("showLabel", effectiveShow)
        put("waitToShowLabel", effectiveWait)
        put("showNumber", effectiveShowNumber)
    }

    fun disconnect() {
        sendEnvelope("EXIT", buildJsonObject {})
        runCatching {
            castContext?.sessionManager?.endCurrentSession(true)
        }
        detachSession()
    }

    fun destroy() {
        pingJob?.cancel()
        runCatching {
            castContext?.sessionManager?.removeSessionManagerListener(sessionListener, CastSession::class.java)
        }
    }
}
