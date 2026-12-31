package party.ultimatebingo.caller.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalAutofillManager
import androidx.compose.ui.platform.LocalContext
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import party.ultimatebingo.caller.ui.theme.BingoColors

private enum class AuthTab { SIGN_IN, CREATE_ACCOUNT, GUEST }

@Composable
fun AuthScreen(
    busy: Boolean,
    errorMessage: String?,
    onSignIn: (String, String) -> Unit,
    onRegister: (String, String, String, Boolean) -> Unit,
    onPlayAsGuest: (String) -> Unit = {},
    googleClientId: String = "",
    onGoogleSignIn: (String, Boolean) -> Unit = { _, _ -> },
    customServerEnabled: Boolean = false,
    initialServerUrl: String = "",
    initialCastAppId: String = "",
    onSaveServerSettings: ((String, String) -> Pair<String, String>)? = null
) {
    var activeTab by remember { mutableStateOf(AuthTab.SIGN_IN) }
    var loginId by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var guestName by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmPassword by remember { mutableStateOf("") }
    var marketingOptIn by remember {
        val tz = runCatching { java.util.TimeZone.getDefault().id.orEmpty() }.getOrDefault("")
        val isGdprTz = tz.startsWith("Europe/") ||
            tz == "Atlantic/Reykjavik" ||
            tz == "Atlantic/Canary" ||
            tz == "Atlantic/Madeira" ||
            tz == "Atlantic/Azores"
        mutableStateOf(!isGdprTz)
    }
    var localError by remember { mutableStateOf<String?>(null) }
    var showPassword by remember { mutableStateOf(false) }

    var savedServerUrl by remember(initialServerUrl) { mutableStateOf(initialServerUrl) }
    var serverUrlInput by remember(initialServerUrl) { mutableStateOf(initialServerUrl) }
    var castAppIdInput by remember(initialCastAppId) { mutableStateOf(initialCastAppId) }
    var showServerSettings by remember(customServerEnabled, initialServerUrl) {
        mutableStateOf(customServerEnabled && initialServerUrl.isBlank())
    }
    var serverSettingsNotice by remember { mutableStateOf<String?>(null) }

    val shownError = localError ?: errorMessage
    val autofillManager = LocalAutofillManager.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    fun ensureServerConfigured(): Boolean {
        if (customServerEnabled && savedServerUrl.isBlank()) {
            showServerSettings = true
            localError = "Enter and save your Server URL above before signing in."
            return false
        }
        return true
    }

    fun launchGoogleSignIn() {
        if (busy || googleClientId.isBlank() || !ensureServerConfigured()) return
        localError = null
        scope.launch {
            runCatching {
                val cm = CredentialManager.create(context)
                val option = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(googleClientId)
                    .setAutoSelectEnabled(false)
                    .build()
                val req = GetCredentialRequest.Builder()
                    .addCredentialOption(option)
                    .build()
                val result = cm.getCredential(context, req)
                val cred = result.credential
                if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    GoogleIdTokenCredential.createFrom(cred.data).idToken
                } else {
                    throw IllegalStateException("Unexpected credential type returned by Google.")
                }
            }.onSuccess { idToken ->
                onGoogleSignIn(idToken, marketingOptIn)
            }.onFailure { err ->
                if (err !is GetCredentialCancellationException) {
                    localError = err.message ?: "Google sign-in failed."
                }
            }
        }
    }

    fun submitSignIn() {
        if (busy || !ensureServerConfigured()) return
        if (loginId.isBlank() || password.isBlank()) {
            localError = "Enter your username/email and password."
        } else {
            autofillManager?.commit()
            onSignIn(loginId, password)
        }
    }

    fun submitRegister() {
        if (busy || !ensureServerConfigured()) return
        when {
            email.isBlank() || username.length < 3 -> localError = "Enter a valid email and username (3+ chars)."
            password.length < 8 -> localError = "Password must be at least 8 characters."
            password != confirmPassword -> localError = "Passwords do not match."
            else -> {
                autofillManager?.commit()
                onRegister(email, username, password, marketingOptIn)
            }
        }
    }

    fun submitGuest() {
        if (busy || !ensureServerConfigured()) return
        val clean = guestName.trim()
        if (clean.isBlank()) {
            localError = "Enter your player name to start."
        } else {
            onPlayAsGuest(clean)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(listOf(Color(0xFF162447), BingoColors.Bg))
            )
            .padding(20.dp),
        contentAlignment = Alignment.Center
    ) {
        Card(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState()),
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = BingoColors.Card)
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(Brush.linearGradient(listOf(Color(0xFF2563EB), Color(0xFF7C3AED)))),
                    contentAlignment = Alignment.Center
                ) {
                    Text("B", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Black)
                }

                Spacer(Modifier.height(12.dp))
                Text(
                    "Ultimate Bingo",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = BingoColors.Text
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    if (customServerEnabled) "Connect to your own self-hosted Ultimate Bingo Party server."
                    else "Sign in to call live games, cast to Chromecast TVs, and verify player cards.",
                    fontSize = 13.sp,
                    color = BingoColors.Muted,
                    textAlign = TextAlign.Center
                )

                if (customServerEnabled) {
                    Spacer(Modifier.height(14.dp))
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(BingoColors.Bg)
                            .padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { showServerSettings = !showServerSettings },
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "Server Settings",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = BingoColors.Text
                                )
                                Text(
                                    if (savedServerUrl.isNotBlank()) savedServerUrl else "Not configured yet",
                                    fontSize = 11.sp,
                                    color = if (savedServerUrl.isNotBlank()) BingoColors.Muted else Color(0xFFFBBF24)
                                )
                            }
                            Text(
                                if (showServerSettings) "Hide" else "Edit",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF60A5FA)
                            )
                        }

                        if (showServerSettings) {
                            OutlinedTextField(
                                value = serverUrlInput,
                                onValueChange = { serverUrlInput = it; serverSettingsNotice = null; localError = null },
                                label = { Text("Server URL") },
                                placeholder = { Text("https://your-domain.com") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(
                                    keyboardType = KeyboardType.Uri,
                                    imeAction = ImeAction.Next
                                ),
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = castAppIdInput,
                                onValueChange = { castAppIdInput = it; serverSettingsNotice = null },
                                label = { Text("Google Cast App ID (optional)") },
                                placeholder = { Text("e.g. A1B2C3D4") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Text(
                                "Restart the app after changing the Cast App ID. Leave blank if you are not using Chromecast.",
                                fontSize = 11.sp,
                                color = BingoColors.Muted
                            )
                            Button(
                                onClick = {
                                    val cleanUrl = serverUrlInput.trim()
                                    if (cleanUrl.isBlank()) {
                                        localError = "Server URL cannot be empty."
                                    } else {
                                        val result = onSaveServerSettings?.invoke(cleanUrl, castAppIdInput)
                                        if (result != null) {
                                            savedServerUrl = result.first
                                            serverUrlInput = result.first
                                            castAppIdInput = result.second
                                        } else {
                                            savedServerUrl = cleanUrl
                                        }
                                        localError = null
                                        serverSettingsNotice = "Saved! Ready to sign in."
                                        showServerSettings = false
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Text("Save Server Settings", fontWeight = FontWeight.Bold)
                            }
                        }

                        if (serverSettingsNotice != null) {
                            Text(
                                serverSettingsNotice!!,
                                fontSize = 12.sp,
                                color = Color(0xFF4ADE80),
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }

                Spacer(Modifier.height(16.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(BingoColors.Bg)
                        .padding(4.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Button(
                        onClick = { activeTab = AuthTab.SIGN_IN; localError = null },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (activeTab == AuthTab.SIGN_IN) BingoColors.Primary else Color.Transparent,
                            contentColor = if (activeTab == AuthTab.SIGN_IN) Color.White else BingoColors.Muted
                        )
                    ) { Text("Sign In", fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, softWrap = false) }

                    Button(
                        onClick = { activeTab = AuthTab.CREATE_ACCOUNT; localError = null },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (activeTab == AuthTab.CREATE_ACCOUNT) BingoColors.Primary else Color.Transparent,
                            contentColor = if (activeTab == AuthTab.CREATE_ACCOUNT) Color.White else BingoColors.Muted
                        )
                    ) { Text("Sign Up", fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, softWrap = false) }

                    Button(
                        onClick = { activeTab = AuthTab.GUEST; localError = null },
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 4.dp, vertical = 8.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (activeTab == AuthTab.GUEST) BingoColors.Primary else Color.Transparent,
                            contentColor = if (activeTab == AuthTab.GUEST) Color.White else BingoColors.Muted
                        )
                    ) { Text("Guest", fontWeight = FontWeight.Bold, fontSize = 12.sp, maxLines = 1, softWrap = false) }
                }

                if (!shownError.isNullOrBlank()) {
                    Spacer(Modifier.height(12.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(BingoColors.Danger.copy(alpha = 0.18f))
                            .padding(10.dp)
                    ) {
                        Text(shownError, color = Color(0xFFFCA5A5), fontSize = 13.sp)
                    }
                }

                Spacer(Modifier.height(14.dp))
                if (activeTab == AuthTab.GUEST) {
                    OutlinedTextField(
                        value = guestName,
                        onValueChange = { guestName = it.take(15); localError = null },
                        label = { Text("Your Player Name") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { submitGuest() }),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Guest sessions include starter libraries, a 4-letter game code, and automatically end after 1 hour.",
                        fontSize = 12.sp,
                        color = BingoColors.Muted,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = { submitGuest() },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Start", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                } else if (activeTab == AuthTab.SIGN_IN) {
                    OutlinedTextField(
                        value = loginId,
                        onValueChange = { loginId = it; localError = null },
                        label = { Text("Username or Email") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Email,
                            imeAction = ImeAction.Next
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.Username + ContentType.EmailAddress
                            }
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it; localError = null },
                        label = { Text("Password") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Password,
                            imeAction = ImeAction.Done
                        ),
                        keyboardActions = KeyboardActions(onDone = { submitSignIn() }),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.Password
                            }
                    )
                    Spacer(Modifier.height(16.dp))
                    Button(
                        onClick = { submitSignIn() },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Sign In", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                } else {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it; localError = null },
                        label = { Text("Email Address") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Email,
                            imeAction = ImeAction.Next
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.EmailAddress
                            }
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = username,
                        onValueChange = { username = it; localError = null },
                        label = { Text("Username") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.NewUsername
                            }
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it; localError = null },
                        label = { Text("Password (min 8 chars)") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Password,
                            imeAction = ImeAction.Next
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.NewPassword
                            }
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = confirmPassword,
                        onValueChange = { confirmPassword = it; localError = null },
                        label = { Text("Confirm Password") },
                        singleLine = true,
                        visualTransformation = if (showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = { PasswordEyeToggle(showPassword) { showPassword = !showPassword } },
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Password,
                            imeAction = ImeAction.Done
                        ),
                        keyboardActions = KeyboardActions(onDone = { submitRegister() }),
                        modifier = Modifier
                            .fillMaxWidth()
                            .semantics {
                                contentType = ContentType.NewPassword
                            }
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { marketingOptIn = !marketingOptIn },
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(
                            checked = marketingOptIn,
                            onCheckedChange = { marketingOptIn = it }
                        )
                        Text(
                            "Opt-in to receive updates and special offers by email (unsubscribe anytime).",
                            fontSize = 12.sp,
                            color = BingoColors.Muted,
                            lineHeight = 16.sp
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = { submitRegister() },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
                        else Text("Create Account", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                }

                if (googleClientId.isNotBlank() && activeTab != AuthTab.GUEST) {
                    Spacer(Modifier.height(14.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        HorizontalDivider(modifier = Modifier.weight(1f), color = Color.White.copy(alpha = 0.16f))
                        Text(
                            "  or  ",
                            fontSize = 12.sp,
                            color = BingoColors.Muted
                        )
                        HorizontalDivider(modifier = Modifier.weight(1f), color = Color.White.copy(alpha = 0.16f))
                    }
                    Spacer(Modifier.height(12.dp))
                    OutlinedButton(
                        onClick = { launchGoogleSignIn() },
                        enabled = !busy,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Text(
                            "Continue with Google",
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = BingoColors.Text
                        )
                    }
                }
            }
        }
    }
}

/** Eye icon (drawn; no extended-icons dependency). Open eye = password visible, slashed eye = masked. */
@Composable
internal fun PasswordEyeToggle(visible: Boolean, onToggle: () -> Unit) {
    val tint = if (visible) Color(0xFF93C5FD) else Color(0xFF94A3B8)
    Box(
        modifier = Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(20.dp))
            .clickable(onClick = onToggle)
            .semantics { contentDescription = if (visible) "Hide password" else "Show password" },
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.size(24.dp)) {
            val w = size.width
            val h = size.height
            val sw = 2.2.dp.toPx()
            // Eye outline (almond) via oval
            drawOval(
                color = tint,
                topLeft = Offset(w * 0.04f, h * 0.27f),
                size = Size(w * 0.92f, h * 0.46f),
                style = Stroke(width = sw)
            )
            // Pupil
            drawCircle(color = tint, radius = w * 0.14f, center = Offset(w / 2f, h / 2f))
            if (!visible) {
                drawLine(
                    color = tint,
                    start = Offset(w * 0.12f, h * 0.88f),
                    end = Offset(w * 0.88f, h * 0.12f),
                    strokeWidth = sw,
                    cap = StrokeCap.Round
                )
            }
        }
    }
}