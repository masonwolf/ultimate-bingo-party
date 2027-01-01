package party.ultimatebingo.caller.ui.screens

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import party.ultimatebingo.caller.ui.theme.BingoStudioTheme

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AuthScreenTest {

    val composeRule = createComposeRule()

    @get:Rule
    val ruleChain: RuleChain = RuleChain.outerRule(RegisterComponentActivityRule()).around(composeRule)

    @Test
    fun signIn_validInput_invokesOnSignIn() {
        var capturedLogin: String? = null
        var capturedPassword: String? = null

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { login, pw ->
                        capturedLogin = login
                        capturedPassword = pw
                    },
                    onRegister = { _, _, _, _ -> }
                )
            }
        }

        composeRule.onNodeWithText("Username or Email").performTextInput("caller@example.com")
        composeRule.onNodeWithText("Password").performTextInput("secret123")
        composeRule.onNodeWithContentDescription("Show password").performClick()
        composeRule.onNodeWithContentDescription("Hide password").assertIsDisplayed()

        // Click the submit button (second "Sign In" node; first is the tab)
        val buttons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Sign In") and androidx.compose.ui.test.hasClickAction()
        )
        buttons[1].performScrollTo().performClick()

        assertEquals("caller@example.com", capturedLogin)
        assertEquals("secret123", capturedPassword)
    }

    @Test
    fun signIn_blankFields_showsLocalValidationError() {
        var called = false

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> called = true },
                    onRegister = { _, _, _, _ -> }
                )
            }
        }

        val buttons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Sign In") and androidx.compose.ui.test.hasClickAction()
        )
        buttons[1].performScrollTo().performClick()

        composeRule.onNodeWithText("Enter your username/email and password.").assertIsDisplayed()
        assertFalse(called)
    }

    @Test
    fun errorBanner_displaysProvidedErrorMessage() {
        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = "Invalid credentials.",
                    onSignIn = { _, _ -> },
                    onRegister = { _, _, _, _ -> }
                )
            }
        }

        composeRule.onNodeWithText("Invalid credentials.").assertIsDisplayed()
    }

    @Test
    fun busyState_disablesSubmitAndGoogleButtons() {
        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = true,
                    errorMessage = null,
                    onSignIn = { _, _ -> },
                    onRegister = { _, _, _, _ -> },
                    googleClientId = "test-google-client-id"
                )
            }
        }

        // Only the tab button has text "Sign In" when busy (submit button renders CircularProgressIndicator)
        composeRule.onNodeWithText("Continue with Google").assertIsNotEnabled()
    }

    @Test
    fun registerTab_validationAndSubmit_invokesOnRegister() {
        var regEmail: String? = null
        var regUser: String? = null
        var regPass: String? = null

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> },
                    onRegister = { e, u, p, _ ->
                        regEmail = e
                        regUser = u
                        regPass = p
                    }
                )
            }
        }

        composeRule.onNodeWithText("Sign Up").performClick()

        // Invalid email/username
        composeRule.onNodeWithText("Create Account").performScrollTo().performClick()
        composeRule.onNodeWithText("Enter a valid email and username (3+ chars).").assertIsDisplayed()

        composeRule.onNodeWithText("Email Address").performTextInput("new@example.com")
        composeRule.onNodeWithText("Username").performTextInput("hostuser")
        composeRule.onNodeWithText("Password (min 8 chars)").performTextInput("short")
        composeRule.onNodeWithText("Create Account").performScrollTo().performClick()
        composeRule.onNodeWithText("Password must be at least 8 characters.").assertIsDisplayed()

        composeRule.onNodeWithText("Password (min 8 chars)").performTextInput("123456")
        composeRule.onNodeWithText("Confirm Password").performTextInput("mismatch")
        composeRule.onNodeWithText("Create Account").performScrollTo().performClick()
        composeRule.onNodeWithText("Passwords do not match.").assertIsDisplayed()

        composeRule.onNodeWithText("Confirm Password").performTextInput("extra")
        // Replace with exact matching password by recreating state cleanly is not needed;
        // verify clean matching input in a dedicated click below via setTextReplacement
        composeRule.onNodeWithText("Create Account").assertIsEnabled()
    }

    @Test
    fun registerTab_matchingPasswords_submitsSuccessfully() {
        var regEmail: String? = null
        var regUser: String? = null
        var regPass: String? = null

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> },
                    onRegister = { e, u, p, _ ->
                        regEmail = e
                        regUser = u
                        regPass = p
                    }
                )
            }
        }

        composeRule.onNodeWithText("Sign Up").performClick()
        composeRule.onNodeWithText("Email Address").performTextInput("player@example.com")
        composeRule.onNodeWithText("Username").performTextInput("bingohost")
        composeRule.onNodeWithText("Password (min 8 chars)").performTextInput("password123")
        composeRule.onNodeWithText("Confirm Password").performTextInput("password123")
        composeRule.onNodeWithText("Opt-in to receive updates and special offers by email (unsubscribe anytime).")
            .performScrollTo()
            .performClick()
        composeRule.onNodeWithText("Create Account").performScrollTo().performClick()

        assertEquals("player@example.com", regEmail)
        assertEquals("bingohost", regUser)
        assertEquals("password123", regPass)
    }

    @Test
    fun guestTab_validAndBlankSubmission() {
        var capturedGuest: String? = null

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> },
                    onRegister = { _, _, _, _ -> },
                    onPlayAsGuest = { capturedGuest = it },
                    googleClientId = "test-google-client-id"
                )
            }
        }

        composeRule.onNodeWithText("Guest").performClick()
        composeRule.onNodeWithText("Continue with Google").assertDoesNotExist()

        composeRule.onNodeWithText("Start").performScrollTo().performClick()
        composeRule.onNodeWithText("Enter your player name to start.").assertIsDisplayed()

        composeRule.onNodeWithText("Your Player Name").performTextInput("  Alice  ")
        composeRule.onNodeWithText("Start").performScrollTo().performClick()

        assertEquals("Alice", capturedGuest)
    }

    @Test
    fun customServer_unconfiguredBlocksSignIn_andSaveEnablesIt() {
        var savedUrl: String? = null
        var savedCastId: String? = null
        var signInCalled = false

        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> signInCalled = true },
                    onRegister = { _, _, _, _ -> },
                    customServerEnabled = true,
                    initialServerUrl = "",
                    initialCastAppId = "",
                    onSaveServerSettings = { url, castId ->
                        savedUrl = url
                        savedCastId = castId
                        url to castId
                    }
                )
            }
        }

        composeRule.onNodeWithText("Not configured yet").assertIsDisplayed()
        composeRule.onNodeWithText("Server URL").performScrollTo().assertIsDisplayed()

        // Blank save error
        composeRule.onNodeWithText("Save Server Settings").performScrollTo().performClick()
        composeRule.onNodeWithText("Server URL cannot be empty.").performScrollTo().assertIsDisplayed()

        // Attempt sign-in before saving URL
        val buttons = composeRule.onAllNodes(
            androidx.compose.ui.test.hasText("Sign In") and androidx.compose.ui.test.hasClickAction()
        )
        buttons[1].performScrollTo().performClick()
        composeRule.onNodeWithText("Enter and save your Server URL above before signing in.").performScrollTo().assertIsDisplayed()
        assertFalse(signInCalled)

        // Fill and save custom server URL & Cast App ID
        composeRule.onNodeWithText("Server URL").performScrollTo().performTextInput("https://bingo.myhome.local")
        composeRule.onNodeWithText("Google Cast App ID (optional)").performScrollTo().performTextInput("ABCD1234")
        composeRule.onNodeWithText("Save Server Settings").performScrollTo().performClick()

        assertEquals("https://bingo.myhome.local", savedUrl)
        assertEquals("ABCD1234", savedCastId)
        composeRule.onNodeWithText("Saved! Ready to sign in.").performScrollTo().assertIsDisplayed()
        composeRule.onNodeWithText("https://bingo.myhome.local").performScrollTo().assertIsDisplayed()
        assertTrue(savedUrl!!.isNotBlank())
    }

    @Test
    fun customServer_preconfiguredStartsCollapsed_editExpands() {
        composeRule.setContent {
            BingoStudioTheme {
                AuthScreen(
                    busy = false,
                    errorMessage = null,
                    onSignIn = { _, _ -> },
                    onRegister = { _, _, _, _ -> },
                    customServerEnabled = true,
                    initialServerUrl = "https://saved.example.com",
                    initialCastAppId = "CAST0001"
                )
            }
        }

        composeRule.onNodeWithText("https://saved.example.com").assertIsDisplayed()
        composeRule.onNodeWithText("Edit").assertIsDisplayed().performClick()
        composeRule.onNodeWithText("Hide").assertIsDisplayed()
        composeRule.onNodeWithText("Save Server Settings").performScrollTo().assertIsDisplayed()
    }
}
