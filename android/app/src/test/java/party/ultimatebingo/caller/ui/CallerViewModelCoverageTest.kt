package party.ultimatebingo.caller.ui

import android.app.Application
import androidx.lifecycle.viewModelScope
import com.google.android.gms.cast.framework.CastContext
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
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
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.coroutines.flow.MutableStateFlow
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.PendingBingoClaim
import party.ultimatebingo.caller.core.PaperBundleSummary
import party.ultimatebingo.caller.core.PaperSeedMeta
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
import party.ultimatebingo.caller.core.AuthoritativeSessionStateDto
import party.ultimatebingo.caller.core.BingoItem
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.CallerStateDto
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.LibraryColumns
import party.ultimatebingo.caller.core.LobbyPlayer
import party.ultimatebingo.caller.core.RoundWinner
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.data.BingoApiClient
import party.ultimatebingo.caller.data.TokenStore

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CallerViewModelCoverageTest {

    @get:Rule
    val globalTimeout: Timeout = Timeout.seconds(30)

    private lateinit var server: MockWebServer
    private lateinit var testDispatcher: TestDispatcher
    private lateinit var app: Application
    private lateinit var fakeTokenStore: TokenStore
    private lateinit var vm: CallerViewModel
    private val castEnvelopes = mutableListOf<Pair<String, JsonObject>>()
    private val recordedPaths = mutableListOf<String>()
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

    private fun sampleLibrary(id: Int = 1, name: String = "Classic", itemCount: Int = 25): BingoLibrary =
        BingoLibrary(
            id = id,
            name = name,
            hasFreeSpace = true,
            columns = LibraryColumns(
                labels = listOf("B", "I", "N", "G", "O"),
                fullNames = listOf("B", "I", "N", "G", "O"),
                colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
            ),
            items = sampleItems(itemCount)
        )

    private fun sampleSession(
        code: String = "ROOM",
        libraryId: Int = 1,
        drawnKeys: List<String> = emptyList(),
        roundNumber: Int = 1,
        stateVersion: Int = 1,
        callerState: CallerStateDto? = null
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
        drawnCount = drawnKeys.size,
        callerState = callerState
    )

    private fun authStateJson(
        code: String = "ROOM",
        libraryId: Int = 1,
        version: Int = 2,
        drawnKeys: List<String> = emptyList(),
        hasFreeSpace: Boolean = true,
        callerState: CallerStateDto = CallerStateDto()
    ): String = json.encodeToString(
        AuthoritativeSessionStateDto(
            serverNowMs = 1_000_000L,
            stateVersion = version,
            code = code,
            libraryId = libraryId,
            hasFreeSpace = hasFreeSpace,
            drawnKeys = drawnKeys,
            drawnCount = drawnKeys.size,
            roundNumber = 1,
            started = drawnKeys.isNotEmpty(),
            callerState = callerState
        )
    )

    private fun sampleUser(id: Int = 7, plan: String = "pro", role: String = "user"): UserProfile =
        UserProfile(
            id = id,
            username = "host",
            email = "host@example.com",
            role = role,
            plan = plan,
            displaySettings = DisplaySettings()
        )

    @Before
    fun setUp() {
        testDispatcher = StandardTestDispatcher()
        Dispatchers.setMain(testDispatcher)
        app = RuntimeEnvironment.getApplication()
        castEnvelopes.clear()
        recordedPaths.clear()
        recordedBodies.clear()

        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val body = request.body.readUtf8()
                synchronized(recordedPaths) {
                    recordedPaths.add(request.path.orEmpty())
                    recordedBodies.add(body)
                }
                return routes(request, body)
            }
        }
        server.start()

        val baseApi = server.url("/api/v1").toString().trimEnd('/')
        val basePlay = server.url("").toString().trimEnd('/')
        fakeTokenStore = mockk(relaxed = true)
        every { fakeTokenStore.getEffectiveApiBaseUrl() } returns baseApi
        every { fakeTokenStore.getEffectivePlayBaseUrl() } returns basePlay
        every { fakeTokenStore.getToken() } returns "tok-123"
        every { fakeTokenStore.getHostPlayerName() } returns "Host"

        val fakeSessionManager = mockk<com.google.android.gms.cast.framework.SessionManager>(relaxed = true)
        every { fakeSessionManager.currentCastSession } returns null
        val fakeCastContext = mockk<CastContext>(relaxed = true)
        every { fakeCastContext.sessionManager } returns fakeSessionManager
        mockkStatic(CastContext::class)
        every { CastContext.getSharedInstance(any()) } returns fakeCastContext

        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))},${json.encodeToString(sampleLibrary(2, "Movies"))}]}""")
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
        if (::server.isInitialized) server.shutdown()
        Dispatchers.resetMain()
    }

    private fun createVm(): CallerViewModel {
        vm = CallerViewModel(app)
        val vmTokenField = CallerViewModel::class.java.getDeclaredField("tokenStore").apply { isAccessible = true }
        vmTokenField.set(vm, fakeTokenStore)
        val apiTokenField = BingoApiClient::class.java.getDeclaredField("tokenStore").apply { isAccessible = true }
        apiTokenField.set(vm.api, fakeTokenStore)
        vm.castManager.onDisplayEnvelope = { type, payload -> castEnvelopes.add(type to payload) }
        return vm
    }

    private fun waitFor(timeoutMs: Long = 3000L, label: () -> String = { "" }, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (!predicate() && System.currentTimeMillis() < deadline) {
            testDispatcher.scheduler.runCurrent()
            Thread.sleep(10)
        }
        testDispatcher.scheduler.runCurrent()
        assertTrue("Timed out waiting for condition: ${label()}", predicate())
    }

    @Test
    fun registerAndRegisterFromGuest_authenticateAndHandleErrors() = runTest(testDispatcher) {
        var failNext = true
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":false}""")
                "/api/v1/auth/register" -> {
                    if (failNext) {
                        failNext = false
                        jsonResponse("""{"ok":false,"error":"Email taken"}""", 400)
                    } else {
                        jsonResponse("""{"ok":true,"token":"t-reg","user":${json.encodeToString(sampleUser(9))}}""")
                    }
                }
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.screen == AppScreen.AUTH }

        vm.register("a@b.com", "alice", "secret123")
        waitFor { vm.ui.value.errorMessage == "Email taken" }

        vm.register("a@b.com", "alice", "secret123", marketingOptIn = true)
        waitFor { vm.ui.value.user?.id == 9 && vm.ui.value.screen == AppScreen.LIBRARIES }

        var guestErr: String? = null
        var guestOk = false
        failNext = true
        vm.registerFromGuest("b@b.com", "bob", "secret123", onSuccess = { guestOk = true }, onError = { guestErr = it })
        waitFor { guestErr == "Email taken" }
        assertFalse(guestOk)

        vm.registerFromGuest("b@b.com", "bob", "secret123", onSuccess = { guestOk = true }, onError = { guestErr = it })
        waitFor { guestOk }
    }

    @Test
    fun handleCallerDeepLink_opensMatchingLibraryAndHandlesHandoffAndFailure() = runTest(testDispatcher) {
        var failHandoff = false
        routes = { req, _ ->
            when (req.path) {
                "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser(7))}}""")
                "/api/v1/auth/redeem-app-handoff" -> {
                    if (failHandoff) {
                        jsonResponse("""{"ok":false,"error":"Expired link"}""", 401)
                    } else {
                        jsonResponse("""{"ok":true,"token":"tok-ho","libraryId":2,"user":${json.encodeToString(sampleUser(8))}}""")
                    }
                }
                "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))},${json.encodeToString(sampleLibrary(2, "Movies"))}]}""")
                "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.size == 2 }

        // Direct matching library for already-signed-in user
        vm.handleCallerDeepLink(libraryId = 1, expectedUserId = 7)
        assertEquals(AppScreen.CALLER, vm.ui.value.screen)
        assertEquals(1, vm.ui.value.selectedLibrary?.id)

        // Null libraryId keeps user on LIBRARIES/CALLER
        vm.handleCallerDeepLink(libraryId = null, expectedUserId = 7)
        assertEquals(AppScreen.CALLER, vm.ui.value.screen)

        // Missing library triggers refresh
        vm.handleCallerDeepLink(libraryId = 999, expectedUserId = 7)
        runCurrent()

        // Valid handoff switches user and opens library 2
        vm.handleCallerDeepLink(libraryId = 2, handoffToken = "ho_abc", expectedUserId = 8)
        waitFor { vm.ui.value.user?.id == 8 && vm.ui.value.selectedLibrary?.id == 2 }

        // Expired handoff clears auth when user mismatch
        failHandoff = true
        vm.handleCallerDeepLink(libraryId = 2, handoffToken = "ho_bad", expectedUserId = 99)
        waitFor { vm.ui.value.screen == AppScreen.AUTH && vm.ui.value.errorMessage != null }
    }

    @Test
    fun publishGameCode_switchSessionToLibrary_andEndSession() = runTest(testDispatcher) {
        val pubSess = sampleSession(code = "NEW1", libraryId = 1, roundNumber = 1, stateVersion = 1)
        val switchedSess = sampleSession(code = "NEW1", libraryId = 2, roundNumber = 2, stateVersion = 2)
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))},${json.encodeToString(sampleLibrary(2, "Movies"))}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path == "/api/v1/sessions/publish" -> jsonResponse("""{"ok":true,"session":${json.encodeToString(pubSess)}}""")
                req.path?.endsWith("/new-round") == true -> jsonResponse("""{"ok":true,"session":${json.encodeToString(switchedSess)}}""")
                req.path == "/api/v1/sessions/NEW1/end" -> jsonResponse("""{"ok":true}""")
                req.path?.endsWith("/ledger") == true -> jsonResponse("""{"code":"NEW1","started":false,"drawnCount":0}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.size == 2 }
        vm.openLibrary(sampleLibrary(1, "Classic"))
        runCurrent()

        // Publish code
        vm.publishGameCode(forceNewCode = false)
        waitFor { vm.ui.value.activeSession?.code == "NEW1" }
        assertTrue(vm.ui.value.showQrSheet)

        // Force new code clears draws
        vm.publishGameCode(forceNewCode = true)
        waitFor { vm.ui.value.activeSession?.code == "NEW1" && recordedBodies.any { it.contains("\"forceNewCode\":true") } }

        // Switch active session to library 2
        val activeSess = vm.ui.value.activeSession!!
        vm.switchSessionToLibrary(sampleLibrary(2, "Movies"), activeSess)
        waitFor(label = { "lib=${vm.ui.value.selectedLibrary?.id} rnd=${vm.ui.value.roundNumber} active=${vm.ui.value.activeSession?.code} err=${vm.ui.value.errorMessage} paths=$recordedPaths" }) {
            val s = vm.ui.value
            s.selectedLibrary?.id == 2 && recordedPaths.any { it.endsWith("/new-round") }
        }
        vm.endSession("NEW1")
        waitFor { vm.ui.value.activeSession == null }
        assertTrue(recordedPaths.any { it == "/api/v1/sessions/end" })
    }

    @Test
    fun updateCallReveal_updateGamePricing_andSetSessionHasFreeSpace() = runTest(testDispatcher) {
        val pubSess = sampleSession(code = "ROOM", libraryId = 1, stateVersion = 2)
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path == "/api/v1/sessions/publish" -> jsonResponse("""{"ok":true,"session":${json.encodeToString(pubSess)}}""")
                req.path?.endsWith("/caller-state") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 3, hasFreeSpace = false)}}""")
                req.path?.endsWith("/call-reveal") == true -> jsonResponse("""{"ok":true,"callReveal":{"showColumn":true,"waitToShowColumn":true,"showLabel":true,"waitToShowLabel":true,"showNumber":true,"includeCurrentInHistory":false}}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary(1, "Classic"))
        runCurrent()

        // Without active session -> saves library call-reveal directly
        vm.setWaitToShowCallColumn(true)
        vm.setWaitToShowCallLabel(true)
        vm.setShowCallColumn(true)
        vm.setShowCallLabel(true)
        vm.setShowCallNumber(true)
        vm.setIncludeCurrentInHistory(false)
        waitFor { recordedPaths.any { it.endsWith("/call-reveal") } }

        // Attach session -> updates pricing (paid disables play-along), free space, and reveal
        vm.openLibrary(sampleLibrary(1, "Classic"), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        vm.updateGamePricing(cardPriceCents = 500, maxCardsPerPlayer = 4)
        waitFor { recordedPaths.any { it == "/api/v1/sessions/publish" } }
        assertEquals(500, vm.ui.value.displaySettings.cardPriceCents)
        assertEquals(4, vm.ui.value.displaySettings.maxCardsPerPlayer)

        vm.setSessionHasFreeSpace(false)
        waitFor { !vm.ui.value.sessionHasFreeSpace }

        vm.setWaitToShowCallLabel(false)
        waitFor { recordedPaths.any { it.endsWith("/caller-state") } }
    }

    @Test
    fun playAlongAndTimedDraws_joinDaubClaimExitAndToggle() = runTest(testDispatcher) {
        routes = { req, body ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path == "/api/v1/sessions/publish" -> jsonResponse("""{"ok":true,"session":${json.encodeToString(sampleSession())}}""")
                req.path?.endsWith("/host-join") == true -> jsonResponse("""{"ok":true,"playerToken":"hp-1","seeds":[12345],"wonSeeds":[]}""")
                req.path?.endsWith("/leave") == true -> jsonResponse("""{"ok":true}""")
                req.path?.endsWith("/claim") == true -> jsonResponse("""{"ok":true}""")
                req.path?.endsWith("/caller-state") == true -> {
                    val enable = !body.contains("\"timedDrawsEnabled\":false")
                    jsonResponse(
                        """{"ok":true,"sessionState":${authStateJson(version = 2, callerState = CallerStateDto(timedDrawsEnabled = enable, timerActive = false, timerPaused = false, autoDrawSeconds = 10))}}"""
                    )
                }
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        // Note: runTest() drains virtual delay() loops; cancel background polling/timer loops before exit
        try {
            vm.setTimedDrawsEnabled(true)
            waitFor { vm.ui.value.timedDrawsEnabled }
            vm.setAutoDrawSeconds(20)
            assertEquals(20, vm.ui.value.autoDrawSeconds)

            vm.setHostPlayerName("Host")
            vm.setPlayAlongEnabled(true)
            waitFor(label = { "tok=${vm.ui.value.hostPlayerToken} seeds=${vm.ui.value.hostSeeds} err=${vm.ui.value.errorMessage} paths=$recordedPaths" }) {
                vm.ui.value.hostPlayerToken == "hp-1" && vm.ui.value.hostSeeds == listOf(12345L)
            }
            assertTrue(vm.ui.value.playAlongEnabled)

            vm.toggleHostCardDaub(12345L, "FREE")
            vm.toggleHostCardDaub(12345L, "1|item 1")
            assertTrue(vm.ui.value.hostDaubedKeysBySeed[12345L]?.contains("1|item 1") == true)
            vm.toggleHostCardDaub(12345L, "1|item 1")
            assertFalse(vm.ui.value.hostDaubedKeysBySeed[12345L]?.contains("1|item 1") == true)

            vm.setTimedDrawsEnabled(false)
            assertTrue(vm.ui.value.timedDrawsEnabled)

            vm.submitHostBingoClaim()
            assertFalse(recordedPaths.any { it.endsWith("/claim") })

            vm.exitPlayAlongPlayerSeat()
            assertNull(vm.ui.value.hostPlayerToken)
            waitFor { recordedPaths.any { it.endsWith("/leave") } }

            vm.setPlayAlongEnabled(false)
            assertFalse(vm.ui.value.playAlongEnabled)
            vm.setTimedDrawsEnabled(false)
            waitFor { !vm.ui.value.timedDrawsEnabled }

            vm.exitPlayAlongToPanel()
            assertFalse(vm.ui.value.isPlayAlongPlaying)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun resetBoardKeepCards_localPause_dismissOverlay_andKeepPlaying() = runTest(testDispatcher) {
        val resetSess = sampleSession(code = "ROOM", libraryId = 1, drawnKeys = emptyList(), roundNumber = 2, stateVersion = 4)
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/new-round") == true -> jsonResponse("""{"ok":true,"session":${json.encodeToString(resetSess)}}""")
                req.path?.endsWith("/caller-state") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 3)}}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }

        // Local (no-session) pause, dismiss pause overlay, resume
        vm.openLibrary(sampleLibrary())
        runCurrent()
        vm.toggleHostPause()
        assertTrue(vm.ui.value.gamePaused)
        assertTrue(vm.ui.value.pauseOverlayVisible)
        vm.dismissPauseOverlay()
        assertFalse(vm.ui.value.pauseOverlayVisible)
        vm.toggleHostPause()
        assertFalse(vm.ui.value.gamePaused)

        // With active session -> resetBoardKeepCards, keepPlayingAfterBingo, dismissVerification
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession(drawnKeys = listOf("1|item 1")))
        waitFor { vm.ui.value.stateVersion == 1 }

        vm.resetBoardKeepCards()
        waitFor { vm.ui.value.roundNumber == 2 }
        assertEquals(emptyList<String>(), vm.ui.value.drawnKeys)

        vm.keepPlayingAfterBingo()
        assertNull(vm.ui.value.postBingoWinner)

        vm.dismissVerification()
        assertNull(vm.ui.value.verifyResult)
    }

    private fun setCastConnected(connected: Boolean) {
        val f = vm.castManager.javaClass.getDeclaredField("_state").apply { isAccessible = true }
        @Suppress("UNCHECKED_CAST")
        val flow = f.get(vm.castManager) as MutableStateFlow<CastUiState>
        flow.value = flow.value.copy(connected = connected, deviceName = if (connected) "Living Room TV" else "")
    }

    @Test
    fun applyCallerStateOverlays_andRemoteLibraryFetch() = runTest(testDispatcher) {
        var step = 0
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))},${json.encodeToString(sampleLibrary(5, "Remote"))}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                req.path?.endsWith("/caller-state") == true -> {
                    step++
                    val overlay = when (step) {
                        1 -> buildJsonObject {
                            put("status", "verifying")
                            put("claimId", 42)
                            put("playerName", "Pat")
                        }
                        2 -> buildJsonObject {
                            put("status", "bingo")
                            put("claimId", 42)
                            put("playerName", "Pat")
                            put("winningSeed", 1234L)
                            put("linesText", "Row 1")
                            put("winningCards", buildJsonArray {
                                add(buildJsonObject {
                                    put("seed", 1234L)
                                    put("linesText", "Row 1")
                                    put("cardNumber", 2)
                                })
                            })
                        }
                        3 -> buildJsonObject {
                            put("status", "no-bingo")
                            put("claimId", 43)
                            put("playerName", "Sam")
                        }
                        else -> null
                    }
                    val targetLib = if (step == 4) 5 else 1
                    val cs = CallerStateDto(
                        overlayId = "ov-$step",
                        overlayState = overlay,
                        timerActive = (step == 4),
                        timerPaused = (step == 4),
                        timerRemainingMs = if (step == 4) 7500L else null,
                        autoDrawSeconds = 15
                    )
                    jsonResponse("""{"ok":true,"sessionState":${authStateJson(libraryId = targetLib, version = step + 1, callerState = cs)}}""")
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        setCastConnected(true)
        vm.openLibrary(sampleLibrary(1, "Classic"), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            vm.setShowQrLobby(true)
            waitFor { vm.ui.value.activeClaimBanner == "Pat — Verifying..." }
            assertTrue(castEnvelopes.any { it.first == "CLAIM_VERIFYING" })

            vm.setShowQrLobby(false)
            waitFor { vm.ui.value.postBingoWinner?.playerName == "Pat" }
            assertEquals(1234L, vm.ui.value.postBingoWinner?.winningSeed)
            assertEquals(1, vm.ui.value.postBingoWinner?.winningCards?.size)

            vm.setShowQrLobby(true)
            waitFor { vm.ui.value.activeClaimBanner == "Sam — No Bingo, resuming..." }
            assertTrue(castEnvelopes.any { it.first == "CLAIM_FALSE_X" })

            vm.setShowQrLobby(false)
            waitFor { vm.ui.value.selectedLibrary?.id == 5 && vm.ui.value.activeClaimBanner == null }
            assertEquals(8, vm.ui.value.autoDrawRemainingSec)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun pollSession_remoteDisplaySettings_restoreHost_andSessionEnded() = runTest(testDispatcher) {
        var pollMode = "ds"
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/host-join") == true -> jsonResponse("""{"ok":true,"playerToken":"hp-restore","seeds":[555],"wonSeeds":[]}""")
                req.path?.endsWith("/poll") == true -> when (pollMode) {
                    "init" -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                    "ds" -> jsonResponse(
                        """{"ok":true,"stateVersion":1,"libraryId":1,"players":[{"id":1,"displayName":"Host","isHost":true,"cardCount":1}],"displaySettings":{"theme":"midnight","imageFit":"contain","boardFontScale":1.2,"bingoMessage":"WOO!","bingoColor":"#00ff00","bingoFlashSpeed":0.5,"noBingoMessage":"NOPE","noBingoColor":"#ff0000"}}"""
                    )
                    else -> jsonResponse("""{"ok":false,"error":"Session ended"}""", 404)
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        setCastConnected(true)
        pollMode = "init"
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            pollMode = "ds"
            testDispatcher.scheduler.advanceTimeBy(1900L)
            testDispatcher.scheduler.runCurrent()
            waitFor { vm.ui.value.displaySettings.theme == "midnight" && vm.ui.value.hostPlayerToken == "hp-restore" }
            assertEquals("WOO!", vm.ui.value.displaySettings.bingoMessage)
            assertTrue(vm.ui.value.playAlongEnabled)
            assertTrue(castEnvelopes.any { it.first == "DISPLAY_SETTINGS" })

            pollMode = "ended"
            testDispatcher.scheduler.advanceTimeBy(1900L)
            testDispatcher.scheduler.runCurrent()
            waitFor { vm.ui.value.activeSession == null }
            assertTrue(castEnvelopes.any { it.first == "ROUND_SUMMARY" })
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun drawNext_undoDraw_andSubmitHostBingoClaim_branches() = runTest(testDispatcher) {
        var drawMode = "empty"
        var undoMode = "conflict"
        var claimMode = "ok"
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                req.path?.endsWith("/draw") == true -> when (drawMode) {
                    "empty" -> jsonResponse("""{"ok":true,"noop":true,"reason":"deck_empty"}""")
                    "conflict" -> jsonResponse("""{"ok":true,"conflict":true,"sessionState":${authStateJson(version = 2, drawnKeys = listOf("1|item 1", "2|item 2", "3|item 3", "4|item 4"))}}""")
                    else -> jsonResponse("""{"ok":false,"error":"Draw boom"}""", 500)
                }
                req.path?.endsWith("/undo") == true -> when (undoMode) {
                    "conflict" -> jsonResponse("""{"ok":true,"conflict":true,"sessionState":${authStateJson(version = 3, drawnKeys = listOf("1|item 1", "2|item 2", "3|item 3", "4|item 4"))}}""")
                    else -> jsonResponse("""{"ok":false,"error":"Undo boom"}""", 500)
                }
                req.path?.endsWith("/host-join") == true -> jsonResponse("""{"ok":true,"playerToken":"hp-claim","seeds":[777],"wonSeeds":[]}""")
                req.path == "/api/v1/play/claim-bingo" -> when (claimMode) {
                    "ok" -> jsonResponse("""{"ok":true,"claim":{"id":10,"queuePosition":2}}""")
                    else -> jsonResponse("""{"ok":false,"error":"Card already won"}""", 400)
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }

        // Local no-session guards
        vm.openLibrary(sampleLibrary())
        runCurrent()
        assertFalse(vm.drawNext())
        vm.undoDraw()

        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            // Host bingo claim guard before joining
            vm.submitHostBingoClaim()
            assertTrue(vm.ui.value.statusToast?.contains("not ready") == true)

            // Join play-along BEFORE first draw
            vm.setHostPlayerName("Host")
            vm.setPlayAlongEnabled(true)
            waitFor { vm.ui.value.hostPlayerToken == "hp-claim" }

            // Locked name while seated
            vm.setHostPlayerName("NewName")
            assertEquals("Host", vm.ui.value.hostPlayerName)

            drawMode = "empty"
            assertTrue(vm.drawNext())
            waitFor { !vm.ui.value.drawInFlight && vm.ui.value.statusToast?.contains("drawn") == true }

            drawMode = "conflict"
            vm.drawNext()
            waitFor { vm.ui.value.drawnKeys.size == 4 && vm.ui.value.statusToast?.contains("Synced") == true }

            drawMode = "err"
            vm.drawNext()
            waitFor { vm.ui.value.statusToast == "Draw boom" }

            undoMode = "conflict"
            vm.undoDraw()
            waitFor { vm.ui.value.stateVersion == 3 }

            undoMode = "err"
            vm.undoDraw()
            waitFor { vm.ui.value.statusToast == "Undo boom" }

            claimMode = "ok"
            vm.submitHostBingoClaim()
            waitFor { vm.ui.value.hostLastClaimedDraw == 4 }

            // Already claimed on same draw
            vm.submitHostBingoClaim()
            assertTrue(vm.ui.value.statusToast?.contains("already pressed") == true)

            // Simulate next draw, server says already won
            drawMode = "conflict"
            undoMode = "conflict"
            val f = vm.javaClass.getDeclaredField("_ui").apply { isAccessible = true }
            @Suppress("UNCHECKED_CAST")
            val uiFlow = f.get(vm) as MutableStateFlow<CallerUiState>
            uiFlow.value = uiFlow.value.copy(drawnKeys = listOf("1|item 1", "2|item 2", "3|item 3", "4|item 4", "5|item 5"))
            claimMode = "won"
            vm.submitHostBingoClaim()
            waitFor { 777L in vm.ui.value.hostWonSeeds }

            vm.submitHostBingoClaim()
            assertTrue(vm.ui.value.statusToast?.contains("already won") == true)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun verifyCard_paperBatches_studioHandoff_andUiToggles() = runTest(testDispatcher) {
        var handoffFail = false
        val bundledLib = BingoLibrary(
            id = 1,
            name = "Bundled",
            hasFreeSpace = true,
            columns = LibraryColumns(
                labels = listOf("B", "I", "N", "G", "O"),
                fullNames = listOf("B", "I", "N", "G", "O"),
                colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
            ),
            items = sampleItems(25),
            paperSeeds = listOf(101L, 202L),
            paperSeedMeta = mapOf(
                "101" to PaperSeedMeta(batchLabel = "Red", hasFreeSpace = true),
                "202" to PaperSeedMeta(batchLabel = "Blue", hasFreeSpace = false)
            ),
            paperBundles = listOf(
                PaperBundleSummary(batchLabel = "Red", seedCount = 1),
                PaperBundleSummary(batchLabel = "Blue", seedCount = 1)
            )
        )
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(bundledLib)}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                req.path?.endsWith("/caller-state") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 2)}}""")
                req.path?.endsWith("/web-handoff") == true -> {
                    if (handoffFail) jsonResponse("""{"ok":false,"error":"No handoff"}""", 500)
                    else jsonResponse("""{"ok":true,"url":"https://stage.ultimatebingo.party/studio/?handoff=ok"}""")
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(bundledLib, resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            vm.toggleFlashboard()
            vm.toggleHistory()
            vm.togglePaperVerifier()
            vm.setQrSheetVisible(true)
            assertTrue(vm.ui.value.showHistory)
            assertTrue(vm.ui.value.showPaperVerifier)
            assertTrue(vm.ui.value.showQrSheet)

            // Multiple paper bundles, none selected -> toast error
            vm.verifyCard("101")
            assertTrue(vm.ui.value.statusToast?.contains("Select which paper bundle") == true)

            // Select "Red"
            vm.togglePaperBatch("Red")
            waitFor { vm.ui.value.activePaperBatches == listOf("Red") }

            // Blue card rejected
            vm.verifyCard("202")
            assertTrue(vm.ui.value.statusToast?.contains("Blue") == true)

            // Red card verified
            vm.verifyCard("101")
            assertNotNull(vm.ui.value.verifyResult)
            assertEquals(101L, vm.ui.value.verifyResult?.seed)

            // Invalid seed
            vm.verifyCard("abc")
            assertNotNull(vm.ui.value.statusToast)

            // Unselect Red
            vm.togglePaperBatch("Red")
            assertEquals(emptyList<String>(), vm.ui.value.activePaperBatches)

            // Display settings update
            vm.updateDisplaySettings { it.copy(bingoMessage = "YAY!") }
            assertEquals("YAY!", vm.ui.value.displaySettings.bingoMessage)

            // Studio handoff ok + fail
            var openedUrl: String? = null
            vm.openStudioInBrowser { openedUrl = it }
            waitFor { openedUrl != null }
            assertTrue(openedUrl!!.contains("handoff=ok"))

            handoffFail = true
            openedUrl = null
            vm.openStudioInBrowser { openedUrl = it }
            waitFor { openedUrl != null }
            assertTrue(openedUrl!!.endsWith("/studio/"))

            // Build join url & disconnect cast toast
            assertTrue(vm.buildJoinUrl("ABCD").contains("code=ABCD"))
            vm.disconnectAndEndPlayAlongGame()
            assertTrue(vm.ui.value.statusToast?.contains("Disconnected") == true)

            // Set autoDrawSeconds with active session
            vm.setAutoDrawSeconds(30)
            waitFor { recordedBodies.any { it.contains("\"autoDrawSeconds\":30") } }

            // Toggle cast settings sheet closed triggers play-along join if enabled
            vm.setCastSettingsSheetVisible(true)
            assertTrue(vm.ui.value.showCastSettingsSheet)
            vm.setCastSettingsSheetVisible(false)
            assertFalse(vm.ui.value.showCastSettingsSheet)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun startNewSessionEndingOther_andEndActiveSession_andGuestEndFailure() = runTest(testDispatcher) {
        var endFail404 = false
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[${json.encodeToString(sampleSession(code = "OLD1"))}]}""")
                req.path == "/api/v1/sessions/publish" -> jsonResponse("""{"ok":true,"session":${json.encodeToString(sampleSession(code = "NEW2"))}}""")
                req.path == "/api/v1/sessions/end" -> {
                    if (endFail404) jsonResponse("""{"ok":false,"error":"Gone"}""", 404)
                    else jsonResponse("""{"ok":true}""")
                }
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary())
        runCurrent()

        try {
            vm.startNewSessionEndingOther("OLD1")
            waitFor { vm.ui.value.activeSession?.code == "NEW2" }
            assertTrue(recordedPaths.contains("/api/v1/sessions/end"))

            vm.endActiveSession()
            waitFor { vm.ui.value.activeSession == null }
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun toggleAutoDrawPlayPause_standaloneAndPaidGuard_andExitPlayAlongToPanel() = runTest(testDispatcher) {
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser())}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary())}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                req.path?.endsWith("/caller-state") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 2, callerState = CallerStateDto(timedDrawsEnabled = true, timerActive = false, autoDrawSeconds = 10))}}""")
                req.path?.endsWith("/draw") == true -> jsonResponse("""{"ok":true,"sessionState":${authStateJson(version = 3, drawnKeys = listOf("1|item 1"), callerState = CallerStateDto(timedDrawsEnabled = true, timerActive = false, autoDrawSeconds = 10))}}""")
                req.path?.endsWith("/host-join") == true -> jsonResponse("""{"ok":true,"playerToken":"hp-auto","seeds":[901],"wonSeeds":[]}""")
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary(), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            // Standalone timed draws fresh start
            val f = vm.javaClass.getDeclaredField("_ui").apply { isAccessible = true }
            @Suppress("UNCHECKED_CAST")
            val uiFlow = f.get(vm) as MutableStateFlow<CallerUiState>
            uiFlow.value = uiFlow.value.copy(timedDrawsEnabled = true, playAlongEnabled = false)
            vm.toggleAutoDrawPlayPause()
            waitFor { vm.ui.value.drawnKeys == listOf("1|item 1") }

            // Paid game guard for play-along
            uiFlow.value = uiFlow.value.copy(
                timedDrawsEnabled = false,
                playAlongEnabled = true,
                displaySettings = uiFlow.value.displaySettings.copy(cardPriceCents = 500)
            )
            vm.toggleAutoDrawPlayPause()
            assertTrue(vm.ui.value.statusToast?.contains("free games") == true)

            // Play-along start with free game
            uiFlow.value = uiFlow.value.copy(
                displaySettings = uiFlow.value.displaySettings.copy(cardPriceCents = 0),
                isPlayAlongPlaying = false,
                hostPlayerToken = null,
                hostSeeds = emptyList()
            )
            vm.toggleAutoDrawPlayPause()
            waitFor { vm.ui.value.isPlayAlongPlaying && vm.ui.value.hostPlayerToken == "hp-auto" }

            vm.exitPlayAlongToPanel()
            assertFalse(vm.ui.value.isPlayAlongPlaying)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun remainingCallerViewModelPaths_tickerPauseOverlayBackAndDeepLink() = runTest(testDispatcher) {
        var drawHit = false
        var listLibCount = 0
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser(7))}}""")
                req.path == "/api/v1/libraries" -> {
                    listLibCount++
                    if (listLibCount == 1) {
                        jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))}]}""")
                    } else {
                        jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))},${json.encodeToString(sampleLibrary(9, "Fetched"))}]}""")
                    }
                }
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/poll") == true -> jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1}""")
                req.path?.endsWith("/caller-state") == true -> {
                    val isDismiss = recordedBodies.lastOrNull()?.contains("dismiss_pause_overlay") == true
                    val cs = if (isDismiss) {
                        CallerStateDto(timerActive = false, timerPaused = true, pauseOverlayVisible = false, autoDrawSeconds = 10)
                    } else {
                        CallerStateDto(
                            timerActive = true,
                            timerPaused = false,
                            timerNextAtMs = 500L,
                            autoDrawSeconds = 10
                        )
                    }
                    val targetLib = if (isDismiss) 9 else 1
                    jsonResponse("""{"ok":true,"sessionState":${authStateJson(libraryId = targetLib, version = if (isDismiss) 3 else 2, callerState = cs)}}""")
                }
                req.path?.endsWith("/draw") == true -> {
                    drawHit = true
                    jsonResponse("""{"ok":true,"noop":true,"reason":"deck_empty","sessionState":${authStateJson(version = 4, callerState = CallerStateDto(timerActive = false, autoDrawSeconds = 10))}}""")
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary(1, "Classic"), resumeSession = sampleSession())
        waitFor { vm.ui.value.stateVersion == 1 }

        try {
            // Trigger server timer ticker auto-draw when remMs <= 0
            vm.setTimedDrawsEnabled(true)
            waitFor { vm.ui.value.timerActive }
            testDispatcher.scheduler.advanceTimeBy(350L)
            testDispatcher.scheduler.runCurrent()
            waitFor { drawHit }
            assertTrue(vm.ui.value.statusToast?.contains("drawn") == true)

            // Dismiss pause overlay + remote library fetch (lib 9 not yet cached)
            val f = vm.javaClass.getDeclaredField("_ui").apply { isAccessible = true }
            @Suppress("UNCHECKED_CAST")
            val uiFlow = f.get(vm) as MutableStateFlow<CallerUiState>
            uiFlow.value = uiFlow.value.copy(gamePaused = true, pauseOverlayVisible = true)
            vm.dismissPauseOverlay()
            waitFor { vm.ui.value.selectedLibrary?.id == 9 && !vm.ui.value.pauseOverlayVisible }

            // Standalone timed draw guards: running -> pause, deck empty
            uiFlow.value = uiFlow.value.copy(
                timedDrawsEnabled = true,
                playAlongEnabled = false,
                autoDrawRunning = false,
                gamePaused = false,
                drawnKeys = (1..25).map { "$it|item $it" }
            )
            vm.toggleAutoDrawPlayPause()
            assertTrue(vm.ui.value.statusToast?.contains("drawn") == true)

            // Back to libraries resets session UI & sends standby
            vm.backToLibraries()
            assertEquals(AppScreen.LIBRARIES, vm.ui.value.screen)
            assertFalse(vm.ui.value.roundSummaryMode)

            // Deep link with matching library missing triggers refresh, then back
            vm.handleCallerDeepLink(libraryId = 404, expectedUserId = 7)
            runCurrent()

            // Switch library from round summary delegates to backToLibraries
            vm.switchLibraryFromRoundSummary()
            assertEquals(AppScreen.LIBRARIES, vm.ui.value.screen)
        } finally {
            vm.viewModelScope.cancel()
        }
    }

    @Test
    fun claimQueue_falseBingoAndDisqualify_andSetAutoDrawSecondsLocal() = runTest(testDispatcher) {
        var resolvedCalls = 0
        routes = { req, _ ->
            when {
                req.path == "/api/v1/auth/me" -> jsonResponse("""{"ok":true,"authenticated":true,"user":${json.encodeToString(sampleUser(7))}}""")
                req.path == "/api/v1/libraries" -> jsonResponse("""{"ok":true,"libraries":[${json.encodeToString(sampleLibrary(1, "Classic"))}]}""")
                req.path == "/api/v1/sessions" -> jsonResponse("""{"ok":true,"sessions":[]}""")
                req.path?.endsWith("/claims/resolve") == true -> {
                    resolvedCalls++
                    jsonResponse("""{"ok":true,"winner":{"claimId":55,"playerId":99,"displayName":"Bob","winningSeed":123}}""")
                }
                req.path?.endsWith("/poll") == true -> {
                    if (resolvedCalls == 0) {
                        jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1,"pendingClaims":[{"id":55,"playerId":99,"displayName":"Bob","seeds":[123],"drawnCountAtClaim":2}]}""")
                    } else {
                        jsonResponse("""{"ok":true,"stateVersion":1,"libraryId":1,"pendingClaims":[]}""")
                    }
                }
                else -> jsonResponse("""{"ok":true}""")
            }
        }
        createVm()
        waitFor { vm.ui.value.libraries.isNotEmpty() }
        vm.openLibrary(sampleLibrary(1, "Classic"))
        runCurrent()
        vm.setAutoDrawSeconds(45)
        assertEquals(45, vm.ui.value.autoDrawSeconds)
        vm.setAutoDrawSeconds(999)
        assertEquals(60, vm.ui.value.autoDrawSeconds)
        vm.setShowQrLobby(false)
        assertFalse(vm.ui.value.showQrLobby)

        setCastConnected(true)
        vm.openLibrary(sampleLibrary(1, "Classic"), resumeSession = sampleSession(drawnKeys = listOf("1|item 1", "2|item 2")))
        try {
            waitFor { resolvedCalls > 0 }
            testDispatcher.scheduler.advanceTimeBy(3500L)
            testDispatcher.scheduler.runCurrent()
            waitFor { castEnvelopes.any { it.first == "CLAIM_FALSE_X" } }
            assertTrue(castEnvelopes.any { it.first == "CLAIM_VERIFYING" })
            assertTrue(castEnvelopes.any { it.first == "CLAIM_FALSE_X" })
        } finally {
            vm.viewModelScope.cancel()
        }
    }
}
