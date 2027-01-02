package com.spotlightbingo.caller.ui

import android.app.Application
import androidx.lifecycle.viewModelScope
import com.google.android.gms.cast.framework.CastContext
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import com.spotlightbingo.caller.core.AuthoritativeSessionStateDto
import com.spotlightbingo.caller.core.BingoItem
import com.spotlightbingo.caller.core.BingoLibrary
import com.spotlightbingo.caller.core.BingoPrng
import com.spotlightbingo.caller.core.CallerStateDto
import com.spotlightbingo.caller.core.CatalogPackSummary
import com.spotlightbingo.caller.core.DisplaySettings
import com.spotlightbingo.caller.core.GameSession
import com.spotlightbingo.caller.core.LibraryColumns
import com.spotlightbingo.caller.core.LobbyPlayer
import com.spotlightbingo.caller.core.PaperBundleSummary
import com.spotlightbingo.caller.core.PaperSeedMeta
import com.spotlightbingo.caller.core.PendingBingoClaim
import com.spotlightbingo.caller.core.RoundWinner
import com.spotlightbingo.caller.core.UserProfile
import com.spotlightbingo.caller.data.BingoApiClient
import com.spotlightbingo.caller.data.TokenStore

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallerViewModelTest {

    @get:Rule
    val globalTimeout: Timeout = Timeout.seconds(30)

    private lateinit var server: MockWebServer
    private lateinit var testDispatcher: TestDispatcher
    private lateinit var app: Application
    private lateinit var fakeTokenStore: TokenStore
    private lateinit var vm: CallerViewModel
    private val castEnvelopes = mutableListOf<Pair<String, JsonObject>>()
    private val recordedRequests = mutableListOf<RecordedRequest>()
    private val recordedBodies = mutableListOf<String>()
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private var routes: (RecordedRequest, String) -> MockResponse = { _, _ -> jsonResponse("""{"ok":true}""") }

    private fun jsonResponse(body: String, code: Int = 200): MockResponse =
        MockResponse()
            .setResponseCode(code)
            .addHeader("Content-Type", "application/json")
            .setBody(body)

    private fun sampleItems(count: Int = 25): List<BingoItem> =
        (1..count).map { i -> BingoItem(number = i, label = "Item $i", column = ((i - 1) % 5) + 1) }

    private fun sampleLibrary(
        id: Int = 1,
        name: String = "Classic",
        columns: LibraryColumns = LibraryColumns(
            labels = listOf("B", "I", "N", "G", "O"),
            fullNames = listOf("B", "I", "N", "G", "O"),
            colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
        ),
        paperSeeds: List<Long> = emptyList(),
        paperSeedMeta: Map<String, PaperSeedMeta> = emptyMap(),
        paperBundles: List<PaperBundleSummary> = emptyList()
    ): BingoLibrary = BingoLibrary(
        id = id,
        name = name,
        hasFreeSpace = true,
        columns = columns,
        items = sampleItems(25),
        paperSeeds = paperSeeds,
        paperSeedMeta = paperSeedMeta,
        paperBundles = paperBundles
    )

    private fun sampleSession(
        code: String = "ROOM",
        libraryId: Int = 1,
        drawnKeys: List<String> = emptyList(),
        roundNumber: Int = 1,
        stateVersion: Int = 1
    ): GameSession = GameSession(
        id = 10,
        code = code,
        libraryId = libraryId,
        libraryName = "Classic",
        hasFreeSpace = true,
        started = drawnKeys.isNotEmpty(),
        roundNumber = roundNumber,
        stateVersion = stateVersion,
        drawnKeys = drawnKeys,
        drawnCount = drawnKeys.size
    )

    private fun authStateJson(
        code: String = "ROOM",
        libraryId: Int = 1,
        version: Int = 2,
        drawnKeys: List<String> = emptyList(),
        callerState: CallerStateDto = CallerStateDto()
    ): String = json.encodeToString(
        AuthoritativeSessionStateDto(
            serverNowMs = 1_000_000L,
            stateVersion = version,
            code = code,
            libraryId = libraryId,
            hasFreeSpace = true,
            drawnKeys = drawnKeys,
            drawnCount = drawnKeys.size,
            roundNumber = 1,
            started = drawnKeys.isNotEmpty(),
            callerState = callerState
        )
    )

    @Before
    fun setUp() {
        testDispatcher = StandardTestDispatcher()
        Dispatchers.setMain(testDispatcher)
        app = RuntimeEnvironment.getApplication()
        castEnvelopes.clear()
        recordedRequests.clear()
        recordedBodies.clear()

        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val body = request.body.readUtf8()
                synchronized(recordedRequests) {
                    recordedRequests.add(request)
                    recordedBodies.add(body)
                }
                return routes(request, body)
            }
        }
        server.start()

        val apiBase = server.url("/api/v1").toString().trimEnd('/')
        val playBase = server.url("/").toString().trimEnd('/')

        fakeTokenStore = mockk(relaxed = true)
        every { fakeTokenStore.getToken() } returns null
        every { fakeTokenStore.getHostPlayerName() } returns ""
        every { fakeTokenStore.getEffectiveApiBaseUrl() } returns apiBase
        every { fakeTokenStore.getEffectivePlayBaseUrl() } returns playBase

        val fakeSessionManager = mockk<com.google.android.gms.cast.framework.SessionManager>(relaxed = true)
        every { fakeSessionManager.currentCastSession } returns null
        val fakeCastContext = mockk<CastContext>(relaxed = true)
        every { fakeCastContext.sessionManager } returns fakeSessionManager
        mockkStatic(CastContext::class)
        every { CastContext.getSharedInstance(any()) } returns fakeCastContext

        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":false}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/ledger") == true -> jsonResponse("""{"code":"ROOM","started":false,"drawnCount":0}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
    }

    @After
    fun tearDown() {
        if (::vm.isInitialized) {
            vm.castManager.destroy()
            vm.viewModelScope.cancel()
        }
        unmockkStatic(CastContext::class)
        if (::server.isInitialized) {
            server.shutdown()
        }
        Dispatchers.resetMain()
    }

    private fun createVm(): CallerViewModel {
        vm = CallerViewModel(app)
        // Swap tokenStore inside CallerViewModel and its BingoApiClient to point at MockWebServer
        val vmTokenField = CallerViewModel::class.java.getDeclaredField("tokenStore").apply { isAccessible = true }
        vmTokenField.set(vm, fakeTokenStore)
        val apiTokenField = BingoApiClient::class.java.getDeclaredField("tokenStore").apply { isAccessible = true }
        apiTokenField.set(vm.api, fakeTokenStore)
        vm.castManager.onDisplayEnvelope = { type, payload -> castEnvelopes.add(type to payload) }
        return vm
    }

    private fun waitFor(timeoutMs: Long = 3000L, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (!predicate() && System.currentTimeMillis() < deadline) {
            testDispatcher.scheduler.runCurrent()
            Thread.sleep(15)
        }
        testDispatcher.scheduler.runCurrent()
    }

    private fun findRequestBody(pathSuffix: String): JsonObject? {
        synchronized(recordedRequests) {
            val idx = recordedRequests.indexOfLast { it.path?.endsWith(pathSuffix) == true }
            if (idx < 0) return null
            val raw = recordedBodies[idx]
            return if (raw.isBlank()) null else json.parseToJsonElement(raw).jsonObject
        }
    }

    // ---- Auth & Guest Login ----

    @Test
    fun bootstrap_noTokenMovesToAuth() = runTest(testDispatcher) {
        createVm()
        runCurrent()
        assertEquals(AppScreen.AUTH, vm.ui.value.screen)
    }

    @Test
    fun signIn_authenticatesAndLoadsLibraries() = runTest(testDispatcher) {
        val lib = sampleLibrary()
        val sess = sampleSession()
        val user = UserProfile(id = 1, username = "caller", email = "c@test.com")
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/auth/token-login" -> jsonResponse("""{"ok":true,"token":"tok","user":${json.encodeToString(user)}}""")
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(lib)}]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[${json.encodeToString(sess)}]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.signIn("caller", "pw")
        waitFor { vm.ui.value.screen == AppScreen.LIBRARIES && !vm.ui.value.busy }

        assertEquals(AppScreen.LIBRARIES, vm.ui.value.screen)
        assertEquals("caller", vm.ui.value.user?.username)
        assertEquals(1, vm.ui.value.libraries.size)
        assertEquals(1, vm.ui.value.activeSessions.size)
    }

    @Test
    fun playAsGuest_blankNameShowsErrorAndValidNameLogsInAsGuest() = runTest(testDispatcher) {
        val guestUser = UserProfile(id = 99, username = "guest", isGuest = true)
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/auth/guest" -> jsonResponse("""{"ok":true,"token":"gtok","guestPlayerName":"Alex","user":${json.encodeToString(guestUser)}}""")
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.playAsGuest("   ")
        assertNotNull(vm.ui.value.errorMessage)

        vm.playAsGuest("Alex")
        waitFor { vm.ui.value.screen == AppScreen.LIBRARIES }
        assertEquals(true, vm.ui.value.user?.isGuest)
        assertEquals("Alex", vm.ui.value.hostPlayerName)
        verify { fakeTokenStore.saveHostPlayerName("Alex") }
    }

    @Test
    fun registerAndSignOut_updateScreenAndClearState() = runTest(testDispatcher) {
        val user = UserProfile(id = 2, username = "newbie", email = "n@test.com")
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/auth/register" -> jsonResponse("""{"ok":true,"token":"rtok","user":${json.encodeToString(user)}}""")
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                "/api/v1/auth/token-revoke" -> jsonResponse("""{"ok":true}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.register("n@test.com", "newbie", "pw")
        waitFor { vm.ui.value.screen == AppScreen.LIBRARIES }

        vm.signOut()
        waitFor { vm.ui.value.screen == AppScreen.AUTH }
        assertTrue(recordedRequests.any { it.path == "/api/v1/auth/token-revoke" })
    }

    // ---- Refresh libraries updates selectedLibrary & pushes full Cast sync ----

    @Test
    fun refreshLibrariesAndSessions_updatesSelectedLibraryAndPushesCastSyncWhenColumnsChange() = runTest(testDispatcher) {
        val libV1 = sampleLibrary(
            id = 1,
            columns = LibraryColumns(
                labels = listOf("B", "I", "N", "G", "O"),
                fullNames = listOf("B", "I", "N", "G", "O"),
                colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
            )
        )
        val libV2 = libV1.copy(
            columns = LibraryColumns(
                labels = listOf("L", "A", "K", "E", "S"),
                fullNames = listOf("Lakes", "A", "K", "E", "S"),
                colors = listOf("#aaaaaa", "#bbbbbb", "#cccccc", "#dddddd", "#eeeeee")
            )
        )
        val sess = sampleSession(code = "ROOM", libraryId = 1)
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(libV2)}]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[${json.encodeToString(sess)}]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(libV1, resumeSession = sess)
        runCurrent()
        castEnvelopes.clear()

        vm.refreshLibrariesAndSessions()
        waitFor { vm.ui.value.selectedLibrary?.columns?.labels == listOf("L", "A", "K", "E", "S") }

        assertTrue(
            castEnvelopes.any { (type, payload) ->
                type == "STATE_SYNC" &&
                    payload["columnLabels"]?.jsonArray?.map { it.jsonPrimitive.content } == listOf("L", "A", "K", "E", "S")
            }
        )
    }

    @Test
    fun refreshLibrariesAndSessions_401SendsNonGuestToAuth() = runTest(testDispatcher) {
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/libraries" -> jsonResponse("""{"ok":false,"error":"Expired"}""", code = 401)
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.refreshLibrariesAndSessions()
        waitFor { vm.ui.value.errorMessage == "Session expired. Please sign in again." }
        assertEquals(AppScreen.AUTH, vm.ui.value.screen)
        verify { fakeTokenStore.clearToken() }
    }

    // ---- Paper bundle selection ----

    @Test
    fun paperBundles_singleBundleAutoSelectsAndVerifies() = runTest(testDispatcher) {
        val lib = sampleLibrary(
            paperSeeds = listOf(1001L),
            paperSeedMeta = mapOf("1001" to PaperSeedMeta(hasFreeSpace = true, batchLabel = "Hall A")),
            paperBundles = listOf(PaperBundleSummary(batchLabel = "Hall A", displayLabel = "Hall A", seedCount = 1))
        )
        createVm()
        runCurrent()
        vm.openLibrary(lib, resumeSession = sampleSession())
        runCurrent()

        vm.verifyCard("1001")
        assertNotNull(vm.ui.value.verifyResult)
        assertEquals(1001L, vm.ui.value.verifyResult?.seed)
        assertTrue(vm.ui.value.verifyResult?.isRegistered == true)
    }

    @Test
    fun verifyCard_winningPaperSeedAddsToRoundWinnersWithoutDuplicate() = runTest(testDispatcher) {
        val lib = sampleLibrary(
            paperSeeds = listOf(1001L),
            paperSeedMeta = mapOf("1001" to PaperSeedMeta(hasFreeSpace = true, batchLabel = "Hall A")),
            paperBundles = listOf(PaperBundleSummary(batchLabel = "Hall A", displayLabel = "Hall A", seedCount = 1))
        )
        val card = BingoPrng.generateCardFromSeed(lib.items, 1001L, freeSpace = true)
        val row1Keys = (0 until 5).map { card.cells[it].key }
        createVm()
        runCurrent()
        vm.openLibrary(lib, resumeSession = sampleSession(drawnKeys = row1Keys))
        runCurrent()

        vm.verifyCard("1001")
        assertEquals(1, vm.ui.value.roundWinners.size)
        val winner = vm.ui.value.roundWinners.first()
        assertEquals(-1001L, winner.claimId)
        assertEquals("Card #1001", winner.displayName)
        assertEquals(1001L, winner.winningSeed)
        assertTrue(winner.linesText.isNotBlank())

        // Repeat verify should not duplicate the winner entry
        vm.verifyCard("1001")
        assertEquals(1, vm.ui.value.roundWinners.size)
    }

    @Test
    fun paperBundles_multiBundleRequiresSelectionAndToggleCallsApi() = runTest(testDispatcher) {
        val lib = sampleLibrary(
            paperSeeds = listOf(1001L, 2002L),
            paperSeedMeta = mapOf(
                "1001" to PaperSeedMeta(hasFreeSpace = true, batchLabel = "Batch A"),
                "2002" to PaperSeedMeta(hasFreeSpace = true, batchLabel = "Batch B")
            ),
            paperBundles = listOf(
                PaperBundleSummary(batchLabel = "Batch A", displayLabel = "Batch A", seedCount = 1),
                PaperBundleSummary(batchLabel = "Batch B", displayLabel = "Batch B", seedCount = 1)
            )
        )
        routes = { req, _ ->
            when {
                req.path?.endsWith("/caller-state") == true -> jsonResponse(
                    """{"ok":true,"sessionState":${authStateJson(callerState = CallerStateDto(activePaperBatches = listOf("Batch A")))}}"""
                )
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(lib, resumeSession = sampleSession())
        runCurrent()

        // No bundle selected -> rejects paper seed
        vm.verifyCard("1001")
        assertNull(vm.ui.value.verifyResult)
        assertTrue(vm.ui.value.statusToast.orEmpty().contains("Select which paper bundle"))

        // Toggle Batch A -> calls set_active_paper_batches
        vm.togglePaperBatch("Batch A")
        waitFor { findRequestBody("/caller-state") != null }
        val patch = findRequestBody("/caller-state")!!
        assertEquals("set_active_paper_batches", patch["action"]?.jsonPrimitive?.content)
        assertEquals(listOf("Batch A"), patch["batches"]?.jsonArray?.map { it.jsonPrimitive.content })

        // Card from unselected Batch B is rejected
        vm.verifyCard("2002")
        assertNull(vm.ui.value.verifyResult)
        assertTrue(vm.ui.value.statusToast.orEmpty().contains("Batch B"))

        // Card from selected Batch A is accepted
        vm.verifyCard("1001")
        assertNotNull(vm.ui.value.verifyResult)
        assertEquals(1001L, vm.ui.value.verifyResult?.seed)
    }

    // ---- Draw, Undo, Pause/Resume, End Round, New Round ----

    @Test
    fun drawNextAndUndo_updateDrawnKeysFromAuthoritativeState() = runTest(testDispatcher) {
        val lib = sampleLibrary()
        val key1 = BingoPrng.getItemKey(lib.items[0])
        routes = { req, _ ->
            when {
                req.path?.endsWith("/draw") == true -> jsonResponse(
                    """{"ok":true,"drawnKey":"$key1","sessionState":${authStateJson(version = 2, drawnKeys = listOf(key1))}}"""
                )
                req.path?.endsWith("/undo") == true -> jsonResponse(
                    """{"ok":true,"undoneKey":"$key1","sessionState":${authStateJson(version = 3, drawnKeys = emptyList())}}"""
                )
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(lib, resumeSession = sampleSession())
        runCurrent()

        assertTrue(vm.drawNext())
        waitFor { vm.ui.value.drawnKeys == listOf(key1) }
        assertEquals(2, vm.ui.value.stateVersion)

        vm.undoDraw()
        waitFor { vm.ui.value.drawnKeys.isEmpty() && vm.ui.value.stateVersion == 3 }
        assertEquals(3, vm.ui.value.stateVersion)
    }

    @Test
    fun pauseAndResume_toggleHostPauseCallsUpdateCallerState() = runTest(testDispatcher) {
        routes = { req, body ->
            when {
                req.path?.endsWith("/caller-state") == true -> {
                    val action = json.parseToJsonElement(body).jsonObject["action"]?.jsonPrimitive?.content
                    val paused = action == "pause"
                    jsonResponse(
                        """{"ok":true,"sessionState":${authStateJson(version = if (paused) 2 else 3, callerState = CallerStateDto(timerPaused = paused, pauseOverlayVisible = paused))}}"""
                    )
                }
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession())
        runCurrent()

        vm.toggleHostPause()
        waitFor { vm.ui.value.gamePaused }
        assertEquals("pause", findRequestBody("/caller-state")?.get("action")?.jsonPrimitive?.content)

        vm.toggleHostPause()
        waitFor { !vm.ui.value.gamePaused && vm.ui.value.stateVersion == 3 }
        assertEquals("resume", findRequestBody("/caller-state")?.get("action")?.jsonPrimitive?.content)
    }

    @Test
    fun endRoundWithTrophyAndStartNewRoundSameLibrary() = runTest(testDispatcher) {
        val nextSess = sampleSession(code = "ROOM", libraryId = 1, drawnKeys = emptyList(), roundNumber = 2, stateVersion = 6)
        routes = { req, _ ->
            when {
                req.path?.endsWith("/caller-state") == true -> jsonResponse(
                    """{"ok":true,"sessionState":${authStateJson(version = 5, callerState = CallerStateDto(roundSummary = buildJsonObject { put("roundNumber", 1) }))}}"""
                )
                req.path?.endsWith("/new-round") == true -> jsonResponse("""{"ok":true,"session":${json.encodeToString(nextSess)}}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession(drawnKeys = listOf("1|item 1")))
        waitFor { vm.ui.value.stateVersion == 1 }

        vm.endRoundWithTrophy()
        runCurrent()
        assertTrue(vm.ui.value.roundSummaryMode)
        waitFor { castEnvelopes.any { it.first == "ROUND_SUMMARY" } }

        vm.startNewRoundSameLibrary(forceSkipSummary = true)
        waitFor { vm.ui.value.roundNumber == 2 && !vm.ui.value.roundSummaryMode }
        assertEquals(emptyList<String>(), vm.ui.value.drawnKeys)
    }

    // ---- Claim polling & resolution ----

    @Test
    fun claimPolling_resolvesWinningBingoClaimAndSetsPostBingoWinner() = runTest(testDispatcher) {
        val lib = sampleLibrary()
        val allDrawnKeys = lib.items.map { BingoPrng.getItemKey(it) }
        val claim = PendingBingoClaim(
            id = 77L,
            playerId = 11,
            displayName = "Alice",
            status = "pending",
            drawnCountAtClaim = 25,
            seeds = listOf(12345L)
        )
        var firstPoll = true
        routes = { req, _ ->
            when {
                req.path?.endsWith("/poll") == true -> {
                    if (firstPoll) {
                        firstPoll = false
                        jsonResponse(
                            """{"ok":true,"stateVersion":2,"libraryId":1,"drawnKeys":${json.encodeToString(allDrawnKeys)},"players":[${json.encodeToString(LobbyPlayer(id = 11, displayName = "Alice"))}],"pendingClaims":[${json.encodeToString(claim)}]}"""
                        )
                    } else {
                        jsonResponse(
                            """{"ok":true,"stateVersion":3,"libraryId":1,"drawnKeys":${json.encodeToString(allDrawnKeys)},"players":[${json.encodeToString(LobbyPlayer(id = 11, displayName = "Alice"))}],"roundWinners":[${json.encodeToString(RoundWinner(claimId = 77L, playerId = 11, displayName = "Alice", winningSeed = 12345L))}]}"""
                        )
                    }
                }
                req.path?.endsWith("/claims/resolve") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 3, drawnKeys = allDrawnKeys)}}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openLibrary(lib, resumeSession = sampleSession())
        waitFor(timeoutMs = 2000L) { castEnvelopes.any { it.first == "CLAIM_VERIFYING" } }

        testDispatcher.scheduler.advanceTimeBy(3200)
        waitFor(timeoutMs = 2000L) { vm.ui.value.postBingoWinner != null }

        assertEquals("Alice", vm.ui.value.postBingoWinner?.playerName)
        assertEquals(12345L, vm.ui.value.postBingoWinner?.winningSeed)
        assertEquals("bingo", findRequestBody("/claims/resolve")?.get("result")?.jsonPrimitive?.content)
    }

    // ---- Display settings save & catalog import ----

    @Test
    fun updateDisplaySettings_savesVerifiedCardAndDisqualifyFlags() = runTest(testDispatcher) {
        routes = { req, body ->
            when (req.path) {
                "/api/v1/settings/display" -> jsonResponse("""{"ok":true,"displaySettings":$body}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.updateDisplaySettings {
            it.copy(showVerifiedCardOnDisplay = true, disqualifyOnFalseBingo = true, theme = "light")
        }
        runCurrent()
        assertTrue(vm.ui.value.displaySettings.showVerifiedCardOnDisplay)
        assertTrue(vm.ui.value.displaySettings.disqualifyOnFalseBingo)
        assertTrue(
            castEnvelopes.any { (type, p) ->
                type == "DISPLAY_SETTINGS" &&
                    p["showVerifiedCardOnDisplay"]?.jsonPrimitive?.content == "true" &&
                    p["disqualifyOnFalseBingo"]?.jsonPrimitive?.content == "true" &&
                    p["theme"]?.jsonPrimitive?.content == "light"
            }
        )

        testDispatcher.scheduler.advanceTimeBy(450)
        waitFor { findRequestBody("/settings/display") != null }
        val saved = findRequestBody("/settings/display")!!
        assertEquals("true", saved["showVerifiedCardOnDisplay"]?.jsonPrimitive?.content)
        assertEquals("true", saved["disqualifyOnFalseBingo"]?.jsonPrimitive?.content)
    }

    @Test
    fun importCatalogPack_addsLibraryAndClosesSheet() = runTest(testDispatcher) {
        val imported = sampleLibrary(id = 42, name = "New Pack")
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/catalog" -> jsonResponse("""{"ok":true,"packs":[${json.encodeToString(CatalogPackSummary(id = 9, name = "Pack"))}]}""")
                "/api/v1/catalog/import" -> jsonResponse("""{"ok":true,"library":${json.encodeToString(imported)}}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        runCurrent()
        vm.openCatalogSheet()
        waitFor { vm.ui.value.catalogPacks.isNotEmpty() }
        assertTrue(vm.ui.value.showCatalogSheet)

        vm.importCatalogPack(CatalogPackSummary(id = 9, name = "Pack"), "New Pack", true)
        waitFor { !vm.ui.value.showCatalogSheet }
        assertEquals(42, vm.ui.value.libraries.firstOrNull()?.id)
    }
}
