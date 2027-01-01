package party.ultimatebingo.caller.cast

import android.content.Context
import com.google.android.gms.cast.Cast
import com.google.android.gms.cast.CastDevice
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManager
import com.google.android.gms.cast.framework.SessionManagerListener
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.slot
import io.mockk.unmockkStatic
import io.mockk.verify
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import party.ultimatebingo.caller.BuildConfig
import party.ultimatebingo.caller.core.BingoItem
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.CardCell
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GeneratedCard
import party.ultimatebingo.caller.core.LibraryColumns
import party.ultimatebingo.caller.core.LobbyPlayer
import party.ultimatebingo.caller.core.PauseStatePayload
import party.ultimatebingo.caller.core.RoundSummaryState
import party.ultimatebingo.caller.core.RoundWinner
import party.ultimatebingo.caller.core.VerificationResult
import party.ultimatebingo.caller.core.WinningCardPayload
import party.ultimatebingo.caller.core.WinningLine

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BingoCastManagerTest {

    private lateinit var context: Context
    private lateinit var castContext: CastContext
    private lateinit var sessionManager: SessionManager
    private lateinit var castSession: CastSession
    private lateinit var castDevice: CastDevice
    private val listenerSlot = slot<SessionManagerListener<CastSession>>()
    private val callbackSlot = slot<Cast.MessageReceivedCallback>()
    private val sentMessages = mutableListOf<String>()
    private val mirroredEnvelopes = mutableListOf<Pair<String, JsonObject>>()
    private var fullSyncRequests = 0
    private val json = Json { ignoreUnknownKeys = true }

    private lateinit var manager: BingoCastManager

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        castContext = mockk(relaxed = true)
        sessionManager = mockk(relaxed = true)
        castSession = mockk(relaxed = true)
        castDevice = mockk(relaxed = true)

        sentMessages.clear()
        mirroredEnvelopes.clear()
        fullSyncRequests = 0

        every { castDevice.friendlyName } returns "Living Room TV"
        every { castSession.castDevice } returns castDevice
        every { castSession.isConnected } returns true
        every { castSession.setMessageReceivedCallbacks(BuildConfig.CAST_NAMESPACE, capture(callbackSlot)) } returns Unit
        every { castSession.sendMessage(BuildConfig.CAST_NAMESPACE, any()) } answers {
            sentMessages.add(secondArg())
            mockk(relaxed = true)
        }
        every { sessionManager.addSessionManagerListener(capture(listenerSlot), CastSession::class.java) } returns Unit
        every { sessionManager.currentCastSession } returns null
        every { castContext.sessionManager } returns sessionManager

        mockkStatic(CastContext::class)
        every { CastContext.getSharedInstance(any()) } returns castContext

        manager = BingoCastManager(
            context = context,
            resolveAssetUrl = { ref -> if (ref.startsWith("http")) ref else "https://stage.ultimatebingo.party/$ref" },
            onRequestFullSync = { fullSyncRequests++ },
            getPlayBaseUrl = { "https://stage.ultimatebingo.party" }
        )
        manager.onDisplayEnvelope = { type, payload -> mirroredEnvelopes.add(type to payload) }
    }

    @After
    fun tearDown() {
        manager.destroy()
        unmockkStatic(CastContext::class)
    }

    private fun parseLastEnvelope(): Pair<String, JsonObject> {
        assertTrue("Expected at least one mirrored envelope", mirroredEnvelopes.isNotEmpty())
        return mirroredEnvelopes.last()
    }

    private fun sampleLibrary(itemCount: Int = 5, imageRefs: (Int) -> String = { "img/$it.png" }): BingoLibrary =
        BingoLibrary(
            id = 10,
            name = "Lakes Pack",
            hasFreeSpace = true,
            columns = LibraryColumns(
                labels = listOf("L", "R", "B", "I", "F"),
                fullNames = listOf("Lakes", "Rivers", "Bridges", "Islands", "Falls"),
                colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
            ),
            items = (1..itemCount).map { i ->
                BingoItem(number = i, label = "Item $i", column = ((i - 1) % 5) + 1, imageRef = imageRefs(i))
            }
        )

    private fun sampleVerification(
        seed: Long = 123456L,
        hasBingo: Boolean = true,
        isRegistered: Boolean = true,
        lines: List<WinningLine> = listOf(WinningLine("Row 1", "row", listOf(0, 1, 2, 3, 4)))
    ): VerificationResult = VerificationResult(
        seed = seed,
        card = GeneratedCard(seed = seed, freeSpace = true, cells = emptyList<CardCell>(), signature = "sig"),
        hasBingo = hasBingo,
        winningLines = lines,
        totalMatched = if (hasBingo) 5 else 2,
        isRegistered = isRegistered,
        sourceLabel = if (isRegistered) "Mobile" else null
    )

    // ---- Session lifecycle & RECEIVER_READY ----

    @Test
    fun sessionLifecycle_transitionsStateAndHandlesReceiverReady() {
        assertFalse(manager.state.value.connected)

        listenerSlot.captured.onSessionStarting(castSession)
        assertTrue(manager.state.value.connecting)
        assertEquals("Living Room TV", manager.state.value.deviceName)

        listenerSlot.captured.onSessionStarted(castSession, "sess-1")
        assertTrue(manager.state.value.connected)
        assertFalse(manager.state.value.connecting)
        assertEquals("Living Room TV", manager.state.value.deviceName)
        assertEquals(1, fullSyncRequests)

        // RECEIVER_READY triggers another full sync
        callbackSlot.captured.onMessageReceived(castDevice, BuildConfig.CAST_NAMESPACE, """{"type":"RECEIVER_READY"}""")
        assertEquals(2, fullSyncRequests)

        // Unknown / malformed message ignored
        callbackSlot.captured.onMessageReceived(castDevice, BuildConfig.CAST_NAMESPACE, """{"type":"PING"}""")
        callbackSlot.captured.onMessageReceived(castDevice, BuildConfig.CAST_NAMESPACE, "{bad-json")
        assertEquals(2, fullSyncRequests)

        listenerSlot.captured.onSessionEnded(castSession, 0)
        assertFalse(manager.state.value.connected)
        assertEquals("", manager.state.value.deviceName)

        listenerSlot.captured.onSessionResuming(castSession, "sess-2")
        assertTrue(manager.state.value.connecting)
        listenerSlot.captured.onSessionResumed(castSession, true)
        assertTrue(manager.state.value.connected)
        listenerSlot.captured.onSessionStartFailed(castSession, 1)
        assertFalse(manager.state.value.connected)
        listenerSlot.captured.onSessionResumed(castSession, false)
        listenerSlot.captured.onSessionResumeFailed(castSession, 2)
        assertFalse(manager.state.value.connected)
    }

    @Test
    fun sendStateSync_serializesColumnsItemsDisplaySettingsAndOverlays() {
        listenerSlot.captured.onSessionStarted(castSession, "sess-1")
        val lib = sampleLibrary(itemCount = 5)
        val ds = DisplaySettings(
            theme = "light",
            imageFit = "cover",
            boardFontScale = 1.2,
            showNumberOnOverlay = true,
            includeCurrentInHistory = false,
            enableBingoFlash = true,
            showVerifiedCardOnDisplay = true,
            disqualifyOnFalseBingo = true,
            bingoMessage = "BINGO!",
            bingoColor = "#00ff00",
            noBingoMessage = "Nope",
            noBingoColor = "#ff0000"
        )
        manager.sendStateSync(
            library = lib,
            drawnKeys = listOf("1|Item 1"),
            gameCode = "ABCD",
            displaySettings = ds,
            overlay = sampleVerification(seed = 555L, hasBingo = true),
            players = listOf(LobbyPlayer(id = 1, displayName = "Alice", isHost = true, cardCount = 2)),
            showQrLobby = true,
            roundSummary = RoundSummaryState(roundNumber = 2, winners = listOf(RoundWinner(claimId = 9L, displayName = "Alice", winningSeed = 555L))),
            autoDrawTimer = AutoDrawTimerPayload(active = true, paused = false, durationSec = 15, remainingSec = 9),
            pauseState = PauseStatePayload(paused = false, showOverlay = false),
            hasFreeSpace = true,
            showColumn = true,
            waitToShowColumn = true,
            showLabel = false,
            waitToShowLabel = true,
            showNumber = true,
            includeCurrentInHistory = false,
            finalDrawCompleted = true,
            finalDrawCompletedAtMs = 999999L
        )

        val stateSync = mirroredEnvelopes.first { it.first == "STATE_SYNC" }.second
        assertEquals("Lakes Pack", stateSync["libraryName"]?.jsonPrimitive?.content)
        assertEquals("ABCD", stateSync["gameCode"]?.jsonPrimitive?.content)
        assertEquals(listOf("L", "R", "B", "I", "F"), stateSync["columnLabels"]?.jsonArray?.map { it.jsonPrimitive.content })
        assertEquals(listOf("Lakes", "Rivers", "Bridges", "Islands", "Falls"), stateSync["columnFullNames"]?.jsonArray?.map { it.jsonPrimitive.content })
        assertEquals(listOf("#111111", "#222222", "#333333", "#444444", "#555555"), stateSync["columnColors"]?.jsonArray?.map { it.jsonPrimitive.content })
        assertEquals(5, stateSync["items"]?.jsonArray?.size)
        assertEquals(true, stateSync["finalDrawCompleted"]?.jsonPrimitive?.boolean)
        assertEquals(999999L, stateSync["finalDrawCompletedAtMs"]?.jsonPrimitive?.long)
        assertEquals(1, stateSync["players"]?.jsonArray?.size)

        val dsJson = stateSync["displaySettings"]?.jsonObject
        assertNotNull(dsJson)
        assertEquals(true, dsJson?.get("showVerifiedCardOnDisplay")?.jsonPrimitive?.boolean)
        assertEquals(true, dsJson?.get("disqualifyOnFalseBingo")?.jsonPrimitive?.boolean)
        assertEquals("light", dsJson?.get("theme")?.jsonPrimitive?.content)

        val ovJson = stateSync["overlayState"]?.jsonObject
        assertEquals("bingo", ovJson?.get("status")?.jsonPrimitive?.content)
        assertEquals(555L, ovJson?.get("seed")?.jsonPrimitive?.long)
        assertEquals("Row 1", ovJson?.get("linesText")?.jsonPrimitive?.content)

        // Verify actual Cast SDK sendMessage received valid JSON envelope
        assertTrue(sentMessages.any { it.contains("\"type\":\"STATE_SYNC\"") })
    }

    @Test
    fun preloadImages_chunksAt40DedupesAndSkipsDuplicateLibKey() {
        // 90 items where every 2nd item shares an image URL -> 45 distinct URLs -> 2 chunks (40 + 5)
        val lib = sampleLibrary(itemCount = 90) { i ->
            val group = (i + 1) / 2
            "img/$group.png"
        }
        val ds = DisplaySettings()

        manager.sendStateSync(lib, emptyList(), "ROOM", ds, null)
        val preloadChunks = mirroredEnvelopes.filter { it.first == "PRELOAD_IMAGES" }
        assertEquals(2, preloadChunks.size)
        assertEquals(40, preloadChunks[0].second["urls"]?.jsonArray?.size)
        assertEquals(5, preloadChunks[1].second["urls"]?.jsonArray?.size)

        // Calling again with same library id:itemCount does not re-send PRELOAD_IMAGES
        mirroredEnvelopes.clear()
        manager.sendStateSync(lib, emptyList(), "ROOM", ds, null)
        assertEquals(0, mirroredEnvelopes.count { it.first == "PRELOAD_IMAGES" })
    }

    @Test
    fun sendDrawUpdate_includesCurrentKeyAndClearOverlay() {
        val lib = sampleLibrary(itemCount = 5)
        manager.sendDrawUpdate(
            library = lib,
            drawnKeys = listOf("1|item 1", "2|item 2"),
            gameCode = "PLAY",
            showQrLobby = false,
            players = listOf(LobbyPlayer(id = 1, displayName = "Sam")),
            autoDrawTimer = AutoDrawTimerPayload(active = true, paused = false, durationSec = 10, remainingSec = 10),
            showColumn = true,
            waitToShowColumn = false,
            showLabel = true,
            waitToShowLabel = false,
            showNumber = false,
            includeCurrentInHistory = true
        )
        val (type, payload) = parseLastEnvelope()
        assertEquals("DRAW_UPDATE", type)
        assertEquals("2|item 2", payload["currentKey"]?.jsonPrimitive?.content)
        assertEquals("https://stage.ultimatebingo.party/img/2.png", payload["currentImageUrl"]?.jsonPrimitive?.content)
        assertEquals(true, payload["clearOverlay"]?.jsonPrimitive?.boolean)
        assertEquals("PLAY", payload["gameCode"]?.jsonPrimitive?.content)
    }

    @Test
    fun sendVerifyOverlay_supportsClearSingleMultipleNoBingoAndUnregistered() {
        manager.sendVerifyOverlay(null)
        assertEquals("VERIFY_OVERLAY", parseLastEnvelope().first)
        assertEquals("clear", parseLastEnvelope().second["status"]?.jsonPrimitive?.content)

        val multi = sampleVerification(
            seed = 777L,
            hasBingo = true,
            lines = listOf(
                WinningLine("Row 1", "row", listOf(0, 1, 2, 3, 4)),
                WinningLine("Col 1", "col", listOf(0, 5, 10, 15, 20))
            )
        )
        manager.sendVerifyOverlay(
            result = multi,
            playerName = "Taylor",
            winningCards = listOf(
                WinningCardPayload(seed = 777L, linesText = "Multiple", cardNumber = 1),
                WinningCardPayload(seed = 888L, linesText = "Row 2", cardNumber = 2)
            )
        )
        val p = parseLastEnvelope().second
        assertEquals("bingo", p["status"]?.jsonPrimitive?.content)
        assertEquals("Taylor", p["playerName"]?.jsonPrimitive?.content)
        assertEquals(777L, p["seed"]?.jsonPrimitive?.long)
        assertEquals("Multiple", p["linesText"]?.jsonPrimitive?.content)
        assertEquals(2, p["winningCards"]?.jsonArray?.size)
        assertTrue(p["detailText"]?.jsonPrimitive?.content.orEmpty().contains("Card 1: Multiple"))

        manager.sendVerifyOverlay(sampleVerification(seed = 111L, hasBingo = false, isRegistered = false))
        val unreg = parseLastEnvelope().second
        assertEquals("no-bingo", unreg["status"]?.jsonPrimitive?.content)
        assertEquals("Card #111 is not registered", unreg["detailText"]?.jsonPrimitive?.content)
    }

    @Test
    fun sendClaimVerifyingFalseXPauseRoundSummaryTimerDisplayAndStandby() {
        manager.sendClaimVerifying(claimId = 12L, playerName = "Alex", durationMs = 2500L)
        assertEquals("CLAIM_VERIFYING", parseLastEnvelope().first)
        assertEquals(12L, parseLastEnvelope().second["claimId"]?.jsonPrimitive?.long)
        assertEquals("Alex", parseLastEnvelope().second["playerName"]?.jsonPrimitive?.content)
        assertEquals(2500L, parseLastEnvelope().second["durationMs"]?.jsonPrimitive?.long)

        manager.sendClaimFalseX(claimId = 13L, playerName = "Jordan", xFlashMs = 600L, noBingoMs = 1500L)
        assertEquals("CLAIM_FALSE_X", parseLastEnvelope().first)
        assertEquals(13L, parseLastEnvelope().second["claimId"]?.jsonPrimitive?.long)
        assertEquals(600L, parseLastEnvelope().second["xFlashMs"]?.jsonPrimitive?.long)
        assertEquals(1500L, parseLastEnvelope().second["noBingoMs"]?.jsonPrimitive?.long)

        manager.sendPauseState(
            paused = true,
            showOverlay = true,
            autoDrawTimer = AutoDrawTimerPayload(active = true, paused = true, durationSec = 15, remainingSec = 7)
        )
        assertEquals("PAUSE_STATE", parseLastEnvelope().first)
        assertEquals(true, parseLastEnvelope().second["paused"]?.jsonPrimitive?.boolean)
        assertEquals(7, parseLastEnvelope().second["autoDrawTimer"]?.jsonObject?.get("remainingSec")?.jsonPrimitive?.int)

        manager.sendAutoDrawTimer(active = true, paused = false, durationSec = 20, remainingSec = 14)
        assertEquals("AUTO_DRAW_TIMER", parseLastEnvelope().first)
        assertEquals(20, parseLastEnvelope().second["durationSec"]?.jsonPrimitive?.int)

        manager.sendRoundSummary(
            roundNumber = 3,
            winners = listOf(RoundWinner(claimId = 1L, displayName = "Pat", winningSeed = 999L)),
            sessionEnded = true
        )
        assertEquals("ROUND_SUMMARY", parseLastEnvelope().first)
        assertEquals(3, parseLastEnvelope().second["roundNumber"]?.jsonPrimitive?.int)
        assertEquals(true, parseLastEnvelope().second["sessionEnded"]?.jsonPrimitive?.boolean)

        manager.sendDisplaySettings(
            DisplaySettings(showVerifiedCardOnDisplay = true, disqualifyOnFalseBingo = true)
        )
        assertEquals("DISPLAY_SETTINGS", parseLastEnvelope().first)
        assertEquals(true, parseLastEnvelope().second["showVerifiedCardOnDisplay"]?.jsonPrimitive?.boolean)
        assertEquals(true, parseLastEnvelope().second["disqualifyOnFalseBingo"]?.jsonPrimitive?.boolean)

        manager.sendStandby()
        assertEquals("STANDBY", parseLastEnvelope().first)
        assertEquals("Ultimate Bingo Party", parseLastEnvelope().second["title"]?.jsonPrimitive?.content)
    }

    @Test
    fun disconnectAndDestroy_cleanlyDetachAndRemoveListener() {
        listenerSlot.captured.onSessionStarted(castSession, "sess-1")
        assertTrue(manager.state.value.connected)
        mirroredEnvelopes.clear()
        sentMessages.clear()
        manager.disconnect()
        assertFalse(manager.state.value.connected)
        assertTrue(
            "Expected EXIT message sent to Cast receiver",
            sentMessages.any { json.parseToJsonElement(it).jsonObject["type"]?.jsonPrimitive?.content == "EXIT" }
        )
        assertTrue("EXIT must not be mirrored to web audience displays", mirroredEnvelopes.isEmpty())
        verify { sessionManager.endCurrentSession(true) }

        manager.destroy()
        verify { sessionManager.removeSessionManagerListener(any(), CastSession::class.java) }
    }
}
