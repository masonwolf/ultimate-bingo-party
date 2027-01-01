package party.ultimatebingo.caller.core

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import party.ultimatebingo.caller.BuildConfig

class BingoModelsTest {

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Test
    fun displaySettings_roundTripIncludesVerifiedCardAndDisqualifyFlags() {
        val original = DisplaySettings(
            theme = "light",
            imageFit = "cover",
            boardFontScale = 1.25,
            showNumberOnOverlay = true,
            includeCurrentInHistory = false,
            enableBingoFlash = false,
            showVerifiedCardOnDisplay = true,
            disqualifyOnFalseBingo = true,
            bingoMessage = "WINNER!",
            bingoColor = "#10b981",
            bingoFlashSpeed = 0.4,
            noBingoMessage = "False Bingo",
            noBingoColor = "#ef4444",
            cardPriceCents = 500,
            maxCardsPerPlayer = 4,
            castAppId = "ABCD1234",
            showCallColumn = false,
            waitToShowCallColumn = true,
            showCallLabel = false,
            waitToShowCallLabel = true
        )
        val encoded = json.encodeToString(original)
        assertTrue(encoded.contains("\"showVerifiedCardOnDisplay\":true"))
        assertTrue(encoded.contains("\"disqualifyOnFalseBingo\":true"))
        val decoded = json.decodeFromString<DisplaySettings>(encoded)
        assertEquals(original, decoded)
    }

    @Test
    fun displaySettings_defaultsFromEmptyJson() {
        val decoded = json.decodeFromString<DisplaySettings>("{}")
        assertEquals("dark", decoded.theme)
        assertFalse(decoded.showVerifiedCardOnDisplay)
        assertFalse(decoded.disqualifyOnFalseBingo)
        assertEquals("BINGO", decoded.bingoMessage)
        assertEquals(1, decoded.maxCardsPerPlayer)
        assertTrue(decoded.showCallColumn)
    }

    @Test
    fun userProfileAndEntitlements_roundTripAndIsProLogic() {
        val freeUser = UserProfile(id = 1, email = "a@b.com", username = "free", role = "user", plan = "free")
        assertFalse(freeUser.isPro)

        val owner = freeUser.copy(role = "owner")
        assertEquals(BuildConfig.PRO_FEATURES_ENABLED, owner.isPro)

        val proPlan = freeUser.copy(plan = "pro")
        assertEquals(BuildConfig.PRO_FEATURES_ENABLED, proPlan.isPro)

        val proEntitled = freeUser.copy(
            entitlements = UserEntitlements(
                isPro = true,
                showStudioAds = false,
                canPrintPaperCards = true,
                canSellDigitalCards = true
            ),
            isGuest = false
        )
        assertEquals(BuildConfig.PRO_FEATURES_ENABLED, proEntitled.isPro)

        val roundTripped = json.decodeFromString<UserProfile>(json.encodeToString(proEntitled))
        assertEquals(proEntitled, roundTripped)
    }

    @Test
    fun bingoLibrary_roundTripWithPaperBundlesAndMetaHelpers() {
        val library = BingoLibrary(
            id = 42,
            name = "Lakes Pack",
            slug = "lakes-pack",
            hasFreeSpace = true,
            columns = LibraryColumns(
                labels = listOf("L", "R", "B", "I", "F"),
                fullNames = listOf("Lakes", "Rivers", "Bridges", "Islands", "Falls"),
                colors = listOf("#111111", "#222222", "#333333", "#444444", "#555555")
            ),
            items = listOf(BingoItem(number = 1, label = "Superior", column = 1, imageRef = "/img/1.png")),
            paperSeeds = listOf(100001L, 100002L),
            paperSeedMeta = mapOf(
                "100001" to PaperSeedMeta(hasFreeSpace = false, batchLabel = "Friday Hall"),
                "100002" to PaperSeedMeta(hasFreeSpace = true, batchLabel = "")
            ),
            paperBundles = listOf(
                PaperBundleSummary(
                    batchLabel = "Friday Hall",
                    displayLabel = "Friday Hall",
                    seedCount = 50,
                    hasFreeSpace = false
                )
            ),
            paperSeedCount = 2,
            callReveal = CallRevealSettings(
                showColumn = false,
                waitToShowColumn = true,
                showLabel = true,
                waitToShowLabel = false,
                showNumber = true,
                includeCurrentInHistory = false
            )
        )

        val decoded = json.decodeFromString<BingoLibrary>(json.encodeToString(library))
        assertEquals(library, decoded)
        assertEquals(false, decoded.paperSeedHasFreeSpace(100001L))
        assertEquals(true, decoded.paperSeedHasFreeSpace(100002L))
        assertNull(decoded.paperSeedHasFreeSpace(999999L))
        assertEquals("Friday Hall", decoded.paperSeedBatchLabel(100001L))
        assertEquals("", decoded.paperSeedBatchLabel(100002L))
        assertEquals("", decoded.paperSeedBatchLabel(999999L))
    }

    @Test
    fun callerStateDto_roundTripWithActivePaperBatches() {
        val dto = CallerStateDto(
            showColumn = true,
            waitToShowColumn = true,
            showLabel = false,
            waitToShowLabel = true,
            showNumber = true,
            includeCurrentInHistory = false,
            showQrLobby = false,
            timedDrawsEnabled = true,
            autoDrawSeconds = 20,
            timerActive = true,
            timerPaused = false,
            timerNextAtMs = 1700000010000L,
            timerRemainingMs = 10000L,
            finalDrawCompleted = false,
            finalDrawCompletedAtMs = null,
            pauseOverlayVisible = true,
            wasRunningBeforeOverlay = true,
            verifyingClaimId = 77L,
            overlayId = "ov-1",
            overlayState = JsonObject(mapOf("kind" to JsonPrimitive("winner"))),
            overlayExpiresAtMs = 1700000099000L,
            roundSummary = JsonObject(mapOf("round" to JsonPrimitive(2))),
            activePaperBatches = listOf("Friday Hall", "")
        )
        val encoded = json.encodeToString(dto)
        assertTrue(encoded.contains("\"activePaperBatches\":[\"Friday Hall\",\"\"]"))
        val decoded = json.decodeFromString<CallerStateDto>(encoded)
        assertEquals(dto, decoded)
    }

    @Test
    fun authoritativeSessionStateAndResponses_roundTrip() {
        val state = AuthoritativeSessionStateDto(
            serverNowMs = 1700000000000L,
            stateVersion = 9,
            code = "ABCD",
            libraryId = 5,
            libraryName = "Classic",
            hasFreeSpace = false,
            drawnKeys = listOf("1|one", "2|two"),
            drawnCount = 2,
            roundNumber = 3,
            started = true,
            minDrawsForBingo = 5,
            cardPriceCents = 250,
            maxCardsPerPlayer = 3,
            callerState = CallerStateDto(activePaperBatches = listOf("Batch A"))
        )
        assertEquals(state, json.decodeFromString<AuthoritativeSessionStateDto>(json.encodeToString(state)))

        val drawRes = DrawResponseDto(ok = true, drawnKey = "3|three", serverNowMs = 10L, sessionState = state)
        assertEquals(drawRes, json.decodeFromString<DrawResponseDto>(json.encodeToString(drawRes)))

        val undoRes = UndoResponseDto(ok = true, undoneKey = "2|two", serverNowMs = 11L, sessionState = state)
        assertEquals(undoRes, json.decodeFromString<UndoResponseDto>(json.encodeToString(undoRes)))

        val csRes = CallerStateResponseDto(ok = true, serverNowMs = 12L, sessionState = state)
        assertEquals(csRes, json.decodeFromString<CallerStateResponseDto>(json.encodeToString(csRes)))

        val resolveRes = ResolveClaimResponseDto(ok = true, alreadyClaimed = true, serverNowMs = 13L, sessionState = state)
        assertEquals(resolveRes, json.decodeFromString<ResolveClaimResponseDto>(json.encodeToString(resolveRes)))
    }

    @Test
    fun gameSessionAndLobbyDtos_roundTrip() {
        val session = GameSession(
            id = 10,
            code = "XYZ9",
            libraryId = 4,
            libraryName = "Music",
            hasFreeSpace = true,
            started = true,
            roundNumber = 2,
            stateVersion = 4,
            drawnKeys = listOf("1|a"),
            drawnCount = 1,
            minDrawsForBingo = 4,
            cardPriceCents = 100,
            maxCardsPerPlayer = 2,
            playAlongEnabled = true,
            autoDrawSeconds = 12,
            showQrLobby = false,
            callerState = CallerStateDto(timerActive = true),
            seedCounts = SeedCounts(paper = 10, mobile = 5, total = 15),
            expiresAtMs = 1800000000000L
        )
        assertEquals(session, json.decodeFromString<GameSession>(json.encodeToString(session)))

        val pack = CatalogPackSummary(id = 3, name = "Starter", description = "Fun", itemCount = 30)
        assertEquals(pack, json.decodeFromString<CatalogPackSummary>(json.encodeToString(pack)))

        val ledger = SessionLedger(
            code = "XYZ9",
            started = true,
            drawnKeys = listOf("1|a"),
            drawnCount = 1,
            issuedSeeds = mapOf("123456" to IssuedSeedEntry(source = "paper", issuedAt = "2026-01-01")),
            seedCounts = SeedCounts(paper = 1, mobile = 0, total = 1)
        )
        assertEquals(ledger, json.decodeFromString<SessionLedger>(json.encodeToString(ledger)))

        val hostJoin = HostJoinResult(
            ok = true,
            playerToken = "tok",
            playerId = 99,
            displayName = "Host",
            roundNumber = 1,
            seeds = listOf(111L),
            wonSeeds = listOf(222L)
        )
        assertEquals(hostJoin, json.decodeFromString<HostJoinResult>(json.encodeToString(hostJoin)))

        val claim = ClaimSubmitResult(id = 55L, status = "pending", drawnCountAtClaim = 12, queuePosition = 2)
        assertEquals(claim, json.decodeFromString<ClaimSubmitResult>(json.encodeToString(claim)))
    }

    @Test
    fun roundWinnerLinesText_handlesObjectPrimitiveAndOtherJson() {
        val fromObj = RoundWinner(
            claimId = 1L,
            winningDetail = JsonObject(mapOf("text" to JsonPrimitive("Row 1 (Across)")))
        )
        assertEquals("Row 1 (Across)", fromObj.linesText)

        val fromPrim = RoundWinner(
            claimId = 2L,
            winningDetail = JsonPrimitive("Column 2 (Vertical)")
        )
        assertEquals("Column 2 (Vertical)", fromPrim.linesText)

        val fromArray = RoundWinner(claimId = 3L, winningDetail = JsonArray(emptyList()))
        assertEquals("", fromArray.linesText)

        val fromNull = RoundWinner(claimId = 4L, winningDetail = null)
        assertEquals("", fromNull.linesText)
    }

    @Test
    fun sessionPollResult_roundTripWithNestedModels() {
        val poll = SessionPollResult(
            ok = true,
            serverNowMs = 100L,
            expiresAtMs = 200L,
            stateVersion = 5,
            libraryId = 9,
            libraryName = "Trivia",
            hasFreeSpace = true,
            roundNumber = 2,
            drawnKeys = listOf("5|five"),
            drawnCount = 1,
            minDrawsForBingo = 4,
            started = true,
            showQrLobby = true,
            playAlongEnabled = true,
            autoDrawSeconds = 15,
            callerState = CallerStateDto(activePaperBatches = listOf("VIP")),
            displaySettings = DisplaySettings(showVerifiedCardOnDisplay = true, disqualifyOnFalseBingo = true),
            hostWonSeeds = listOf(123L),
            players = listOf(LobbyPlayer(id = 1, displayName = "Alice", isHost = true, cardCount = 2, joinedAt = "now")),
            pendingClaims = listOf(
                PendingBingoClaim(
                    id = 88L,
                    playerId = 1,
                    displayName = "Alice",
                    status = "pending",
                    drawnCountAtClaim = 10,
                    seeds = listOf(123L),
                    allSeeds = listOf(123L, 456L),
                    wonSeeds = listOf(789L),
                    createdAt = "now"
                )
            ),
            roundWinners = listOf(
                RoundWinner(
                    claimId = 77L,
                    playerId = 2,
                    displayName = "Bob",
                    winningSeed = 456L,
                    cardNumber = 1,
                    winningDetail = JsonObject(mapOf("text" to JsonPrimitive("Main Diagonal (↘)"))),
                    resolvedAt = "later"
                )
            )
        )
        val decoded = json.decodeFromString<SessionPollResult>(json.encodeToString(poll))
        assertEquals(poll, decoded)
        assertNotNull(decoded.displaySettings)
        assertEquals(true, decoded.displaySettings?.showVerifiedCardOnDisplay)
        assertEquals(true, decoded.displaySettings?.disqualifyOnFalseBingo)
        assertEquals("Main Diagonal (↘)", decoded.roundWinners.first().linesText)
    }

    @Test
    fun uiStateDataClasses_holdExpectedValues() {
        val winner = PostBingoWinnerState(
            claimId = 1L,
            playerName = "Sam",
            winningSeed = 42L,
            linesText = "Row 1",
            winningCards = listOf(WinningCardPayload(seed = 42L, linesText = "Row 1", cardNumber = 2))
        )
        assertEquals(1, winner.winningCards.size)
        val summary = RoundSummaryState(roundNumber = 3, winners = listOf(RoundWinner(claimId = 1L)))
        assertEquals(3, summary.roundNumber)
        val pause = PauseStatePayload(paused = true, showOverlay = false)
        assertTrue(pause.paused)
        assertFalse(pause.showOverlay)
    }
}
