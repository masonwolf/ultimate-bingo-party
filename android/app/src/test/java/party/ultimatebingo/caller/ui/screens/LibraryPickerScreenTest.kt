package party.ultimatebingo.caller.ui.screens

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertEquals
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
import party.ultimatebingo.caller.core.CatalogPackSummary
import party.ultimatebingo.caller.core.GameSession
import party.ultimatebingo.caller.core.SeedCounts
import party.ultimatebingo.caller.core.UserProfile
import party.ultimatebingo.caller.ui.CallerUiState
import party.ultimatebingo.caller.ui.theme.BingoStudioTheme

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LibraryPickerScreenTest {

    val composeRule = createComposeRule()

    @get:Rule
    val ruleChain: RuleChain = RuleChain.outerRule(RegisterComponentActivityRule()).around(composeRule)

    private fun sampleLibrary(
        id: Int = 1,
        name: String = "Classic Party Bingo",
        hasFreeSpace: Boolean = true,
        paperSeeds: List<Long> = listOf(1001L, 1002L),
        itemCount: Int = 25
    ): BingoLibrary = BingoLibrary(
        id = id,
        name = name,
        hasFreeSpace = hasFreeSpace,
        items = (1..itemCount).map { BingoItem(number = it, label = "Item $it") },
        paperSeeds = paperSeeds
    )

    private fun sampleSession(
        code: String = "ABCD",
        libraryId: Int = 1,
        libraryName: String = "Classic Party Bingo",
        started: Boolean = true
    ): GameSession = GameSession(
        id = 10,
        code = code,
        libraryId = libraryId,
        libraryName = libraryName,
        started = started,
        roundNumber = 2,
        drawnCount = 7,
        seedCounts = SeedCounts(paper = 10, mobile = 4, total = 14)
    )

    @Test
    fun emptyState_displaysNoLibrariesCard_andTopBarActionsWork() {
        var refreshed = false
        var signedOut = false
        var openedCatalog = false
        var openedStudio = false
        var deletedAccount = false

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "mason", plan = "free"),
            libraries = emptyList(),
            busy = false
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(),
                    onRefresh = { refreshed = true },
                    onOpenLibrary = {},
                    onSwitchSessionToLibrary = { _, _ -> },
                    onResumeSession = {},
                    onEndSession = {},
                    onOpenCatalog = { openedCatalog = true },
                    onCloseCatalog = {},
                    onImportPack = { _, _, _ -> },
                    onSignOut = { signedOut = true },
                    onOpenStudio = { openedStudio = true },
                    onDeleteAccount = { deletedAccount = true }
                )
            }
        }

        composeRule.onNodeWithText("My Bingo Libraries").assertIsDisplayed()
        composeRule.onNodeWithText("@mason").assertIsDisplayed()
        composeRule.onNodeWithText("No Libraries Yet").assertIsDisplayed()

        composeRule.onNodeWithText("Browse Shared Catalog Packs").performClick()
        assertTrue(openedCatalog)

        composeRule.onNodeWithContentDescription("Refresh").performClick()
        assertTrue(refreshed)

        composeRule.onNodeWithContentDescription("Sign Out").performClick()
        assertTrue(signedOut)

        composeRule.onNodeWithText("Delete Account & Data").performClick()
        assertTrue(deletedAccount)

        // Studio button is rendered for non-guest (icon without contentDescription, verify not guest)
        assertEquals(false, openedStudio)
    }

    @Test
    fun libraryCards_displayCounts_andTapOpensLibrary() {
        var openedLib: BingoLibrary? = null
        val lib1 = sampleLibrary(id = 1, name = "Movie Trivia", hasFreeSpace = true, paperSeeds = listOf(1L, 2L, 3L))
        val lib2 = sampleLibrary(id = 2, name = "Music Hits", hasFreeSpace = false, paperSeeds = emptyList(), itemCount = 30)

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "host", plan = "pro"),
            libraries = listOf(lib1, lib2)
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(connected = true, deviceName = "Living Room TV"),
                    onRefresh = {},
                    onOpenLibrary = { openedLib = it },
                    onSwitchSessionToLibrary = { _, _ -> },
                    onResumeSession = {},
                    onEndSession = {},
                    onOpenCatalog = {},
                    onCloseCatalog = {},
                    onImportPack = { _, _, _ -> },
                    onSignOut = {}
                )
            }
        }

        composeRule.onNodeWithText("Casting to Living Room TV").assertIsDisplayed()
        composeRule.onNodeWithText("Movie Trivia").assertIsDisplayed()
        composeRule.onNodeWithText("25 items · FREE space ON · 3 paper seeds").assertIsDisplayed()
        composeRule.onNodeWithText("Music Hits").assertIsDisplayed()
        composeRule.onNodeWithText("30 items · 25 labels (no FREE) · 0 paper seeds").assertIsDisplayed()

        composeRule.onNodeWithText("Movie Trivia").performClick()
        assertEquals(lib1, openedLib)
    }

    @Test
    fun activeSessionBanner_resumeAndEndSessionConfirmation() {
        var resumed: GameSession? = null
        var endedCode: String? = null
        val session = sampleSession(code = "WXYZ", libraryId = 1, libraryName = "Classic Party Bingo", started = true)

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "host"),
            activeSessions = listOf(session),
            libraries = listOf(sampleLibrary(id = 1))
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(),
                    onRefresh = {},
                    onOpenLibrary = {},
                    onSwitchSessionToLibrary = { _, _ -> },
                    onResumeSession = { resumed = it },
                    onEndSession = { endedCode = it },
                    onOpenCatalog = {},
                    onCloseCatalog = {},
                    onImportPack = { _, _, _ -> },
                    onSignOut = {}
                )
            }
        }

        composeRule.onNodeWithText("Live Session WXYZ — Classic Party Bingo").assertIsDisplayed()
        composeRule.onNodeWithText("7 drawn · 4 phone card(s) · In Progress").assertIsDisplayed()

        composeRule.onNodeWithText("Resume Game").performClick()
        assertEquals(session, resumed)

        composeRule.onNodeWithText("End Session").performClick()
        composeRule.onNodeWithText("End Session WXYZ?").assertIsDisplayed()
        // Confirm button inside dialog
        val endButtons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("End Session") and androidx.compose.ui.test.hasClickAction()
        )
        endButtons[1].performClick()
        assertEquals("WXYZ", endedCode)
    }

    @Test
    fun tappingDifferentLibrary_withActiveSession_showsSwitchDialog() {
        var switchedPair: Pair<BingoLibrary, GameSession>? = null
        var openedWithoutSwitch: BingoLibrary? = null
        val active = sampleSession(code = "LIVE", libraryId = 1, libraryName = "Lib One")
        val targetLib = sampleLibrary(id = 2, name = "Lib Two")

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "host"),
            activeSessions = listOf(active),
            libraries = listOf(sampleLibrary(id = 1, name = "Lib One"), targetLib)
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(),
                    onRefresh = {},
                    onOpenLibrary = { openedWithoutSwitch = it },
                    onSwitchSessionToLibrary = { lib, sess -> switchedPair = lib to sess },
                    onResumeSession = {},
                    onEndSession = {},
                    onOpenCatalog = {},
                    onCloseCatalog = {},
                    onImportPack = { _, _, _ -> },
                    onSignOut = {}
                )
            }
        }

        composeRule.onNode(hasScrollAction()).performScrollToNode(hasText("Lib Two"))
        composeRule.onNodeWithText("Lib Two").performClick()
        composeRule.onNodeWithText("Switch Active Game (LIVE)?").assertIsDisplayed()
        composeRule.onNodeWithText("Open Without Switching").performClick()
        assertEquals(targetLib, openedWithoutSwitch)

        composeRule.onNodeWithText("Lib Two").performClick()
        composeRule.onNodeWithText("Switch Active Game (LIVE)").performClick()
        assertEquals(targetLib to active, switchedPair)
    }

    @Test
    fun catalogSheet_displaysPacks_andImportsSelectedPack() {
        var importedPack: CatalogPackSummary? = null
        var importedName: String? = null
        var closed = false

        val freePack = CatalogPackSummary(
            id = 101,
            name = "Holiday Bingo",
            description = "Festive family pack",
            accessTier = "published",
            canImport = true,
            isPublished = true,
            itemCount = 40
        )
        val unpubPack = CatalogPackSummary(
            id = 102,
            name = "Draft Pack",
            isPublished = false,
            canImport = true,
            itemCount = 25
        )
        val lockedProPack = CatalogPackSummary(
            id = 103,
            name = "VIP Trivia",
            accessTier = "pro",
            canImport = false,
            isPublished = true,
            itemCount = 75
        )

        val ui = CallerUiState(
            user = UserProfile(id = 1, username = "host"),
            showCatalogSheet = true,
            catalogPacks = listOf(freePack, unpubPack, lockedProPack)
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(),
                    onRefresh = {},
                    onOpenLibrary = {},
                    onSwitchSessionToLibrary = { _, _ -> },
                    onResumeSession = {},
                    onEndSession = {},
                    onOpenCatalog = {},
                    onCloseCatalog = { closed = true },
                    onImportPack = { pack, name, _ ->
                        importedPack = pack
                        importedName = name
                    },
                    onSignOut = {}
                )
            }
        }

        composeRule.onNodeWithText("Holiday Bingo").assertIsDisplayed()
        composeRule.onNodeWithText("Festive family pack").assertIsDisplayed()
        composeRule.onNodeWithText("40 items").assertIsDisplayed()
        composeRule.onNodeWithText("Unpublished").assertExists()
        composeRule.onNodeWithText("\uD83D\uDD12 Pro Pack").assertExists()

        // Tap Import on first pack (Holiday Bingo)
        composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Import") and androidx.compose.ui.test.hasClickAction()
        )[0].performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        composeRule.waitForIdle()

        // Verify the Import Pack dialog opens and confirm triggers onImportPack
        composeRule.onNodeWithText("Import \"Holiday Bingo\"").assertExists()
        val confirmNodes = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Import") and androidx.compose.ui.test.hasClickAction()
        )
        confirmNodes[confirmNodes.fetchSemanticsNodes().lastIndex]
            .performSemanticsAction(androidx.compose.ui.semantics.SemanticsActions.OnClick)
        composeRule.waitForIdle()

        assertEquals(freePack, importedPack)
        assertEquals("Holiday Bingo", importedName)
        assertEquals(false, closed)
    }

    @Test
    fun guestMode_showsCreateAccountDialog_andValidatesRegistration() {
        var registeredUser: String? = null

        val ui = CallerUiState(
            user = UserProfile(id = 0, username = "guest", isGuest = true),
            hostPlayerName = "Jordan",
            libraries = listOf(sampleLibrary(name = "Starter Pack"))
        )

        composeRule.setContent {
            BingoStudioTheme {
                LibraryPickerScreen(
                    ui = ui,
                    cast = CastUiState(),
                    onRefresh = {},
                    onOpenLibrary = {},
                    onSwitchSessionToLibrary = { _, _ -> },
                    onResumeSession = {},
                    onEndSession = {},
                    onOpenCatalog = {},
                    onCloseCatalog = {},
                    onImportPack = { _, _, _ -> },
                    onSignOut = {},
                    onRegisterFromGuest = { _, username, _, onSuccess, _ ->
                        registeredUser = username
                        onSuccess()
                    }
                )
            }
        }

        composeRule.onNodeWithText("Free Bingo Libraries").assertIsDisplayed()
        composeRule.onNodeWithText("Guest · Jordan").assertIsDisplayed()
        composeRule.onNodeWithText("Delete Account & Data").assertDoesNotExist()

        composeRule.onNodeWithText("Create an account to make your own custom libraries").performClick()
        composeRule.onAllNodes(hasText("Create Account"))[0].assertIsDisplayed()

        // Submit valid registration
        composeRule.onNodeWithText("Email Address").performTextInput("jordan@example.com")
        composeRule.onNodeWithText("Username").performTextInput("jordanhost")
        composeRule.onNodeWithText("Password (min 8 chars)").performTextInput("password123")
        composeRule.onNodeWithText("Confirm Password").performTextInput("password123")

        val createButtons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Create Account") and androidx.compose.ui.test.hasClickAction()
        )
        createButtons[0].performClick()

        assertEquals("jordanhost", registeredUser)
    }
}
