package party.ultimatebingo.caller

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.sp
import coil.Coil
import coil.ImageLoader
import coil.decode.SvgDecoder
import okhttp3.OkHttpClient
import party.ultimatebingo.caller.data.TokenStore
import party.ultimatebingo.caller.ui.AppScreen
import party.ultimatebingo.caller.ui.CallerViewModel
import party.ultimatebingo.caller.ui.screens.AuthScreen
import party.ultimatebingo.caller.ui.screens.LibraryPickerScreen
import party.ultimatebingo.caller.ui.screens.LiveCallerScreen
import party.ultimatebingo.caller.ui.theme.BingoColors
import party.ultimatebingo.caller.ui.theme.BingoStudioTheme

class MainActivity : AppCompatActivity() {

    private val vm: CallerViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ensureCoilConfigured(applicationContext)

        val initialCrash = if (BuildConfig.DEBUG) {
            val store = TokenStore(applicationContext)
            val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                runCatching { store.saveLastCrash(throwable.stackTraceToString()) }
                prevHandler?.uncaughtException(thread, throwable)
            }
            store.consumeLastCrash()
        } else {
            null
        }

        if (savedInstanceState == null) {
            extractCallerDeepLink(intent)?.let { dl ->
                vm.handleCallerDeepLink(dl.libraryId, dl.handoffToken, dl.expectedUserId)
            }
        }

        setContent {
            BingoStudioTheme {
                val ui by vm.ui.collectAsState()
                val cast by vm.castState.collectAsState()
                val ctx = LocalContext.current
                val tokenStore = remember(ctx) { TokenStore(ctx) }
                if (BuildConfig.DEBUG) {
                    var crashTrace by remember { mutableStateOf(initialCrash) }

                    crashTrace?.let { trace ->
                        AlertDialog(
                            onDismissRequest = { crashTrace = null },
                            title = { Text("Previous Crash Log") },
                            text = { Text(trace.take(900), fontSize = 11.sp) },
                            confirmButton = {
                                TextButton(onClick = {
                                    val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    cm?.setPrimaryClip(ClipData.newPlainText("Bingo Crash Log", trace))
                                    Toast.makeText(ctx, "Copied crash log!", Toast.LENGTH_SHORT).show()
                                    crashTrace = null
                                }) { Text("Copy") }
                            },
                            dismissButton = {
                                TextButton(onClick = { crashTrace = null }) { Text("Dismiss") }
                            }
                        )
                    }
                }

                // Keep screen awake automatically while on the Live Caller screen
                DisposableEffect(ui.screen) {
                    if (ui.screen == AppScreen.CALLER) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    onDispose {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }

                LaunchedEffect(ui.statusToast) {
                    ui.statusToast?.let { msg ->
                        Toast.makeText(ctx, msg, Toast.LENGTH_SHORT).show()
                        vm.clearToast()
                    }
                }

                LaunchedEffect(ui.shouldExitApp) {
                    if (ui.shouldExitApp) {
                        finishAndRemoveTask()
                    }
                }

                when (ui.screen) {
                    AppScreen.SPLASH -> Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(BingoColors.Bg),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator()
                    }

                    AppScreen.AUTH -> AuthScreen(
                        busy = ui.busy,
                        errorMessage = ui.errorMessage,
                        onSignIn = vm::signIn,
                        onRegister = vm::register,
                        onPlayAsGuest = vm::playAsGuest,
                        googleClientId = ui.googleClientId,
                        onGoogleSignIn = vm::signInWithGoogle,
                        customServerEnabled = BuildConfig.ALLOW_CUSTOM_SERVER,
                        initialServerUrl = tokenStore.getCustomServerUrl(),
                        initialCastAppId = tokenStore.getCustomCastAppId(),
                        onSaveServerSettings = { rawUrl, rawCastId ->
                            val savedUrl = tokenStore.saveCustomServerUrl(rawUrl)
                            val savedCastId = tokenStore.saveCustomCastAppId(rawCastId)
                            savedUrl to savedCastId
                        }
                    )

                    AppScreen.LIBRARIES -> LibraryPickerScreen(
                        ui = ui,
                        cast = cast,
                        onRefresh = vm::refreshLibrariesAndSessions,
                        onOpenLibrary = { vm.openLibrary(it) },
                        onSwitchSessionToLibrary = vm::switchSessionToLibrary,
                        onResumeSession = vm::resumeSessionFromBanner,
                        onEndSession = vm::endSession,
                        onOpenCatalog = vm::openCatalogSheet,
                        onCloseCatalog = vm::closeCatalogSheet,
                        onImportPack = vm::importCatalogPack,
                        onSignOut = vm::signOut,
                        onOpenStudio = {
                            vm.openStudioInBrowser(libraryId = null) { url ->
                                openTrustedStudioUrl(ctx, url)
                            }
                        },
                        onDeleteAccount = {
                            val base = TokenStore(ctx).getEffectivePlayBaseUrl().trimEnd('/')
                            if (base.isNotEmpty()) {
                                openTrustedStudioUrl(ctx, "$base/delete-account.html")
                            }
                        },
                        onRegisterFromGuest = vm::registerFromGuest
                    )

                    AppScreen.CALLER -> LiveCallerScreen(
                        ui = ui,
                        cast = cast,
                        resolveAssetUrl = vm.api::resolveAssetUrl,
                        buildJoinUrl = vm::buildJoinUrl,
                        onBack = vm::backToLibraries,
                        onDrawNext = vm::drawNext,
                        onUndo = vm::undoDraw,
                        onReset = vm::resetGame,
                        onVerify = vm::verifyCard,
                        onDismissVerify = vm::dismissVerification,
                        onToggleFlashboard = vm::toggleFlashboard,
                        onToggleHistory = vm::toggleHistory,
                        onTogglePaperVerifier = vm::togglePaperVerifier,
                        onTogglePaperBatch = vm::togglePaperBatch,
                        onPublishCode = vm::publishGameCode,
                        onEndCode = vm::endSession,
                        onShowQr = vm::setQrSheetVisible,
                        onShowCastSettings = vm::setCastSettingsSheetVisible,
                        onUpdateDisplaySettings = vm::updateDisplaySettings,
                        onUpdateGamePricing = vm::updateGamePricing,
                        onSetPlayAlongEnabled = vm::setPlayAlongEnabled,
                        onSetSessionHasFreeSpace = vm::setSessionHasFreeSpace,
                        onSetTimedDrawsEnabled = vm::setTimedDrawsEnabled,
                        onSetHostPlayerName = vm::setHostPlayerName,
                        onSetAutoDrawSeconds = vm::setAutoDrawSeconds,
                        onSetShowQrLobby = vm::setShowQrLobby,
                        onSetShowCallColumn = vm::setShowCallColumn,
                        onSetWaitToShowCallColumn = vm::setWaitToShowCallColumn,
                        onSetShowCallLabel = vm::setShowCallLabel,
                        onSetWaitToShowCallLabel = vm::setWaitToShowCallLabel,
                        onSetShowCallNumber = vm::setShowCallNumber,
                        onSetIncludeCurrentInHistory = vm::setIncludeCurrentInHistory,
                        onToggleAutoDrawPlayPause = vm::toggleAutoDrawPlayPause,
                        onToggleHostPause = vm::toggleHostPause,
                        onDismissPauseOverlay = vm::dismissPauseOverlay,
                        onExitPlayAlongSeat = vm::exitPlayAlongPlayerSeat,
                        onToggleHostCardDaub = vm::toggleHostCardDaub,
                        onSubmitHostBingo = vm::submitHostBingoClaim,
                        onKeepPlayingAfterBingo = vm::keepPlayingAfterBingo,
                        onEndRoundWithTrophy = vm::endRoundWithTrophy,
                        onResetBoardKeepCards = vm::resetBoardKeepCards,
                        onStartNewRound = { vm.startNewRoundSameLibrary(forceSkipSummary = false) },
                        onSwitchLibrary = vm::switchLibraryFromRoundSummary,
                        onDismissCastDisconnect = vm::dismissCastDisconnectBanner,
                        onDisconnectAndEndPlayAlong = vm::disconnectAndEndPlayAlongGame,
                        onExitPlayAlongToPanel = vm::exitPlayAlongToPanel,
                        onJoinSession = vm::resumeSessionFromBanner,
                        onSwitchOtherSessionToLibrary = vm::switchSessionToLibrary,
                        onStartNewSessionEndingOther = vm::startNewSessionEndingOther,
                        onOpenStudio = {
                            vm.openStudioInBrowser(libraryId = ui.selectedLibrary?.id) { url ->
                                openTrustedStudioUrl(ctx, url)
                            }
                        }
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractCallerDeepLink(intent)?.let { dl ->
            vm.handleCallerDeepLink(dl.libraryId, dl.handoffToken, dl.expectedUserId)
        }
    }

    private fun openTrustedStudioUrl(ctx: Context, rawUrl: String) {
        val trustedBase = TokenStore(ctx).getEffectivePlayBaseUrl().trimEnd('/')
        if (trustedBase.isEmpty()) {
            Toast.makeText(ctx, "Configure your server URL in Server Settings first.", Toast.LENGTH_SHORT).show()
            return
        }
        val trustedHost = runCatching { Uri.parse(trustedBase).host }.getOrNull().orEmpty()
        val parsed = runCatching { Uri.parse(rawUrl) }.getOrNull()
        val safeUri = if (parsed != null &&
            parsed.scheme.equals("https", ignoreCase = true) &&
            parsed.host.equals(trustedHost, ignoreCase = true)
        ) {
            parsed
        } else {
            Uri.parse("$trustedBase/studio/")
        }
        runCatching {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, safeUri))
        }.onFailure {
            Toast.makeText(ctx, "No browser app found to open Studio.", Toast.LENGTH_SHORT).show()
        }
    }

    private data class CallerDeepLink(
        val libraryId: Int?,
        val handoffToken: String?,
        val expectedUserId: Int?
    )

    private fun extractCallerDeepLink(intent: Intent?): CallerDeepLink? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        val uri = intent.data ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        val trustedHost = runCatching { Uri.parse(TokenStore(this).getEffectivePlayBaseUrl()).host }.getOrNull().orEmpty()
        if (trustedHost.isEmpty() || !uri.host.equals(trustedHost, ignoreCase = true)) return null
        val path = uri.path ?: return null
        val isCallerPath = path == "/caller" || path.startsWith("/caller/")
        if (!isCallerPath) return null
        val segmentId = path.removePrefix("/caller")
            .trim('/')
            .substringBefore('/')
            .toIntOrNull()
        val queryId = uri.getQueryParameter("libraryId")?.toIntOrNull()
        val handoffToken = uri.getQueryParameter("handoff")?.trim()?.takeIf { it.isNotEmpty() }
        val expectedUserId = uri.getQueryParameter("uid")?.toIntOrNull()
        return CallerDeepLink(
            libraryId = segmentId ?: queryId,
            handoffToken = handoffToken,
            expectedUserId = expectedUserId
        )
    }

    companion object {
        @Volatile
        private var coilConfigured = false

        private val IMAGE_USER_AGENT =
            "UltimateBingoParty/1.0 (${BuildConfig.PLAY_BASE_URL.ifBlank { "self-hosted" }})"
        private const val IMAGE_ACCEPT =
            "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"

        private fun ensureCoilConfigured(context: Context) {
            if (coilConfigured) return
            synchronized(this) {
                if (coilConfigured) return
                val okHttp = OkHttpClient.Builder()
                    .addInterceptor { chain ->
                        val req = chain.request().newBuilder()
                            .header("User-Agent", IMAGE_USER_AGENT)
                            .header("Accept", IMAGE_ACCEPT)
                            .build()
                        chain.proceed(req)
                    }
                    .build()
                val loader = ImageLoader.Builder(context.applicationContext)
                    .okHttpClient(okHttp)
                    .components {
                        add(SvgDecoder.Factory())
                    }
                    .respectCacheHeaders(false)
                    .crossfade(true)
                    .build()
                Coil.setImageLoader(loader)
                coilConfigured = true
            }
        }
    }
}
