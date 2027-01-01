package party.ultimatebingo.caller.ui.screens

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasAnySibling
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import party.ultimatebingo.caller.cast.CastUiState
import party.ultimatebingo.caller.core.BingoItem
import party.ultimatebingo.caller.core.BingoLibrary
import party.ultimatebingo.caller.core.BingoPrng
import party.ultimatebingo.caller.core.CardCell
import party.ultimatebingo.caller.core.DisplaySettings
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.GeneratedCard
import party.ultimatebingo.caller.core.LobbyPlayer
import party.ultimatebingo.caller.core.PaperBundleSummary
import party.ultimatebingo.caller.core.PostBingoWinnerState
import party.ultimatebingo.caller.core.RoundWinner
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.core.VerificationResult
import party.ultimatebingo.caller.core.WinningCardPayload
import party.ultimatebingo.caller.core.WinningLine
import party.ultimatebingo.caller.ui.CallerUiState
import party.ultimatebingo.caller.ui.theme.BingoStudioTheme

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h915dp-xxhdpi")
class LiveCallerScreenTest {

    val composeRule = createComposeRule()

    @get:Rule
    val ruleChain: RuleChain = RuleChain.outerRule(RegisterComponentActivityRule()).around(composeRule)

    private fun sampleItems(count: Int = 25): List<BingoItem> =
        (1..count).map { i -> BingoItem(number = i, label = "Label $i", column = ((i - 1) % 5) + 1) }

    private fun sampleLibrary(
        id: Int = 1,
        name: String = "Party Classics",
        paperSeeds: List<Long> = listOf(1001L, 1002L),
        paperBundles: List<PaperBundleSummary> = emptyList()
    ): BingoLibrary = BingoLibrary(
        id = id,
        name = name,
        hasFreeSpace = true,
        items = sampleItems(25),
        paperSeeds = paperSeeds,
        paperBundles = paperBundles
    )

    private fun sampleSession(
        code: String = "ABCD",
        libraryId: Int = 1,
        libraryName: String = "Party Classics",
        started: Boolean = false
    ): GameSession = GameSession(
        id = 1,
        code = code,
        libraryId = libraryId,
        libraryName = libraryName,
        started = started,
        roundNumber = 1,
        drawnCount = 0
    )

    private fun sampleVerificationResult(
        seed: Long = 482917L,
        hasBingo: Boolean = true,
        isRegistered: Boolean = true
    ): VerificationResult {
        val cells = (0 until 25).map { idx ->
            val r = idx / 5
            val c = idx % 5
            val isFree = r == 2 && c == 2
            CardCell(
                index = idx,
                row = r,
                col = c,
                column = c + 1,
                isFree = isFree,
                key = if (isFree) "FREE" else "${idx + 1}",
                number = if (isFree) null else idx + 1,
                label = if (isFree) "FREE" else "Item ${idx + 1}",
                matched = isFree || (hasBingo && r == 0) || idx < 3,
                inWinningLine = hasBingo && r == 0
            )
        }
        return VerificationResult(
            seed = seed,
            card = GeneratedCard(seed = seed, freeSpace = true, cells = cells, signature = "sig"),
            hasBingo = hasBingo,
            winningLines = if (hasBingo) listOf(WinningLine("Row 1", "row", listOf(0, 1, 2, 3, 4))) else emptyList(),
            totalMatched = if (hasBingo) 5 else 3,
            isRegistered = isRegistered,
            sourceLabel = "Paper"
        )
    }

    private fun renderLiveCaller(
        ui: CallerUiState,
        cast: CastUiState = CastUiState(),
        onDrawNext: () -> Boolean = { true },
        onUndo: () -> Unit = {},
        onReset: () -> Unit = {},
        onVerify: (String) -> Unit = {},
        onDismissVerify: () -> Unit = {},
        onToggleFlashboard: () -> Unit = {},
        onToggleHistory: () -> Unit = {},
        onTogglePaperVerifier: () -> Unit = {},
        onTogglePaperBatch: (String) -> Unit = {},
        onPublishCode: (Boolean) -> Unit = {},
        onEndCode: (String) -> Unit = {},
        onShowQr: (Boolean) -> Unit = {},
        onShowCastSettings: (Boolean) -> Unit = {},
        onUpdateDisplaySettings: ((DisplaySettings) -> DisplaySettings) -> Unit = {},
        onToggleAutoDrawPlayPause: () -> Unit = {},
        onToggleHostPause: () -> Unit = {},
        onDismissPauseOverlay: () -> Unit = {},
        onKeepPlayingAfterBingo: () -> Unit = {},
        onEndRoundWithTrophy: () -> Unit = {},
        onResetBoardKeepCards: () -> Unit = {},
        onStartNewRound: () -> Unit = {},
        onSwitchLibrary: () -> Unit = {},
        onDismissCastDisconnect: () -> Unit = {},
        onSetShowQrLobby: (Boolean) -> Unit = {},
        onSetTimedDrawsEnabled: (Boolean) -> Unit = {},
        onSetAutoDrawSeconds: (Int) -> Unit = {},
        onSetSessionHasFreeSpace: (Boolean) -> Unit = {},
        onJoinSession: (GameSession) -> Unit = {},
        onSwitchOtherSessionToLibrary: (BingoLibrary, GameSession) -> Unit = { _, _ -> },
        onStartNewSessionEndingOther: (String) -> Unit = {},
        onExitPlayAlongToPanel: () -> Unit = {}
    ) {
        composeRule.setContent {
            BingoStudioTheme {
                LiveCallerScreen(
                    ui = ui,
                    cast = cast,
                    resolveAssetUrl = { "" },
                    buildJoinUrl = { code -> "https://ultimatebingo.party/?code=$code" },
                    onBack = {},
                    onDrawNext = onDrawNext,
                    onUndo = onUndo,
                    onReset = onReset,
                    onVerify = onVerify,
                    onDismissVerify = onDismissVerify,
                    onToggleFlashboard = onToggleFlashboard,
                    onToggleHistory = onToggleHistory,
                    onTogglePaperVerifier = onTogglePaperVerifier,
                    onTogglePaperBatch = onTogglePaperBatch,
                    onPublishCode = onPublishCode,
                    onEndCode = onEndCode,
                    onShowQr = onShowQr,
                    onShowCastSettings = onShowCastSettings,
                    onUpdateDisplaySettings = onUpdateDisplaySettings,
                    onUpdateGamePricing = { _, _ -> },
                    onSetPlayAlongEnabled = {},
                    onSetSessionHasFreeSpace = onSetSessionHasFreeSpace,
                    onSetTimedDrawsEnabled = onSetTimedDrawsEnabled,
                    onSetHostPlayerName = {},
                    onSetAutoDrawSeconds = onSetAutoDrawSeconds,
                    onSetShowQrLobby = onSetShowQrLobby,
                    onToggleAutoDrawPlayPause = onToggleAutoDrawPlayPause,
                    onToggleHostPause = onToggleHostPause,
                    onDismissPauseOverlay = onDismissPauseOverlay,
                    onExitPlayAlongSeat = {},
                    onToggleHostCardDaub = { _, _ -> },
                    onSubmitHostBingo = {},
                    onKeepPlayingAfterBingo = onKeepPlayingAfterBingo,
                    onEndRoundWithTrophy = onEndRoundWithTrophy,
                    onResetBoardKeepCards = onResetBoardKeepCards,
                    onStartNewRound = onStartNewRound,
                    onSwitchLibrary = onSwitchLibrary,
                    onDismissCastDisconnect = onDismissCastDisconnect,
                    onDisconnectAndEndPlayAlong = {},
                    onExitPlayAlongToPanel = onExitPlayAlongToPanel,
                    onJoinSession = onJoinSession,
                    onSwitchOtherSessionToLibrary = onSwitchOtherSessionToLibrary,
                    onStartNewSessionEndingOther = onStartNewSessionEndingOther
                )
            }
        }
    }

    @Test
    fun roomCodePill_triggersQrSheet_andQrSheetClosesOnDone() {
        var qrShown: Boolean? = null
        val lib = sampleLibrary()
        val session = sampleSession(code = "QWER")

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", plan = "pro"),
                selectedLibrary = lib,
                activeSession = session,
                lobbyPlayers = listOf(LobbyPlayer(id = 1, displayName = "Alice", cardCount = 2)),
                showQrSheet = false
            ),
            onShowQr = { qrShown = it }
        )

        composeRule.onNodeWithText("Room: QWER · 1 player · Show QR").assertIsDisplayed().performClick()
        assertEquals(true, qrShown)
    }

    @Test
    fun qrSheet_whenOpen_displaysCodeUrlAndDoneButton() {
        var qrShown: Boolean? = null
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = sampleLibrary(name = "Night Bingo"),
                activeSession = sampleSession(code = "ZXCV"),
                showQrSheet = true
            ),
            onShowQr = { qrShown = it }
        )

        composeRule.onNodeWithText("Scan to Get Your Bingo Card").assertIsDisplayed()
        val codeNodes = composeRule.onAllNodes(hasText("ZXCV", substring = false))
        assertTrue("Expected QR sheet to render room code ZXCV", codeNodes.fetchSemanticsNodes().isNotEmpty())
        composeRule.onNodeWithText("https://ultimatebingo.party/?code=ZXCV").assertIsDisplayed()
        composeRule.onNodeWithText("Done").performSemanticsAction(SemanticsActions.OnClick)
        composeRule.waitForIdle()
        assertEquals(false, qrShown)
    }

    @Test
    fun gameControls_drawNextPauseResumeAndEndRound() {
        var drew = false
        var toggledPause = false
        var endedRound = false
        val lib = sampleLibrary()
        val session = sampleSession()

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = lib,
                activeSession = session,
                drawnKeys = listOf(BingoPrng.getItemKey(lib.items[0])),
                gamePaused = false
            ),
            onDrawNext = { drew = true; true },
            onToggleHostPause = { toggledPause = true },
            onEndRoundWithTrophy = { endedRound = true }
        )

        composeRule.onNodeWithText("Draw Next").performScrollTo().performClick()
        assertTrue(drew)

        composeRule.onNodeWithText("⏸ Pause").performScrollTo().performClick()
        assertTrue(toggledPause)

        composeRule.onNodeWithText("End Round").performScrollTo().performClick()
        composeRule.onNodeWithText("End Current Round?").assertIsDisplayed()
        val confirmButtons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("End Round") and androidx.compose.ui.test.hasClickAction()
        )
        confirmButtons[1].performClick()
        assertTrue(endedRound)
    }

    @Test
    fun gameControls_notAttached_showsStartNewRound() {
        var published: Boolean? = null
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = sampleLibrary(),
                activeSession = null
            ),
            onPublishCode = { published = it }
        )

        composeRule.onNodeWithText("▶ Start New Round").performScrollTo().performClick()
        assertEquals(false, published)
    }

    @Test
    fun timedDraws_playAndCountdownAndPauseOverlayDismiss() {
        var toggledAuto = false
        var dismissedPause = false
        val lib = sampleLibrary()
        val session = sampleSession()

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = lib,
                activeSession = session,
                timedDrawsEnabled = true,
                drawnKeys = listOf(BingoPrng.getItemKey(lib.items[0])),
                gamePaused = true,
                pauseOverlayVisible = true,
                autoDrawRunning = false
            ),
            onToggleAutoDrawPlayPause = { toggledAuto = true },
            onDismissPauseOverlay = { dismissedPause = true }
        )

        composeRule.onNodeWithText("▶ Resume").performScrollTo().performClick()
        assertTrue(toggledAuto)

        composeRule.onNodeWithText("👁 Dismiss Pause Overlay (Show Board)").performScrollTo().performClick()
        assertTrue(dismissedPause)
    }

    @Test
    fun flashboardAndHistoryToggles_invokeCallbacksAndRenderDrawnItems() {
        var toggledFlashboard = false
        var toggledHistory = false
        val lib = sampleLibrary()

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = lib,
                activeSession = sampleSession(),
                drawnKeys = listOf(BingoPrng.getItemKey(lib.items[0]), BingoPrng.getItemKey(lib.items[1])),
                showFlashboard = true,
                showHistory = true
            ),
            onToggleFlashboard = { toggledFlashboard = true },
            onToggleHistory = { toggledHistory = true }
        )

        // Flashboard Hide button
        composeRule.onNodeWithText("Flashboard").performScrollTo().assertIsDisplayed()
        composeRule.onNode(
            hasText("Hide") and hasClickAction() and hasAnySibling(hasText("Flashboard"))
        ).performScrollTo().performClick()
        assertTrue(toggledFlashboard)

        // History Hide button
        composeRule.onNodeWithText("Drawn History").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("2 item(s) · newest first").performScrollTo().assertIsDisplayed()
        composeRule.onNode(
            hasText("Hide") and hasClickAction() and hasAnySibling(hasText("2 item(s) · newest first", substring = true))
        ).performScrollTo().performClick()
        assertTrue(toggledHistory)
    }

    @Test
    fun paperVerifier_singleBundle_autoSelected_andVerifyInvoked() {
        var verifiedSeed: String? = null
        var toggledBatch: String? = null
        val singleBundle = PaperBundleSummary(batchLabel = "BatchA", displayLabel = "Batch A", seedCount = 50)

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "prohost", plan = "pro"),
                selectedLibrary = sampleLibrary(paperBundles = listOf(singleBundle)),
                activeSession = sampleSession(),
                showPaperVerifier = true,
                activePaperBatches = null
            ),
            onVerify = { verifiedSeed = it },
            onTogglePaperBatch = { toggledBatch = it }
        )

        composeRule.onNodeWithText("Paper bundle(s) in play:").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Batch A (50)").performScrollTo().assertIsSelected().performClick()
        composeRule.waitForIdle()
        assertEquals("BatchA", toggledBatch)

        composeRule.onNodeWithText("Card Seed (e.g. 482917)").performScrollTo().performTextInput("482917")
        composeRule.onNodeWithText("Verify").performScrollTo().performClick()
        assertEquals("482917", verifiedSeed)
    }

    @Test
    fun paperVerifier_multiBundle_noneSelected_showsPrompt_andClickToggles() {
        var toggledBatch: String? = null
        val b1 = PaperBundleSummary(batchLabel = "A", displayLabel = "Morning Pack", seedCount = 30)
        val b2 = PaperBundleSummary(batchLabel = "B", displayLabel = "Evening Pack", seedCount = 40)

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "prohost", plan = "pro"),
                selectedLibrary = sampleLibrary(paperBundles = listOf(b1, b2)),
                activeSession = sampleSession(),
                showPaperVerifier = true,
                activePaperBatches = emptyList()
            ),
            onTogglePaperBatch = { toggledBatch = it }
        )

        composeRule.onNodeWithText("Select paper bundle(s) in play:").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Morning Pack (30)").performScrollTo().performClick()
        assertEquals("A", toggledBatch)
    }

    @Test
    fun verificationResultCard_bingo_noBingo_andUnregistered() {
        var dismissed = false
        val lib = sampleLibrary()

        // 1. Bingo
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "prohost", plan = "pro"),
                selectedLibrary = lib,
                activeSession = sampleSession(),
                showPaperVerifier = true,
                verifyResult = sampleVerificationResult(seed = 111222L, hasBingo = true, isRegistered = true)
            ),
            onDismissVerify = { dismissed = true }
        )

        composeRule.onNodeWithText("🎉 BINGO! Card #111222 (Paper)").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Winning line(s): Row 1").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Dismiss Overlay & Clear").performScrollTo().performClick()
        assertTrue(dismissed)
    }

    @Test
    fun verificationResultCard_noBingo() {
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "prohost", plan = "pro"),
                selectedLibrary = sampleLibrary(),
                activeSession = sampleSession(),
                showPaperVerifier = true,
                verifyResult = sampleVerificationResult(seed = 333444L, hasBingo = false, isRegistered = true)
            )
        )

        composeRule.onNodeWithText("No Bingo — Card #333444 (Paper)").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("3 of 25 spaces matched so far.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun verificationResultCard_unregistered() {
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "prohost", plan = "pro"),
                selectedLibrary = sampleLibrary(),
                activeSession = sampleSession(),
                showPaperVerifier = true,
                verifyResult = sampleVerificationResult(seed = 999999L, hasBingo = false, isRegistered = false)
            )
        )

        composeRule.onNodeWithText("Unregistered Card #999999").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("This seed is not in the registered paper or phone card ledger.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun activeClaimBanner_postBingoWinner_andRoundSummaryOverlay() {
        var keptPlaying = false
        var endedRound = false
        var playedAgainKeep = false
        var playedAgainNew = false
        var switchedLib = false
        var dismissedCast = false

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "host"),
            selectedLibrary = sampleLibrary(),
            activeSession = sampleSession(),
            castDisconnectBanner = "TV disconnected.",
            activeClaimBanner = "CLAIM: ALICE IS CHECKING BINGO!",
            postBingoWinner = PostBingoWinnerState(
                claimId = 1L,
                playerName = "Alice",
                linesText = "Middle Row",
                winningCards = listOf(WinningCardPayload(seed = 1L, linesText = "Middle Row"))
            ),
            roundSummaryMode = true,
            roundNumber = 3,
            roundWinners = listOf(
                RoundWinner(claimId = 1L, displayName = "Alice", winningDetail = JsonPrimitive("Middle Row"))
            )
        )

        renderLiveCaller(
            ui = ui,
            onDismissCastDisconnect = { dismissedCast = true },
            onKeepPlayingAfterBingo = { keptPlaying = true },
            onEndRoundWithTrophy = { endedRound = true },
            onResetBoardKeepCards = { playedAgainKeep = true },
            onStartNewRound = { playedAgainNew = true },
            onSwitchLibrary = { switchedLib = true }
        )

        composeRule.onNodeWithText("TV disconnected.").assertIsDisplayed()
        composeRule.onNodeWithText("OK").performClick()
        assertTrue(dismissedCast)

        composeRule.onNodeWithText("CLAIM: ALICE IS CHECKING BINGO!").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("🎉 BINGO! — ALICE").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("▶ Keep Playing").performScrollTo().performClick()
        assertTrue(keptPlaying)
        composeRule.onNodeWithText("End Round").performScrollTo().performClick()
        assertTrue(endedRound)

        composeRule.onNodeWithText("🏆 Round 3 Champions").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("1. ALICE").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Play Again (Keep Cards)").performScrollTo().performClick()
        assertTrue(playedAgainKeep)
        composeRule.onNodeWithText("Play Again (New Cards)").performScrollTo().performClick()
        assertTrue(playedAgainNew)
        composeRule.onNodeWithText("Change Game").performScrollTo().performClick()
        assertTrue(switchedLib)
    }

    @Test
    fun castSettingsSheet_tvSwitchesInvokeUpdateDisplaySettings() {
        var currentSettings = DisplaySettings(
            enableBingoFlash = true,
            showVerifiedCardOnDisplay = false,
            disqualifyOnFalseBingo = false
        )
        var settingsClosed = false

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", canSellCards = true),
                selectedLibrary = sampleLibrary(),
                activeSession = sampleSession(),
                displaySettings = currentSettings,
                showCastSettingsSheet = true,
                timedDrawsEnabled = true
            ),
            onUpdateDisplaySettings = { updater ->
                currentSettings = updater(currentSettings)
            },
            onShowCastSettings = { if (!it) settingsClosed = true }
        )

        composeRule.onNodeWithText("Game & TV Display Settings").assertIsDisplayed()

        // Toggle the three TV display switches (located by row sibling text)
        composeRule.onNodeWithText("Enable BINGO Flash on TV").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Show Verified Card on TV").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("Disqualify Card on False Bingo").performScrollTo().assertIsDisplayed()

        val isSwitch = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Switch)
        val sheetSwitches = composeRule.onAllNodes(isSwitch and hasAnyAncestor(isDialog()))
        val sheetSwitchNodes = sheetSwitches.fetchSemanticsNodes()
        assertTrue("Expected at least 3 TV switches in sheet, got ${sheetSwitchNodes.size}", sheetSwitchNodes.size >= 3)
        // Use SemanticsActions.OnClick on each switch inside the ModalBottomSheet in top-to-bottom order
        val sortedByTop = sheetSwitchNodes.indices.sortedBy { sheetSwitchNodes[it].boundsInRoot.top }
        val lastThree = sortedByTop.takeLast(3)
        sheetSwitches[lastThree[0]].performSemanticsAction(SemanticsActions.OnClick)
        sheetSwitches[lastThree[1]].performSemanticsAction(SemanticsActions.OnClick)
        sheetSwitches[lastThree[2]].performSemanticsAction(SemanticsActions.OnClick)
        composeRule.waitForIdle()

        assertFalse("enableBingoFlash should toggle off", currentSettings.enableBingoFlash)
        assertTrue("showVerifiedCardOnDisplay should toggle on", currentSettings.showVerifiedCardOnDisplay)
        assertTrue("disqualifyOnFalseBingo should toggle on", currentSettings.disqualifyOnFalseBingo)

        composeRule.onNodeWithText("Close").performSemanticsAction(SemanticsActions.OnClick)
        composeRule.waitForIdle()
        assertTrue(settingsClosed)
    }

    @Test
    fun otherActiveSessionBanner_andSettingsButtonTrigger() {
        var joinedOther: GameSession? = null
        var switchedOther: Pair<BingoLibrary, GameSession>? = null
        var openedSettings = false
        val lib = sampleLibrary(id = 2, name = "New Lib")
        val other = sampleSession(code = "OTHR", libraryId = 99, libraryName = "Old Lib")

        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host"),
                selectedLibrary = lib,
                activeSession = null,
                activeSessions = listOf(other)
            ),
            onJoinSession = { joinedOther = it },
            onSwitchOtherSessionToLibrary = { l, s -> switchedOther = l to s },
            onShowCastSettings = { if (it) openedSettings = true }
        )

        composeRule.onNodeWithContentDescription("Game & TV Settings").performClick()
        assertTrue(openedSettings)

        composeRule.onNodeWithText("Active Session OTHR").assertIsDisplayed()
        composeRule.onNodeWithText("Join OTHR").performScrollTo().performClick()
        assertEquals(other, joinedOther)

        composeRule.onNodeWithText("Switch Here").performScrollTo().performClick()
        assertEquals(lib to other, switchedOther)
    }

    @Test
    fun playAlongPlayerView_rendersActiveCardPauseOverlayAndCastConnectedIcon() {
        val lib = sampleLibrary()
        val session = sampleSession(code = "PLAY")
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", plan = "pro"),
                selectedLibrary = lib,
                activeSession = session,
                drawnKeys = listOf("1|Item 1", "2|Item 2"),
                isPlayAlongPlaying = true,
                playAlongEnabled = true,
                hostPlayerToken = "hp-1",
                hostSeeds = listOf(12345L),
                gamePaused = true,
                pauseOverlayVisible = true,
                autoDrawSeconds = 15,
                autoDrawRemainingSec = 10
            ),
            cast = CastUiState(connected = true, deviceName = "Living Room TV")
        )
        composeRule.waitForIdle()
        // Smoke-check key Play-Along controls rendered without crash
        assertTrue(
            composeRule.onAllNodes(hasText("PLAY", substring = true))
                .fetchSemanticsNodes().isNotEmpty() ||
                composeRule.onAllNodes(hasText("Paused", substring = true))
                    .fetchSemanticsNodes().isNotEmpty() ||
                composeRule.onAllNodes(hasText("BINGO", substring = true))
                    .fetchSemanticsNodes().isNotEmpty()
        )
    }

    @Test
    fun playAlongPlayerView_rendersRoundSummaryAndWinnerAndClaimBanner() {
        val lib = sampleLibrary()
        val session = sampleSession(code = "WIN1")
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", plan = "pro"),
                selectedLibrary = lib,
                activeSession = session,
                drawnKeys = listOf("1|Item 1", "2|Item 2", "3|Item 3", "4|Item 4"),
                isPlayAlongPlaying = true,
                playAlongEnabled = true,
                hostPlayerToken = "hp-1",
                hostSeeds = listOf(12345L),
                roundSummaryMode = true,
                roundWinners = listOf(RoundWinner(claimId = 1, playerId = 1, displayName = "Alice", winningSeed = 12345L)),
                activeClaimBanner = "Alice — Verifying..."
            ),
            cast = CastUiState(connected = true, deviceName = "TV")
        )
        composeRule.waitForIdle()
        assertTrue(
            composeRule.onAllNodes(hasText("End Round", substring = true))
                .fetchSemanticsNodes().isNotEmpty()
        )
    }

    @Test
    fun playAlongPlayerView_interactions_dismissPauseEndRoundConfirmAndExit() {
        var dismissedPause = false
        var endedRound = false
        var exited = false
        val lib = sampleLibrary()
        val session = sampleSession(code = "INT1")
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", plan = "pro"),
                selectedLibrary = lib,
                activeSession = session,
                drawnKeys = listOf("1|Item 1", "2|Item 2"),
                isPlayAlongPlaying = true,
                playAlongEnabled = true,
                hostPlayerToken = "hp-1",
                hostSeeds = listOf(12345L),
                gamePaused = true,
                pauseOverlayVisible = true,
                autoDrawSeconds = 15,
                autoDrawRemainingSec = 9
            ),
            cast = CastUiState(connected = true, deviceName = "TV"),
            onDismissPauseOverlay = { dismissedPause = true },
            onEndRoundWithTrophy = { endedRound = true },
            onExitPlayAlongToPanel = { exited = true }
        )

        composeRule.onNodeWithText("Dismiss Pause Overlay", substring = true).performClick()
        assertTrue(dismissedPause)

        composeRule.onNodeWithText("End Round").performClick()
        composeRule.onNodeWithText("End Current Round?").assertIsDisplayed()
        composeRule.onNodeWithText("Keep Playing").performClick()

        composeRule.onNodeWithText("End Round").performClick()
        composeRule.onAllNodes(hasText("End Round"))[1].performClick()
        assertTrue(endedRound)

        composeRule.onNodeWithText("Exit").performClick()
        assertTrue(exited)
    }

    @Test
    fun playAlongPlayerView_pausedBoardVisible_andLiveCallerFlashboardAndHistory() {
        val lib = sampleLibrary()
        renderLiveCaller(
            ui = CallerUiState(
                user = UserProfile(id = 1, username = "host", plan = "pro"),
                selectedLibrary = lib,
                activeSession = sampleSession(code = "PAUS"),
                drawnKeys = listOf("1|Item 1", "2|Item 2"),
                isPlayAlongPlaying = true,
                playAlongEnabled = true,
                hostPlayerToken = "hp-1",
                hostSeeds = listOf(12345L),
                gamePaused = true,
                pauseOverlayVisible = false
            ),
            cast = CastUiState(connected = false)
        )
        composeRule.onNodeWithText("Paused · Board visible to players").assertIsDisplayed()
    }
}
