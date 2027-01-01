package party.ultimatebingo.caller.data

import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import party.ultimatebingo.caller.core.CallRevealSettings
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.WinningCardPayload

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BingoApiClientTest {

    private lateinit var server: MockWebServer
    private lateinit var tokenStore: TokenStore
    private lateinit var api: BingoApiClient
    private val json = Json { ignoreUnknownKeys = true }

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        tokenStore = mockk(relaxed = true)
        val baseUrl = server.url("/api/v1").toString().trimEnd('/')
        val playUrl = server.url("/").toString().trimEnd('/')
        every { tokenStore.getEffectiveApiBaseUrl() } returns baseUrl
        every { tokenStore.getEffectivePlayBaseUrl() } returns playUrl
        every { tokenStore.getToken() } returns "test-bearer-token"
        api = BingoApiClient(tokenStore)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun enqueueJson(body: String, code: Int = 200) {
        server.enqueue(
            MockResponse()
                .setResponseCode(code)
                .addHeader("Content-Type", "application/json")
                .setBody(body)
        )
    }

    private fun assertApiError(statusCode: Int, serverBody: String, expectedMsg: String, block: suspend () -> Unit) =
        runTest {
            enqueueJson(serverBody, code = statusCode)
            try {
                block()
                fail("Expected ApiException($statusCode)")
            } catch (e: ApiException) {
                assertEquals(statusCode, e.statusCode)
                assertEquals(expectedMsg, e.message)
            }
        }

    // ---- Auth ----

    @Test
    fun getMe_parsesAuthenticatedResultAndSendsAuthHeader() = runTest {
        enqueueJson(
            """{"ok":true,"authenticated":true,"user":{"id":7,"email":"h@test.com","username":"host1","role":"user","plan":"pro"},"defaultCastAppId":"ABCD1234","googleClientId":"g-client-1"}"""
        )
        val result = api.getMe()
        assertTrue(result.authenticated)
        assertEquals(7, result.user?.id)
        assertEquals("host1", result.user?.username)
        assertEquals("ABCD1234", result.defaultCastAppId)
        assertEquals("g-client-1", result.googleClientId)

        val req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/api/v1/auth/me", req.path)
        assertEquals("Bearer test-bearer-token", req.getHeader("Authorization"))
    }

    @Test
    fun login_savesTokenAndTrimsLoginField() = runTest {
        enqueueJson(
            """{"ok":true,"token":"new-tok-123","user":{"id":10,"username":"alice","email":"a@b.com"}}"""
        )
        val (token, user) = api.login("  alice@example.com  ", "pw123")
        assertEquals("new-tok-123", token)
        assertEquals("alice", user.username)
        verify { tokenStore.saveToken("new-tok-123") }

        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/auth/token-login", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("alice@example.com", body["login"]?.jsonPrimitive?.content)
        assertEquals("pw123", body["password"]?.jsonPrimitive?.content)
        assertNotNull(body["deviceName"]?.jsonPrimitive?.content)
    }

    @Test
    fun login_invalidEnvelopeThrows500() = runTest {
        enqueueJson("""{"ok":true,"token":"","user":null}""")
        try {
            api.login("alice", "pw")
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
        }
    }

    @Test
    fun signInWithGoogle_omitsAuthHeaderAndSavesToken() = runTest {
        enqueueJson("""{"ok":true,"token":"g-tok","user":{"id":2,"username":"guser"}}""")
        val (tok, user) = api.signInWithGoogle("  id-tok-xyz  ", marketingOptIn = true)
        assertEquals("g-tok", tok)
        assertEquals(2, user.id)
        verify { tokenStore.saveToken("g-tok") }

        val req = server.takeRequest()
        assertNull(req.getHeader("Authorization"))
        assertEquals("/api/v1/auth/google", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("id-tok-xyz", body["idToken"]?.jsonPrimitive?.content)
        assertEquals("true", body["marketingOptIn"]?.jsonPrimitive?.content)
        assertEquals("true", body["issueToken"]?.jsonPrimitive?.content)
    }

    @Test
    fun signInWithGoogle_invalidEnvelopeThrowsServerError() = runTest {
        enqueueJson("""{"ok":false,"token":"","user":null,"error":"Invalid Google token"}""")
        try {
            api.signInWithGoogle("bad")
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
            assertEquals("Invalid Google token", e.message)
        }
    }

    @Test
    fun playAsGuest_savesGuestTokenTruncatesNameAndMarksGuest() = runTest {
        enqueueJson(
            """{"ok":true,"token":"guest-tok","guestPlayerName":"","user":{"id":99,"username":"guest99","isGuest":false}}"""
        )
        val res = api.playAsGuest("  VeryLongGuestPlayerName12345  ")
        assertTrue(res.user.isGuest)
        assertEquals("VeryLongGuestPl", res.guestPlayerName)
        verify { tokenStore.saveGuestToken("guest-tok") }

        val req = server.takeRequest()
        assertNull(req.getHeader("Authorization"))
        assertEquals("/api/v1/auth/guest", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("VeryLongGuestPl", body["playerName"]?.jsonPrimitive?.content)
    }

    @Test
    fun playAsGuest_invalidEnvelopeThrows500() = runTest {
        enqueueJson("""{"ok":false,"error":"Guest disabled"}""")
        try {
            api.playAsGuest("Sam")
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
            assertEquals("Guest disabled", e.message)
        }
    }

    @Test
    fun register_savesTokenAndReturnsUser() = runTest {
        enqueueJson("""{"ok":true,"token":"reg-tok","user":{"id":12,"email":"new@e.com","username":"newbie"}}""")
        val user = api.register("  new@e.com ", "  newbie ", "secret!", marketingOptIn = true)
        assertEquals(12, user.id)
        assertEquals("newbie", user.username)
        verify { tokenStore.saveToken("reg-tok") }

        val req = server.takeRequest()
        assertEquals("/api/v1/auth/register", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("new@e.com", body["email"]?.jsonPrimitive?.content)
        assertEquals("newbie", body["username"]?.jsonPrimitive?.content)
        assertEquals("true", body["marketingOptIn"]?.jsonPrimitive?.content)
        assertEquals("true", body["issueToken"]?.jsonPrimitive?.content)
    }

    @Test
    fun register_invalidEnvelopeThrows500() = runTest {
        enqueueJson("""{"ok":true,"token":"","user":null}""")
        try {
            api.register("a@b.com", "ab", "pw")
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
        }
    }

    @Test
    fun revokeCurrentToken_clearsTokenEvenOnServerFailure() = runTest {
        enqueueJson("""{"ok":false,"error":"boom"}""", code = 500)
        api.revokeCurrentToken()
        verify { tokenStore.clearToken() }
        val req = server.takeRequest()
        assertEquals("/api/v1/auth/token-revoke", req.path)
    }

    // ---- Libraries & Catalog ----

    @Test
    fun listLibraries_returnsParsedLibraries() = runTest {
        enqueueJson(
            """{"ok":true,"libraries":[{"id":1,"name":"Classic","hasFreeSpace":true,"items":[{"number":1,"label":"One","column":1}]}]}"""
        )
        val libs = api.listLibraries()
        assertEquals(1, libs.size)
        assertEquals("Classic", libs[0].name)
        assertEquals(1, libs[0].items.size)
        assertEquals("/api/v1/libraries", server.takeRequest().path)
    }

    @Test
    fun listCatalog_returnsParsedPacks() = runTest {
        enqueueJson("""{"ok":true,"packs":[{"id":5,"name":"Holiday","itemCount":50}]}""")
        val packs = api.listCatalog()
        assertEquals(1, packs.size)
        assertEquals(5, packs[0].id)
        assertEquals("Holiday", packs[0].name)
        assertEquals("/api/v1/catalog", server.takeRequest().path)
    }

    @Test
    fun importCatalogPack_postsPackPayloadAndReturnsLibrary() = runTest {
        enqueueJson("""{"ok":true,"library":{"id":88,"name":"My Holiday","hasFreeSpace":false}}""")
        val lib = api.importCatalogPack(packId = 5, name = "  My Holiday  ", hasFreeSpace = false)
        assertEquals(88, lib.id)
        assertEquals("My Holiday", lib.name)
        assertFalse(lib.hasFreeSpace)

        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/catalog/import", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("5", body["packId"]?.jsonPrimitive?.content)
        assertEquals("My Holiday", body["name"]?.jsonPrimitive?.content)
        assertEquals("false", body["hasFreeSpace"]?.jsonPrimitive?.content)
    }

    @Test
    fun importCatalogPack_nullLibraryThrows500() = runTest {
        enqueueJson("""{"ok":true,"library":null}""")
        try {
            api.importCatalogPack(1, "Pack", true)
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
        }
    }

    // ---- Sessions ----

    @Test
    fun listActiveSessions_returnsSessions() = runTest {
        enqueueJson("""{"ok":true,"sessions":[{"id":1,"code":"AB12","libraryId":7,"libraryName":"Pack"}]}""")
        val sessions = api.listActiveSessions()
        assertEquals(1, sessions.size)
        assertEquals("AB12", sessions[0].code)
        assertEquals("/api/v1/sessions", server.takeRequest().path)
    }

    @Test
    fun publishSession_sendsExpectedBodyForNewAndExistingCodes() = runTest {
        enqueueJson("""{"ok":true,"session":{"id":1,"code":"NEW9","libraryId":7,"roundNumber":1}}""")
        val created = api.publishSession(
            libraryId = 7,
            code = null,
            oldCode = "OLD1",
            forceNewCode = true,
            cardPriceCents = 0,
            maxCardsPerPlayer = 2,
            drawnKeys = listOf("1|one"),
            showQrLobby = true,
            playAlongEnabled = true,
            autoDrawSeconds = 15,
            hasFreeSpace = false
        )
        assertEquals("NEW9", created.code)
        val req = server.takeRequest()
        assertEquals("/api/v1/sessions/publish", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("OLD1", body["oldCode"]?.jsonPrimitive?.content)
        assertEquals("false", body["started"]?.jsonPrimitive?.content)
        assertEquals(0, body["drawnKeys"]?.jsonArray?.size)
        assertEquals("15", body["autoDrawSeconds"]?.jsonPrimitive?.content)
        assertEquals("false", body["hasFreeSpace"]?.jsonPrimitive?.content)

        // Existing code with draws keeps drawnKeys and marks started=true
        enqueueJson("""{"ok":true,"session":{"id":1,"code":"EXIS","libraryId":7,"roundNumber":1}}""")
        api.publishSession(
            libraryId = 7,
            code = "EXIS",
            oldCode = null,
            forceNewCode = false,
            cardPriceCents = 200,
            maxCardsPerPlayer = 4,
            drawnKeys = listOf("1|one", "2|two")
        )
        val req2 = server.takeRequest()
        val body2 = json.parseToJsonElement(req2.body.readUtf8()).jsonObject
        assertEquals("EXIS", body2["code"]?.jsonPrimitive?.content)
        assertEquals("true", body2["started"]?.jsonPrimitive?.content)
        assertEquals(2, body2["drawnKeys"]?.jsonArray?.size)
    }

    @Test
    fun pollSession_parsesFullStateAndEncodesCode() = runTest {
        enqueueJson(
            """{"ok":true,"serverNowMs":1000,"stateVersion":4,"libraryId":3,"roundNumber":2,"drawnKeys":["1|a"],"players":[{"id":1,"displayName":"Bob","isHost":false,"cardCount":1}],"pendingClaims":[{"id":5,"playerId":1,"displayName":"Bob","seeds":[123]}],"displaySettings":{"showVerifiedCardOnDisplay":true,"disqualifyOnFalseBingo":true}}"""
        )
        val poll = api.pollSession("A B")
        assertTrue(poll.ok)
        assertEquals(4, poll.stateVersion)
        assertEquals(1, poll.players.size)
        assertEquals(1, poll.pendingClaims.size)
        assertEquals(true, poll.displaySettings?.showVerifiedCardOnDisplay)
        assertEquals(true, poll.displaySettings?.disqualifyOnFalseBingo)
        assertEquals("/api/v1/sessions/A%20B/poll", server.takeRequest().path)
    }

    @Test
    fun drawNext_handles200And409Conflict() = runTest {
        enqueueJson("""{"ok":true,"drawnKey":"5|five","sessionState":{"stateVersion":2,"code":"ABCD","drawnKeys":["5|five"]}}""")
        val okRes = api.drawNext("ABCD", expectedVersion = 1, reason = "manual")
        assertTrue(okRes.ok)
        assertFalse(okRes.conflict)
        assertEquals("5|five", okRes.drawnKey)
        val req = server.takeRequest()
        assertEquals("/api/v1/sessions/ABCD/draw", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("1", body["expectedVersion"]?.jsonPrimitive?.content)
        assertEquals("manual", body["reason"]?.jsonPrimitive?.content)

        // 409 conflict should NOT throw; sets conflict=true
        enqueueJson(
            """{"ok":false,"error":"Version mismatch","sessionState":{"stateVersion":5,"code":"ABCD","drawnKeys":["1|a","2|b"]}}""",
            code = 409
        )
        val conflictRes = api.drawNext("ABCD", expectedVersion = 1, reason = "auto_draw")
        assertTrue(conflictRes.conflict)
        assertEquals(5, conflictRes.sessionState?.stateVersion)
    }

    @Test
    fun drawNext_non409ErrorThrowsApiException() = assertApiError(
        statusCode = 503,
        serverBody = """{"ok":false,"error":"Service busy"}""",
        expectedMsg = "Service busy"
    ) {
        api.drawNext("ABCD", expectedVersion = null)
    }

    @Test
    fun undoLastDraw_handles200And409Conflict() = runTest {
        enqueueJson("""{"ok":true,"undoneKey":"5|five","sessionState":{"stateVersion":3,"code":"ABCD"}}""")
        val okRes = api.undoLastDraw("ABCD", expectedVersion = 2)
        assertTrue(okRes.ok)
        assertFalse(okRes.conflict)
        assertEquals("5|five", okRes.undoneKey)
        assertEquals("/api/v1/sessions/ABCD/undo", server.takeRequest().path)

        enqueueJson("""{"ok":false,"sessionState":{"stateVersion":6,"code":"ABCD"}}""", code = 409)
        val conflictRes = api.undoLastDraw("ABCD", expectedVersion = 2)
        assertTrue(conflictRes.conflict)
        assertEquals(6, conflictRes.sessionState?.stateVersion)
    }

    @Test
    fun updateCallerState_sendsActivePaperBatchesAndOptionalRevealFlags() = runTest {
        enqueueJson("""{"ok":true,"serverNowMs":1234,"sessionState":{"stateVersion":7,"code":"ROOM","callerState":{"activePaperBatches":["Batch A","Batch B"]}}}""")
        val patch = buildJsonObject {
            put("action", "set_active_paper_batches")
            put("batches", buildJsonArray {
                add(kotlinx.serialization.json.JsonPrimitive("Batch A"))
                add(kotlinx.serialization.json.JsonPrimitive("Batch B"))
            })
        }
        val resp = api.updateCallerState("ROOM", patch, showNumber = true, includeCurrentInHistory = false)
        assertTrue(resp.ok)
        assertEquals(listOf("Batch A", "Batch B"), resp.sessionState?.callerState?.activePaperBatches)

        val req = server.takeRequest()
        assertEquals("/api/v1/sessions/ROOM/caller-state", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("set_active_paper_batches", body["action"]?.jsonPrimitive?.content)
        assertEquals(2, body["batches"]?.jsonArray?.size)
        assertEquals("true", body["showNumber"]?.jsonPrimitive?.content)
        assertEquals("false", body["includeCurrentInHistory"]?.jsonPrimitive?.content)
    }

    @Test
    fun updateCallerState_withoutOptionalFlagsPassesPatchDirectly() = runTest {
        enqueueJson("""{"ok":true,"sessionState":{"stateVersion":2,"code":"ROOM"}}""")
        api.updateCallerState("ROOM", buildJsonObject { put("action", "pause") })
        val body = json.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject
        assertEquals("pause", body["action"]?.jsonPrimitive?.content)
        assertNull(body["showNumber"])
    }

    @Test
    fun startNewRound_sendsAllOptions() = runTest {
        enqueueJson("""{"ok":true,"session":{"id":1,"code":"ROOM","libraryId":9,"roundNumber":3}}""")
        val sess = api.startNewRound(
            code = "ROOM",
            showQrLobby = false,
            playAlongEnabled = true,
            autoDrawSeconds = 20,
            libraryId = 9,
            hasFreeSpace = false,
            keepCards = true
        )
        assertEquals(3, sess.roundNumber)
        val req = server.takeRequest()
        assertEquals("/api/v1/sessions/ROOM/new-round", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("false", body["showQrLobby"]?.jsonPrimitive?.content)
        assertEquals("true", body["playAlongEnabled"]?.jsonPrimitive?.content)
        assertEquals("20", body["autoDrawSeconds"]?.jsonPrimitive?.content)
        assertEquals("9", body["libraryId"]?.jsonPrimitive?.content)
        assertEquals("false", body["hasFreeSpace"]?.jsonPrimitive?.content)
        assertEquals("true", body["keepCards"]?.jsonPrimitive?.content)
    }

    @Test
    fun resolveClaim_sendsWinningCardsAndSupersedeFlag() = runTest {
        enqueueJson("""{"ok":true,"alreadyClaimed":false,"serverNowMs":555,"sessionState":{"stateVersion":8,"code":"ROOM"}}""")
        val resp = api.resolveClaim(
            code = "ROOM",
            claimId = 42L,
            result = "bingo",
            winningSeed = 123456L,
            winningDetail = "Row 1",
            winningCards = listOf(WinningCardPayload(seed = 123456L, linesText = "Row 1", cardNumber = 2)),
            supersedeRemaining = true
        )
        assertTrue(resp.ok)
        assertFalse(resp.alreadyClaimed)

        val req = server.takeRequest()
        assertEquals("/api/v1/sessions/ROOM/claims/resolve", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("42", body["claimId"]?.jsonPrimitive?.content)
        assertEquals("bingo", body["result"]?.jsonPrimitive?.content)
        assertEquals("123456", body["winningSeed"]?.jsonPrimitive?.content)
        assertEquals("Row 1", body["winningDetail"]?.jsonPrimitive?.content)
        assertEquals("true", body["supersedeRemaining"]?.jsonPrimitive?.content)
        assertEquals(1, body["winningCards"]?.jsonArray?.size)
    }

    @Test
    fun hostJoinLeaveAndSubmitClaim_workAsExpected() = runTest {
        enqueueJson("""{"ok":true,"playerToken":"ptok","playerId":11,"displayName":"Host","seeds":[101,102]}""")
        val join = api.hostJoinSession("ROOM", displayName = "  Host  ", playerToken = "old")
        assertEquals("ptok", join.playerToken)
        assertEquals(listOf(101L, 102L), join.seeds)
        assertEquals("/api/v1/sessions/ROOM/host-join", server.takeRequest().path)

        enqueueJson("""{"ok":true}""")
        api.leaveSession("ROOM", "ptok")
        assertEquals("/api/v1/play/leave", server.takeRequest().path)

        enqueueJson("""{"ok":true,"claim":{"id":7,"status":"pending","drawnCountAtClaim":10,"queuePosition":1}}""")
        val claim = api.submitBingoClaim("ROOM", "ptok")
        assertEquals(7L, claim.id)
        assertEquals(1, claim.queuePosition)
        assertEquals("/api/v1/play/claim-bingo", server.takeRequest().path)
    }

    @Test
    fun updateLibraryCallReveal_ledgerAndEndSession() = runTest {
        val reveal = CallRevealSettings(showColumn = false, waitToShowColumn = true, showLabel = true, waitToShowLabel = false, showNumber = true, includeCurrentInHistory = false)
        enqueueJson("""{"ok":true}""")
        val fallback = api.updateLibraryCallReveal(12, reveal)
        assertEquals(reveal, fallback)
        assertEquals("/api/v1/libraries/call-reveal", server.takeRequest().path)

        enqueueJson("""{"code":"ROOM","started":true,"drawnCount":3,"seedCounts":{"paper":10,"mobile":2,"total":12}}""")
        val ledger = api.getSessionLedger("ROOM")
        assertEquals(12, ledger.seedCounts.total)
        assertEquals("/api/v1/sessions/ROOM/ledger", server.takeRequest().path)

        enqueueJson("""{"ok":true}""")
        api.endSession("ROOM")
        val endReq = server.takeRequest()
        assertEquals("/api/v1/sessions/end", endReq.path)
        assertEquals("ROOM", json.parseToJsonElement(endReq.body.readUtf8()).jsonObject["code"]?.jsonPrimitive?.content)
    }

    @Test
    fun saveDisplaySettings_usesPutAndIncludesNewFlags() = runTest {
        val settings = DisplaySettings(
            theme = "light",
            showVerifiedCardOnDisplay = true,
            disqualifyOnFalseBingo = true,
            bingoMessage = "WIN!"
        )
        enqueueJson("""{"ok":true,"displaySettings":{"theme":"light","showVerifiedCardOnDisplay":true,"disqualifyOnFalseBingo":true,"bingoMessage":"WIN!"}}""")
        val saved = api.saveDisplaySettings(settings)
        assertTrue(saved.showVerifiedCardOnDisplay)
        assertTrue(saved.disqualifyOnFalseBingo)

        val req = server.takeRequest()
        assertEquals("PUT", req.method)
        assertEquals("/api/v1/settings/display", req.path)
        val body = json.parseToJsonElement(req.body.readUtf8()).jsonObject
        assertEquals("true", body["showVerifiedCardOnDisplay"]?.jsonPrimitive?.content)
        assertEquals("true", body["disqualifyOnFalseBingo"]?.jsonPrimitive?.content)
    }

    @Test
    fun webAndAppHandoff_workCorrectly() = runTest {
        enqueueJson("""{"ok":true,"url":"https://stage.ultimatebingo.party/studio/?t=1"}""")
        val url = api.requestWebHandoffUrl(libraryId = 9)
        assertEquals("https://stage.ultimatebingo.party/studio/?t=1", url)
        val webReq = server.takeRequest()
        assertEquals("/api/v1/auth/web-handoff", webReq.path)
        assertEquals("9", json.parseToJsonElement(webReq.body.readUtf8()).jsonObject["libraryId"]?.jsonPrimitive?.content)

        enqueueJson("""{"ok":true,"url":"   "}""")
        try {
            api.requestWebHandoffUrl(null)
            fail("Expected ApiException")
        } catch (e: ApiException) {
            assertEquals(500, e.statusCode)
        }
        server.takeRequest() // consume blank-url web-handoff request

        enqueueJson("""{"ok":true,"token":"app-tok","libraryId":5,"user":{"id":1,"username":"u"}}""")
        val handoff = api.redeemAppHandoff("  handoff-tok  ", deviceName = "")
        assertEquals("app-tok", handoff.token)
        assertEquals(5, handoff.libraryId)
        verify { tokenStore.saveToken("app-tok") }
        val appReq = server.takeRequest()
        assertNull(appReq.getHeader("Authorization"))
        assertEquals("/api/v1/auth/redeem-app-handoff", appReq.path)
    }

    // ---- Error parsing (401 / 403 / 404 / 409 / 503) ----

    @Test
    fun apiErrors_401_403_404_409_503_andMalformedBody() = runTest {
        assertApiError(401, """{"ok":false,"error":"Unauthorized"}""", "Unauthorized") { api.listLibraries() }
        assertApiError(403, """{"ok":false,"error":"Pro required"}""", "Pro required") { api.listLibraries() }
        assertApiError(404, """{"ok":false,"error":"Session not found"}""", "Session not found") { api.pollSession("NOPE") }
        assertApiError(409, """{"ok":false,"error":"Already exists"}""", "Already exists") { api.importCatalogPack(1, "X", true) }
        assertApiError(503, """<html>Bad Gateway</html>""", "Request failed (HTTP 503)") { api.listActiveSessions() }
    }

    @Test
    fun blankBaseUrl_throwsApiExceptionZero() = runTest {
        every { tokenStore.getEffectiveApiBaseUrl() } returns ""
        try {
            api.listLibraries()
            fail("Expected ApiException(0)")
        } catch (e: ApiException) {
            assertEquals(0, e.statusCode)
        }
    }

    @Test
    fun resolveAssetUrl_handlesHttpsHttpRelativeAndBlank() {
        every { tokenStore.getEffectivePlayBaseUrl() } returns "https://stage.ultimatebingo.party/"
        assertEquals("", api.resolveAssetUrl("   "))
        assertEquals("https://cdn.example.com/a.png", api.resolveAssetUrl("https://cdn.example.com/a.png"))
        assertEquals("", api.resolveAssetUrl("http://insecure.example.com/a.png"))
        assertEquals("https://stage.ultimatebingo.party/assets/img.png", api.resolveAssetUrl("/assets/img.png"))

        every { tokenStore.getEffectivePlayBaseUrl() } returns ""
        assertEquals("", api.resolveAssetUrl("/assets/img.png"))
    }
}
