package com.spotlightbingo.caller.ui.screens

import android.content.Context
import android.content.res.Configuration
import android.view.inputmethod.InputMethodManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.movableContentOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.zIndex
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import com.spotlightbingo.caller.BuildConfig
import com.spotlightbingo.caller.cast.CastUiState
import com.spotlightbingo.caller.core.BingoLibrary
import com.spotlightbingo.caller.core.BingoPrng
import com.spotlightbingo.caller.core.DisplaySettings
import com.spotlightbingo.caller.core.GameSession
import com.spotlightbingo.caller.core.QrBitmapGenerator
import com.spotlightbingo.caller.ui.CallerUiState
import com.spotlightbingo.caller.ui.theme.BingoColors
import com.spotlightbingo.caller.ui.theme.contrastTextFor
import com.spotlightbingo.caller.ui.theme.parseHexColor
import java.util.Locale
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun LiveCallerScreen(
    ui: CallerUiState,
    cast: CastUiState,
    resolveAssetUrl: (String) -> String,
    buildJoinUrl: (String) -> String,
    onBack: () -> Unit,
    onDrawNext: () -> Boolean,
    onUndo: () -> Unit,
    onReset: () -> Unit,
    onVerify: (String) -> Unit,
    onDismissVerify: () -> Unit,
    onToggleFlashboard: () -> Unit,
    onToggleHistory: () -> Unit,
    onTogglePaperVerifier: () -> Unit,
    onTogglePaperBatch: (String) -> Unit = {},
    onPublishCode: (Boolean) -> Unit,
    onEndCode: (String) -> Unit,
    onShowQr: (Boolean) -> Unit,
    onShowCastSettings: (Boolean) -> Unit,
    onUpdateDisplaySettings: ((DisplaySettings) -> DisplaySettings) -> Unit,
    onUpdateGamePricing: (Int, Int) -> Unit,
    onSetPlayAlongEnabled: (Boolean) -> Unit,
    onSetSessionHasFreeSpace: (Boolean) -> Unit = {},
    onSetTimedDrawsEnabled: (Boolean) -> Unit,
    onSetHostPlayerName: (String) -> Unit,
    onSetAutoDrawSeconds: (Int) -> Unit,
    onSetShowQrLobby: (Boolean) -> Unit,
    onSetShowCallColumn: (Boolean) -> Unit = {},
    onSetWaitToShowCallColumn: (Boolean) -> Unit = {},
    onSetShowCallLabel: (Boolean) -> Unit = {},
    onSetWaitToShowCallLabel: (Boolean) -> Unit = {},
    onSetShowCallNumber: (Boolean) -> Unit = {},
    onSetIncludeCurrentInHistory: (Boolean) -> Unit = {},
    onToggleAutoDrawPlayPause: () -> Unit,
    onToggleHostPause: () -> Unit,
    onDismissPauseOverlay: () -> Unit,
    onExitPlayAlongSeat: () -> Unit,
    onToggleHostCardDaub: (Long, String) -> Unit,
    onSubmitHostBingo: () -> Unit,
    onKeepPlayingAfterBingo: () -> Unit,
    onEndRoundWithTrophy: () -> Unit,
    onResetBoardKeepCards: () -> Unit = {},
    onStartNewRound: () -> Unit,
    onSwitchLibrary: () -> Unit,
    onDismissCastDisconnect: () -> Unit,
    onDisconnectAndEndPlayAlong: () -> Unit,
    onExitPlayAlongToPanel: () -> Unit,
    onJoinSession: (GameSession) -> Unit = {},
    onSwitchOtherSessionToLibrary: (BingoLibrary, GameSession) -> Unit = { _, _ -> },
    onStartNewSessionEndingOther: (String) -> Unit = {},
    onOpenStudio: () -> Unit = {}
) {
    val lib = ui.selectedLibrary ?: return
    val haptic = LocalHapticFeedback.current
    val localView = LocalView.current
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val dismissKeyboard = {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
        val imm = localView.context.getSystemService(Context.INPUT_METHOD_SERVICE)
            as? InputMethodManager
        imm?.hideSoftInputFromWindow(localView.windowToken, 0)
        imm?.hideSoftInputFromWindow(localView.rootView.windowToken, 0)
        localView.clearFocus()
    }
    val part = remember(lib.items) { BingoPrng.partitionLibraryIntoColumns(lib.items) }
    val byKey = remember(lib.items) { lib.items.associateBy { BingoPrng.getItemKey(it) } }
    val colShort = remember(lib.columns) { BingoPrng.resolveColumnShortCodes(lib.columns.labels) }
    val colFull = remember(lib.columns) { BingoPrng.resolveColumnFullNames(lib.columns.fullNames) }
    val colColors = remember(lib.columns) { BingoPrng.resolveColumnColors(lib.columns.colors).map { parseHexColor(it) } }

    val drawnItems = remember(ui.drawnKeys, byKey) { ui.drawnKeys.mapNotNull { byKey[it] } }
    val currentItem = drawnItems.lastOrNull()
    val currentKey = currentItem?.let { BingoPrng.getItemKey(it) }
    val calledSet = remember(ui.drawnKeys) { ui.drawnKeys.toSet() }
    val remaining = (lib.items.size - drawnItems.size).coerceAtLeast(0)
    val minDrawsForBingo = if (ui.sessionHasFreeSpace) 4 else 5

    if (ui.isPlayAlongPlaying) {
        PlayAlongPlayerView(
            ui = ui,
            cast = cast,
            libName = lib.name,
            libItems = lib.items,
            hasFreeSpace = ui.sessionHasFreeSpace,
            colShort = colShort,
            colColors = colColors,
            drawnCount = drawnItems.size,
            minDrawsForBingo = minDrawsForBingo,
            onToggleHostCardDaub = onToggleHostCardDaub,
            onSubmitHostBingo = {
                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                onSubmitHostBingo()
            },
            onKeepPlayingAfterBingo = onKeepPlayingAfterBingo,
            onEndRoundWithTrophy = onEndRoundWithTrophy,
            onToggleHostPause = onToggleHostPause,
            onDismissPauseOverlay = onDismissPauseOverlay,
            onExitPlayAlongSeat = onExitPlayAlongSeat,
            onDisconnectAndEndPlayAlong = onDisconnectAndEndPlayAlong,
            onExitPlayAlongToPanel = onExitPlayAlongToPanel
        )
        return
    }

    var seedInput by remember { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }
    var confirmNewRound by remember { mutableStateOf(false) }
    var confirmEndRoundPanel by remember { mutableStateOf(false) }
    var confirmEndCode by remember { mutableStateOf(false) }
    var confirmStartNewEndingOther by remember { mutableStateOf(false) }
    var showOverflowMenu by remember { mutableStateOf(false) }
    var revealExpanded by remember { mutableStateOf(ui.drawnKeys.isEmpty()) }
    var wasEmptyBeforeDraw by remember { mutableStateOf(ui.drawnKeys.isEmpty()) }
    LaunchedEffect(ui.drawnKeys.isEmpty()) {
        val isEmpty = ui.drawnKeys.isEmpty()
        if (wasEmptyBeforeDraw && !isEmpty) {
            revealExpanded = false
        } else if (!wasEmptyBeforeDraw && isEmpty) {
            revealExpanded = true
        }
        wasEmptyBeforeDraw = isEmpty
    }
    var selectedHostCardIdx by remember(ui.hostSeeds) { mutableStateOf(0) }
    val isAttached = ui.activeSession != null && ui.activeSession.libraryId == lib.id
    val otherActiveSession = if (!isAttached) ui.activeSessions.firstOrNull { it.libraryId != lib.id } else null

    Scaffold(
        containerColor = BingoColors.Bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = BingoColors.Card),
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = BingoColors.Text)
                    }
                },
                title = {
                    Column {
                        Text(
                            lib.name,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            if (cast.connected) "Casting: ${cast.deviceName}" else if (cast.connecting) "Connecting to TV…" else "Not Casting",
                            fontSize = 11.5.sp,
                            color = if (cast.connected) BingoColors.Success else BingoColors.Muted
                        )
                    }
                },
                actions = {
                    if (ui.user?.isGuest != true) {
                        IconButton(onClick = onOpenStudio) {
                            OpenInBrowserIcon(tint = BingoColors.Text)
                        }
                    }
                    NativeCastButton()
                    IconButton(onClick = { onShowCastSettings(true) }) {
                        Icon(Icons.Default.Settings, contentDescription = "Game & TV Settings", tint = BingoColors.Text)
                    }
                }
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            // ==================== TOP ROOM CODE / QR PILL ====================
            val canDisableElectronic = !BuildConfig.PRO_FEATURES_ENABLED || ui.user?.isPro == true
            val electronicDisabled = canDisableElectronic && !ui.showQrLobby
            if (isAttached) {
                val sess = ui.activeSession
                val playerWord = if (ui.lobbyPlayers.size == 1) "player" else "players"
                val pillText = if (!electronicDisabled) {
                    "Room: ${sess.code} · ${ui.lobbyPlayers.size} $playerWord · Show QR"
                } else {
                    "Room: ${sess.code} · Paper cards only"
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(999.dp))
                        .background(Color(0xFF131C33))
                        .border(1.dp, BingoColors.Primary.copy(alpha = 0.55f), RoundedCornerShape(999.dp))
                        .then(if (!electronicDisabled) Modifier.clickable { onShowQr(true) } else Modifier)
                        .padding(horizontal = 14.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = pillText,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF93C5FD),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            // ==================== CAST DISCONNECT GUARD BANNER ====================
            ui.castDisconnectBanner?.let { msg ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(BingoColors.Warn.copy(alpha = 0.16f))
                        .border(1.dp, BingoColors.Warn.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        msg,
                        color = Color(0xFFFDE68A),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = onDismissCastDisconnect) {
                        Text("OK", color = Color(0xFFFDE68A), fontWeight = FontWeight.Bold)
                    }
                }
            }

            // ==================== ACTIVE CLAIM VERIFICATION BANNER ====================
            ui.activeClaimBanner?.let { banner ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF1E3A8A).copy(alpha = 0.55f))
                        .border(1.5.dp, Color(0xFF60A5FA), RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        banner,
                        color = Color(0xFFDBEAFE),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Black,
                        textAlign = TextAlign.Center
                    )
                }
            }

            // ==================== POST-BINGO CONTROL BAR ====================
            ui.postBingoWinner?.let { win ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF064E3B)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, BingoColors.Success, RoundedCornerShape(14.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            if (win.winningCards.size > 1) "🎉 BINGO! — ${win.playerName.uppercase()} (${win.winningCards.size} Cards)"
                            else "🎉 BINGO! — ${win.playerName.uppercase()}",
                            fontWeight = FontWeight.Black,
                            fontSize = 18.sp,
                            color = Color(0xFFD1FAE5)
                        )
                        if (win.linesText.isNotBlank()) {
                            Text(
                                "Winning line(s): ${win.linesText}",
                                fontSize = 13.sp,
                                color = Color(0xFFA7F3D0)
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = onKeepPlayingAfterBingo,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("▶ Keep Playing", fontWeight = FontWeight.Bold)
                            }
                            Button(
                                onClick = onEndRoundWithTrophy,
                                modifier = Modifier.weight(1f),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("End Round", fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }

            // ==================== POST-ROUND CHAMPION TROPHY CARD ====================
            if (ui.roundSummaryMode) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF1F2437)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, Color(0xFFFBBF24), RoundedCornerShape(14.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Text(
                            "🏆 Round ${ui.roundNumber} Champions",
                            fontWeight = FontWeight.Black,
                            fontSize = 20.sp,
                            color = Color(0xFFFDE68A)
                        )
                        if (ui.roundWinners.isEmpty()) {
                            Text(
                                "No verified BINGO winners recorded this round.",
                                color = BingoColors.Muted,
                                fontSize = 13.sp
                            )
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                ui.roundWinners.forEachIndexed { idx, w ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(9.dp))
                                            .background(BingoColors.Bg)
                                            .padding(horizontal = 12.dp, vertical = 8.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        val winnerLabel = when {
                                            w.displayName.isNotBlank() -> w.displayName.uppercase()
                                            w.winningSeed != null -> "CARD #${w.winningSeed}"
                                            else -> "PLAYER"
                                        }
                                        Text(
                                            "${idx + 1}. $winnerLabel",
                                            fontWeight = FontWeight.ExtraBold,
                                            fontSize = 14.5.sp,
                                            color = BingoColors.Text
                                        )
                                        if (w.linesText.isNotBlank()) {
                                            Text(
                                                w.linesText,
                                                fontSize = 12.sp,
                                                color = Color(0xFFFCD34D)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        HorizontalDivider(color = BingoColors.Border)

                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Button(
                                    onClick = onResetBoardKeepCards,
                                    enabled = !ui.busy && ui.activeSession != null,
                                    modifier = Modifier.weight(1f),
                                    colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Success, contentColor = Color(0xFF052E16)),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Text("Play Again (Keep Cards)", fontWeight = FontWeight.Black, fontSize = 12.sp, textAlign = TextAlign.Center)
                                }
                                Button(
                                    onClick = onStartNewRound,
                                    enabled = !ui.busy && ui.activeSession != null,
                                    modifier = Modifier.weight(1f),
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB), contentColor = Color.White),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Text("Play Again (New Cards)", fontWeight = FontWeight.Black, fontSize = 12.sp, textAlign = TextAlign.Center)
                                }
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                OutlinedButton(
                                    onClick = onSwitchLibrary,
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp)
                                ) {
                                    Text("Change Game", fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1)
                                }
                                OutlinedButton(
                                    onClick = { confirmEndCode = true },
                                    enabled = !ui.busy && ui.activeSession != null,
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                                ) {
                                    Text("End Session", fontWeight = FontWeight.Bold, fontSize = 13.sp, maxLines = 1)
                                }
                            }
                        }
                    }
                }
            }

            // ==================== OTHER ACTIVE SESSION BANNER (PHASE C) ====================
            if (otherActiveSession != null) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF1E293B)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.5.dp, Color(0xFF38BDF8), RoundedCornerShape(14.dp))
                ) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            "Active Session ${otherActiveSession.code}",
                            fontWeight = FontWeight.Black,
                            fontSize = 16.sp,
                            color = Color(0xFFBAE6FD)
                        )
                        Text(
                            "You have an active session on \"${otherActiveSession.libraryName.ifBlank { "another library" }}\" (${otherActiveSession.drawnCount} drawn). Join it, switch it to this library, or start a new session.",
                            fontSize = 12.5.sp,
                            color = BingoColors.Muted
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onJoinSession(otherActiveSession) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Join ${otherActiveSession.code}", fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            }
                            OutlinedButton(
                                onClick = { onSwitchOtherSessionToLibrary(lib, otherActiveSession) },
                                modifier = Modifier.weight(1f),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Text("Switch Here", fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                            }
                        }
                        OutlinedButton(
                            onClick = { confirmStartNewEndingOther = true },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                        ) {
                            Text("Start New Session (End ${otherActiveSession.code})", fontWeight = FontWeight.Bold, fontSize = 12.5.sp)
                        }
                    }
                }
            }

            // ==================== 1. GAME CONTROLS ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            if (isAttached) "Round ${ui.roundNumber} Controls" else "Game Controls",
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 16.sp
                        )
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(BingoColors.Elevated)
                                .padding(horizontal = 10.dp, vertical = 3.dp)
                        ) {
                            Text(
                                if (ui.sessionHasFreeSpace) "FREE Space On" else "No FREE Space",
                                fontSize = 11.5.sp,
                                color = BingoColors.Muted,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (!isAttached) {
                        Button(
                            onClick = {
                                if (otherActiveSession != null) {
                                    confirmStartNewEndingOther = true
                                } else {
                                    onPublishCode(false)
                                }
                            },
                            enabled = !ui.busy,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(58.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = BingoColors.Success,
                                contentColor = Color(0xFF052E16)
                            )
                        ) {
                            Text(
                                "▶ Start New Round",
                                fontSize = 19.sp,
                                fontWeight = FontWeight.Black
                            )
                        }
                    } else if (ui.roundSummaryMode) {
                        // Round ended — hide Play-Along Rejoin and End Round buttons completely
                    } else if (ui.timedDrawsEnabled || ui.playAlongEnabled) {
                        if (drawnItems.isEmpty()) {
                            Button(
                                onClick = {
                                    onToggleAutoDrawPlayPause()
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                },
                                enabled = remaining > 0,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = BingoColors.Success,
                                    contentColor = Color(0xFF052E16)
                                )
                            ) {
                                Text(
                                    "▶ Play",
                                    fontSize = 20.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        } else if (ui.playAlongEnabled) {
                            Button(
                                onClick = {
                                    onToggleAutoDrawPlayPause()
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                },
                                enabled = remaining > 0 || ui.gamePaused,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(58.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = BingoColors.Success,
                                    contentColor = Color(0xFF052E16)
                                )
                            ) {
                                Text(
                                    "▶ Rejoin Play-Along (My Card)",
                                    fontSize = 18.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                            Button(
                                onClick = { confirmEndRoundPanel = true },
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color(0xFF92400E),
                                    contentColor = Color(0xFFFDE68A)
                                )
                            ) {
                                Text(
                                    if (ui.roundWinners.isNotEmpty()) "\uD83C\uDFC6 End Round" else "End Round",
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Black
                                )
                            }
                        } else {
                            val showResumeBtn = ui.gamePaused || !ui.autoDrawRunning
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Button(
                                    onClick = {
                                        onToggleAutoDrawPlayPause()
                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    },
                                    enabled = remaining > 0 || ui.gamePaused,
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(56.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (showResumeBtn) BingoColors.Success else Color(0xFFD97706),
                                        contentColor = if (showResumeBtn) Color(0xFF052E16) else Color.White
                                    )
                                ) {
                                    Text(
                                        when {
                                            remaining == 0 && !ui.gamePaused -> "All Drawn"
                                            showResumeBtn -> "▶ Resume"
                                            else -> "⏸ Pause"
                                        },
                                        fontSize = 16.sp,
                                        fontWeight = FontWeight.Black
                                    )
                                }
                                Button(
                                    onClick = { confirmEndRoundPanel = true },
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(56.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = Color(0xFF92400E),
                                        contentColor = Color(0xFFFDE68A)
                                    )
                                ) {
                                    Text(
                                    if (ui.roundWinners.isNotEmpty()) "\uD83C\uDFC6 End Round" else "End Round",
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.Black
                                )
                                }
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(BingoColors.Elevated)
                                    .padding(horizontal = 12.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    when {
                                        ui.gamePaused && !ui.pauseOverlayVisible -> "⏸ Paused · Board visible to players"
                                        ui.gamePaused -> "⏸ Paused"
                                        ui.autoDrawRunning -> "⏱ Next draw in ${ui.autoDrawRemainingSec}s"
                                        remaining == 0 -> "All labels drawn"
                                        else -> "⏸ Timer paused"
                                    },
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (ui.gamePaused) Color(0xFFFDE68A) else Color(0xFF93C5FD)
                                )
                            }
                            if (ui.gamePaused && ui.pauseOverlayVisible) {
                                OutlinedButton(
                                    onClick = onDismissPauseOverlay,
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFDE68A))
                                ) {
                                    Text("👁 Dismiss Pause Overlay (Show Board)", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                            }
                        }
                    } else {
                        Button(
                            onClick = {
                                if (onDrawNext()) {
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                }
                            },
                            enabled = remaining > 0 && !ui.gamePaused,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(58.dp),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                        ) {
                            Text(
                                when {
                                    ui.gamePaused -> "Game Paused"
                                    remaining == 0 && lib.items.isNotEmpty() -> "All Labels Drawn"
                                    else -> "Draw Next"
                                },
                                fontSize = 20.sp,
                                fontWeight = FontWeight.Black
                            )
                        }
                        if (isAttached || ui.gamePaused) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    onClick = {
                                        onToggleHostPause()
                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    },
                                    modifier = Modifier.weight(1f),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(
                                        contentColor = if (ui.gamePaused) BingoColors.Success else Color(0xFFFDE68A)
                                    )
                                ) {
                                    Text(if (ui.gamePaused) "▶ Resume" else "⏸ Pause", fontWeight = FontWeight.Bold)
                                }
                                if (drawnItems.isNotEmpty()) {
                                    Button(
                                        onClick = { confirmEndRoundPanel = true },
                                        enabled = !ui.busy,
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(10.dp),
                                        colors = ButtonDefaults.buttonColors(
                                            containerColor = Color(0xFF92400E),
                                            contentColor = Color(0xFFFDE68A)
                                        )
                                    ) {
                                        Text(
                                            if (ui.roundWinners.isNotEmpty()) "\uD83C\uDFC6 End Round" else "End Round",
                                            fontWeight = FontWeight.Black,
                                            maxLines = 1
                                        )
                                    }
                                }
                            }
                            if (ui.gamePaused && ui.pauseOverlayVisible) {
                                OutlinedButton(
                                    onClick = onDismissPauseOverlay,
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(10.dp),
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFDE68A))
                                ) {
                                    Text("👁 Dismiss Pause Overlay (Show Board)", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                            } else if (ui.gamePaused) {
                                Text(
                                    "Paused · Board visible to players",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted,
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        StatTile("Drawn", drawnItems.size.toString(), Modifier.weight(1f))
                        StatTile("Remaining", remaining.toString(), Modifier.weight(1f))
                        StatTile("Total", lib.items.size.toString(), Modifier.weight(1f))
                    }

                    // Current Call Preview (Image OR Column Gradient)
                    val curColNum = currentKey?.let { part.columnByKey[it] } ?: 1
                    val curColIdx = (curColNum - 1).coerceIn(0, 4)
                    val curColColor = colColors[curColIdx]
                    val curImgUrl = currentItem?.imageRef?.let { resolveAssetUrl(it) }.orEmpty()
                    var imgFailed by remember(currentKey) { mutableStateOf(false) }

                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(
                                if (currentItem != null && (curImgUrl.isBlank() || imgFailed)) {
                                    Brush.linearGradient(listOf(curColColor, curColColor.copy(alpha = 0.55f), Color(0xFF070B15)))
                                } else {
                                    Brush.verticalGradient(listOf(Color(0xFF070B15), Color(0xFF070B15)))
                                }
                            )
                            .border(1.dp, BingoColors.Border, RoundedCornerShape(12.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        if (currentItem == null) {
                            Text(
                                if (ui.playAlongEnabled) "No label drawn yet.\nTap ▶ Play to begin!"
                                else "No label drawn yet.\nTap Draw Next to begin!",
                                color = BingoColors.Muted,
                                textAlign = TextAlign.Center,
                                fontSize = 14.sp
                            )
                        } else {
                            if (curImgUrl.isNotBlank() && !imgFailed) {
                                AsyncImage(
                                    model = curImgUrl,
                                    contentDescription = currentItem.label,
                                    contentScale = ContentScale.Crop,
                                    onError = { imgFailed = true },
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                listOf(Color(0x33000000), Color(0x66000000), Color(0xE0040710))
                                            )
                                        )
                                )
                            }
                            Column(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(14.dp),
                                verticalArrangement = if (curImgUrl.isNotBlank() && !imgFailed) Arrangement.Bottom else Arrangement.Center,
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(curColColor)
                                            .padding(horizontal = 12.dp, vertical = 3.dp)
                                    ) {
                                        Text(
                                            colFull[curColIdx].ifBlank { colShort[curColIdx] },
                                            color = contrastTextFor(curColColor),
                                            fontWeight = FontWeight.Black,
                                            fontSize = 13.sp
                                        )
                                    }
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(Color(0xFF2563EB))
                                            .padding(horizontal = 10.dp, vertical = 3.dp)
                                    ) {
                                        Text("#${currentItem.number}", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    currentItem.label,
                                    color = if (curImgUrl.isNotBlank() && !imgFailed) Color.White else contrastTextFor(curColColor),
                                    fontSize = 24.sp,
                                    fontWeight = FontWeight.Black,
                                    textAlign = TextAlign.Center,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }

                    val revealSummaryParts = buildList {
                        if (ui.showCallColumn) add(if (ui.waitToShowCallColumn) "Col (wait)" else "Col")
                        if (ui.showCallLabel) add(if (ui.waitToShowCallLabel) "Label (wait)" else "Label")
                        if (ui.showCallNumber) add("#")
                        if (ui.includeCurrentInHistory) add("Recent")
                    }
                    val revealSummaryText = if (revealSummaryParts.isEmpty()) {
                        "Audience Call Reveal · Hidden"
                    } else {
                        "Audience Call Reveal · ${revealSummaryParts.joinToString(" · ")}"
                    }

                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(BingoColors.Elevated.copy(alpha = 0.55f))
                            .border(1.dp, BingoColors.Border, RoundedCornerShape(10.dp))
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { revealExpanded = !revealExpanded }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = if (revealExpanded) "Audience Call Reveal" else revealSummaryText,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (revealExpanded) BingoColors.Muted else BingoColors.Text,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                text = if (revealExpanded) "▴" else "▾",
                                fontSize = 14.sp,
                                color = BingoColors.Muted,
                                modifier = Modifier.padding(start = 8.dp)
                            )
                        }

                        if (revealExpanded) {
                            HorizontalDivider(color = BingoColors.Border)
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 6.dp, vertical = 6.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .clickable { onSetShowCallColumn(!ui.showCallColumn) }
                                            .padding(end = 4.dp)
                                    ) {
                                        Checkbox(
                                            checked = ui.showCallColumn,
                                            onCheckedChange = onSetShowCallColumn
                                        )
                                        Text(
                                            "Show column",
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp,
                                            color = BingoColors.Text
                                        )
                                    }
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .alpha(if (ui.showCallColumn) 1f else 0.5f)
                                            .clickable(enabled = ui.showCallColumn) {
                                                onSetWaitToShowCallColumn(!ui.waitToShowCallColumn)
                                            }
                                            .padding(end = 4.dp)
                                    ) {
                                        Checkbox(
                                            checked = ui.waitToShowCallColumn,
                                            onCheckedChange = onSetWaitToShowCallColumn,
                                            enabled = ui.showCallColumn
                                        )
                                        Text(
                                            "Wait to show column",
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp,
                                            color = BingoColors.Text
                                        )
                                    }
                                }

                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .clickable { onSetShowCallLabel(!ui.showCallLabel) }
                                            .padding(end = 4.dp)
                                    ) {
                                        Checkbox(
                                            checked = ui.showCallLabel,
                                            onCheckedChange = onSetShowCallLabel
                                        )
                                        Text(
                                            "Show label",
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp,
                                            color = BingoColors.Text
                                        )
                                    }
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier
                                            .alpha(if (ui.showCallLabel) 1f else 0.5f)
                                            .clickable(enabled = ui.showCallLabel) {
                                                onSetWaitToShowCallLabel(!ui.waitToShowCallLabel)
                                            }
                                            .padding(end = 4.dp)
                                    ) {
                                        Checkbox(
                                            checked = ui.waitToShowCallLabel,
                                            onCheckedChange = onSetWaitToShowCallLabel,
                                            enabled = ui.showCallLabel
                                        )
                                        Text(
                                            "Wait to show label",
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp,
                                            color = BingoColors.Text
                                        )
                                    }
                                }

                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            onSetShowCallNumber(!ui.showCallNumber)
                                        }
                                        .padding(end = 4.dp)
                                ) {
                                    Checkbox(
                                        checked = ui.showCallNumber,
                                        onCheckedChange = onSetShowCallNumber
                                    )
                                    Text(
                                        "Show #number badge on overlay",
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 13.sp,
                                        color = BingoColors.Text
                                    )
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            onSetIncludeCurrentInHistory(!ui.includeCurrentInHistory)
                                        }
                                        .padding(end = 4.dp)
                                ) {
                                    Checkbox(
                                        checked = ui.includeCurrentInHistory,
                                        onCheckedChange = onSetIncludeCurrentInHistory
                                    )
                                    Text(
                                        "Include current draw in recent calls bar",
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 13.sp,
                                        color = BingoColors.Text
                                    )
                                }

                                val textOnlyCount = remember(lib.items) {
                                    lib.items.count { it.imageRef.isBlank() }
                                }
                                if ((!ui.showCallLabel || ui.waitToShowCallLabel) && textOnlyCount > 0) {
                                    val noun = if (textOnlyCount == 1) "item in this library is" else "items in this library are"
                                    Text(
                                        text = "⚠️ $textOnlyCount $noun text-only (no image) — their labels will still show immediately.",
                                        fontSize = 11.5.sp,
                                        color = Color(0xFFFCD34D),
                                        lineHeight = 15.sp,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 6.dp, vertical = 4.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .background(Color(0x1FFBBF24))
                                            .padding(horizontal = 10.dp, vertical = 6.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 2. PLAY-ALONG HINT (FULL-SCREEN ON PLAY) ====================
            if (ui.playAlongEnabled) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF131C33))
                        .border(1.dp, Color(0xFF253456), RoundedCornerShape(12.dp))
                        .padding(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    Text(
                        "Play-Along Mode is ready! Tap ▶ Play above to switch straight to your full-screen player bingo card and start auto-draws every ${ui.autoDrawSeconds}s.",
                        color = Color(0xFF93C5FD),
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        lineHeight = 18.sp
                    )
                }
            }

            // ==================== 3. LOBBY PLAYERS ROSTER (VISIBLE ON CONTROLS SCREEN BEFORE PLAY) ====================
            if (ui.activeSession != null) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    var showJoinedPlayers by remember { mutableStateOf(true) }
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(
                                    "Joined Players (${ui.lobbyPlayers.size})",
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 15.5.sp
                                )
                                Text(
                                    "Round ${ui.roundNumber}",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            OutlinedButton(
                                onClick = { showJoinedPlayers = !showJoinedPlayers },
                                shape = RoundedCornerShape(8.dp)
                            ) {
                                Text(if (showJoinedPlayers) "Hide" else "Show")
                            }
                        }
                        if (showJoinedPlayers) {
                            if (ui.lobbyPlayers.isEmpty()) {
                                Text(
                                    "No players joined yet. Share the QR code or game code ${ui.activeSession.code}.",
                                    fontSize = 12.5.sp,
                                    color = BingoColors.Muted
                                )
                            } else {
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    ui.lobbyPlayers.forEachIndexed { idx, pl ->
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(if (pl.isHost) Color(0xFF1E3A8A) else BingoColors.Elevated)
                                                .border(
                                                    1.dp,
                                                    if (pl.isHost) Color(0xFF60A5FA) else BingoColors.Border,
                                                    RoundedCornerShape(999.dp)
                                                )
                                                .padding(horizontal = 10.dp, vertical = 4.dp)
                                        ) {
                                            Text(
                                                "${idx + 1}. ${pl.displayName} (${pl.cardCount})",
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = BingoColors.Text
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 4. COLLAPSIBLE PAPER CARD VERIFIER ====================
            if (ui.user?.isPro == true && (lib.paperSeeds.isNotEmpty() || lib.paperSeedCount > 0)) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Verify Paper Card #", fontWeight = FontWeight.ExtraBold, fontSize = 15.5.sp)
                            OutlinedButton(onClick = onTogglePaperVerifier, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showPaperVerifier) "Hide" else "Open")
                            }
                        }

                        if (ui.showPaperVerifier || ui.verifyResult != null) {
                            val bundles = ui.selectedLibrary?.paperBundles.orEmpty()
                            if (bundles.isNotEmpty()) {
                                val selectedSet = ui.activePaperBatches?.toSet()
                                    ?: if (bundles.size == 1) setOf(bundles[0].batchLabel) else emptySet()
                                val needsPick = bundles.size > 1 && selectedSet.isEmpty()
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text(
                                        text = if (needsPick) "Select paper bundle(s) in play:" else "Paper bundle(s) in play:",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (needsPick) Color(0xFFFBBF24) else androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    androidx.compose.foundation.layout.FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        verticalArrangement = Arrangement.spacedBy(4.dp)
                                    ) {
                                        bundles.forEach { b ->
                                            val isSelected = b.batchLabel in selectedSet
                                            FilterChip(
                                                selected = isSelected,
                                                onClick = { onTogglePaperBatch(b.batchLabel) },
                                                label = { Text("${b.displayLabel} (${b.seedCount})", fontSize = 12.sp) }
                                            )
                                        }
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                OutlinedTextField(
                                    value = seedInput,
                                    onValueChange = { seedInput = it },
                                    placeholder = { Text("Card Seed (e.g. 482917)") },
                                    singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                                    keyboardActions = KeyboardActions(
                                        onDone = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onNext = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onGo = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        },
                                        onSend = {
                                            onVerify(seedInput)
                                            dismissKeyboard()
                                        }
                                    ),
                                    modifier = Modifier
                                        .weight(1f)
                                        .onPreviewKeyEvent { ev ->
                                            if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                                if (ev.type == KeyEventType.KeyUp) {
                                                    onVerify(seedInput)
                                                    dismissKeyboard()
                                                }
                                                true
                                            } else {
                                                false
                                            }
                                        }
                                )
                                Button(
                                    onClick = {
                                        onVerify(seedInput)
                                        dismissKeyboard()
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Success, contentColor = Color(0xFF052E16)),
                                    shape = RoundedCornerShape(10.dp)
                                ) { Text("Verify", fontWeight = FontWeight.Black) }
                            }

                            ui.verifyResult?.let { vr ->
                                val isWin = vr.hasBingo
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (isWin) BingoColors.Success.copy(alpha = 0.18f) else BingoColors.Danger.copy(alpha = 0.16f))
                                        .border(1.dp, if (isWin) BingoColors.Success else BingoColors.Danger, RoundedCornerShape(10.dp))
                                        .padding(12.dp)
                                ) {
                                    Column {
                                        val src = vr.sourceLabel?.let { " ($it)" }.orEmpty()
                                        Text(
                                            when {
                                                !vr.isRegistered -> "Unregistered Card #${vr.seed}"
                                                isWin -> "🎉 BINGO! Card #${vr.seed}$src"
                                                else -> "No Bingo — Card #${vr.seed}$src"
                                            },
                                            fontWeight = FontWeight.ExtraBold,
                                            color = if (isWin) Color(0xFFA7F3D0) else Color(0xFFFCA5A5)
                                        )
                                        Text(
                                            when {
                                                !vr.isRegistered -> "This seed is not in the registered paper or phone card ledger."
                                                isWin -> "Winning line(s): ${if (vr.winningLines.size > 1) "Multiple" else vr.winningLines.firstOrNull()?.name.orEmpty()}"
                                                else -> "${vr.totalMatched} of 25 spaces matched so far."
                                            },
                                            fontSize = 12.5.sp,
                                            color = BingoColors.Text
                                        )
                                        Spacer(Modifier.height(6.dp))
                                        TextButton(onClick = { seedInput = ""; onDismissVerify() }) {
                                            Text("Dismiss Overlay & Clear", color = BingoColors.Muted)
                                        }
                                    }
                                }

                                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                        for (c in 0 until 5) {
                                            Box(
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .clip(RoundedCornerShape(5.dp))
                                                    .background(colColors[c])
                                                    .padding(vertical = 3.dp),
                                                contentAlignment = Alignment.Center
                                            ) {
                                                Text(colShort[c], color = contrastTextFor(colColors[c]), fontWeight = FontWeight.Black, fontSize = 11.sp)
                                            }
                                        }
                                    }
                                    for (r in 0 until 5) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                            for (c in 0 until 5) {
                                                val cell = vr.card.cells[r * 5 + c]
                                                val bg = when {
                                                    cell.inWinningLine -> BingoColors.Warn.copy(alpha = 0.35f)
                                                    cell.matched -> BingoColors.Success.copy(alpha = 0.28f)
                                                    else -> BingoColors.Bg
                                                }
                                                Box(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .height(40.dp)
                                                        .clip(RoundedCornerShape(5.dp))
                                                        .background(bg)
                                                        .border(
                                                            1.dp,
                                                            when {
                                                                cell.inWinningLine -> BingoColors.Warn
                                                                cell.matched -> BingoColors.Success
                                                                else -> BingoColors.Border
                                                            },
                                                            RoundedCornerShape(5.dp)
                                                        )
                                                        .padding(2.dp),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Text(
                                                        if (cell.isFree) "FREE" else cell.label,
                                                        fontSize = 9.5.sp,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis,
                                                        textAlign = TextAlign.Center,
                                                        lineHeight = 11.sp
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ==================== 5. COLLAPSIBLE FLASHBOARD ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("Flashboard", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                            OutlinedButton(onClick = onToggleFlashboard, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showFlashboard) "Hide" else "Show")
                            }
                        }

                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(Color.Black)
                                .padding(6.dp),
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            for (c in 0 until 5) {
                                val colDrawnCount = part.columns[c].count { calledSet.contains(BingoPrng.getItemKey(it)) }
                                val hdrTextColor = contrastTextFor(colColors[c])
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(5.dp))
                                            .background(colColors[c])
                                            .padding(horizontal = 4.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(
                                            colShort[c],
                                            color = hdrTextColor,
                                            fontWeight = FontWeight.Black,
                                            fontSize = 11.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            textAlign = TextAlign.Center,
                                            modifier = Modifier.weight(1f)
                                        )
                                        Text(
                                            colDrawnCount.toString(),
                                            color = hdrTextColor.copy(alpha = 0.78f),
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 9.5.sp,
                                            maxLines = 1
                                        )
                                    }
                                    if (ui.showFlashboard) {
                                        part.columns[c].forEach { item ->
                                            val k = BingoPrng.getItemKey(item)
                                            val called = calledSet.contains(k)
                                            val latest = k == currentKey
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(4.dp))
                                                    .background(if (called) colColors[c] else Color.Black)
                                                    .border(
                                                        if (latest) 2.dp else 1.dp,
                                                        if (latest) Color.White else Color(0xFF1F2937),
                                                        RoundedCornerShape(4.dp)
                                                    )
                                                    .padding(horizontal = 3.dp, vertical = 3.dp)
                                            ) {
                                                Text(
                                                    item.label,
                                                    color = if (called) hdrTextColor else Color(0xFF8B95A7),
                                                    fontSize = 9.5.sp,
                                                    lineHeight = 11.sp,
                                                    fontWeight = if (called) FontWeight.Bold else FontWeight.Normal,
                                                    maxLines = 2,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

            // ==================== 6. COLLAPSIBLE DRAWN HISTORY ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text("Drawn History", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                                Text("${drawnItems.size} item(s) · newest first", fontSize = 12.sp, color = BingoColors.Muted)
                            }
                            OutlinedButton(onClick = onToggleHistory, shape = RoundedCornerShape(8.dp)) {
                                Text(if (ui.showHistory) "Hide" else "Show")
                            }
                        }

                        if (ui.showHistory) {
                            if (drawnItems.isEmpty()) {
                                Text("No labels drawn yet.", color = BingoColors.Muted, fontSize = 13.sp)
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    for (i in drawnItems.indices.reversed()) {
                                        val it = drawnItems[i]
                                        val k = BingoPrng.getItemKey(it)
                                        val cIdx = ((part.columnByKey[k] ?: 1) - 1).coerceIn(0, 4)
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(BingoColors.Elevated)
                                                .border(
                                                    1.dp,
                                                    if (i == drawnItems.lastIndex) BingoColors.Primary else BingoColors.Border,
                                                    RoundedCornerShape(8.dp)
                                                )
                                                .padding(horizontal = 10.dp, vertical = 7.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            Text("#${i + 1}", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = BingoColors.Muted)
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .background(colColors[cIdx])
                                                    .padding(horizontal = 8.dp, vertical = 1.dp)
                                            ) {
                                                Text(colShort[cIdx], color = contrastTextFor(colColors[cIdx]), fontWeight = FontWeight.Black, fontSize = 11.sp)
                                            }
                                            Text(it.label, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.5.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

            // ==================== 7. ROOM CODE & PLAYERS ====================
            Card(
                colors = CardDefaults.cardColors(containerColor = BingoColors.Card),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("📱 Room Code & Players", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                    if (canDisableElectronic) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    "Disable electronic participation",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.5.sp
                                )
                                Text(
                                    "Paper cards only — hides QR code, join link, and room code on TV/display.",
                                    fontSize = 11.5.sp,
                                    color = BingoColors.Muted
                                )
                            }
                            Switch(
                                checked = !ui.showQrLobby,
                                onCheckedChange = { onSetShowQrLobby(!it) }
                            )
                        }
                    }
                    val sess = ui.activeSession
                    if (sess == null) {
                        Button(
                            onClick = { onPublishCode(false) },
                            enabled = !ui.busy,
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.Share, null, Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                if (!electronicDisabled) "Publish Game Code & Show QR" else "Start Session",
                                fontWeight = FontWeight.Bold
                            )
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(BingoColors.Bg)
                                .border(1.5.dp, BingoColors.Primary.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                                .padding(14.dp)
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column {
                                        Text("ACTIVE CODE", fontSize = 11.sp, color = BingoColors.Muted, fontWeight = FontWeight.Bold)
                                        Text(
                                            sess.code,
                                            fontSize = 30.sp,
                                            fontWeight = FontWeight.Black,
                                            fontFamily = FontFamily.Monospace,
                                            letterSpacing = 4.sp,
                                            color = Color(0xFF93C5FD)
                                        )
                                    }
                                    if (!electronicDisabled) {
                                        Button(onClick = { onShowQr(true) }, shape = RoundedCornerShape(9.dp)) {
                                            Icon(Icons.Default.Share, null, Modifier.size(18.dp))
                                            Spacer(Modifier.width(4.dp))
                                            Text("Show QR")
                                        }
                                    }
                                }
                                val paperCardCnt = maxOf(ui.sessionSeedCounts.paper, lib.paperSeeds.size)
                                val showPaperCards = ui.user?.isPro == true || paperCardCnt > 0
                                val statusSuffix = if (electronicDisabled) {
                                    "Paper cards only"
                                } else if (sess.started || drawnItems.isNotEmpty()) {
                                    "Locked (Started)"
                                } else {
                                    "Open for Joins"
                                }
                                Text(
                                    "${ui.sessionSeedCounts.mobile} phone card(s)${if (showPaperCards) " · $paperCardCnt paper card(s)" else ""} · $statusSuffix",
                                    fontSize = 12.sp,
                                    color = BingoColors.Muted
                                )
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    OutlinedButton(
                                        onClick = { confirmEndCode = true },
                                        enabled = !ui.busy,
                                        modifier = Modifier.weight(1f),
                                        shape = RoundedCornerShape(9.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFCA5A5))
                                    ) {
                                        Text("End Session", fontWeight = FontWeight.Bold, maxLines = 1)
                                    }

                                    Box {
                                        IconButton(onClick = { showOverflowMenu = true }) {
                                            Icon(
                                                Icons.Filled.MoreVert,
                                                contentDescription = "More room actions",
                                                tint = BingoColors.Text
                                            )
                                        }
                                        DropdownMenu(
                                            expanded = showOverflowMenu,
                                            onDismissRequest = { showOverflowMenu = false }
                                        ) {
                                            DropdownMenuItem(
                                                text = {
                                                    Column {
                                                        Text(
                                                            if (ui.roundWinners.isNotEmpty()) "\uD83C\uDFC6 End Round" else "End Round",
                                                            fontWeight = FontWeight.SemiBold,
                                                            color = Color(0xFFFDE68A)
                                                        )
                                                        Text("Show round winners & summary on display", fontSize = 11.sp, color = BingoColors.Muted)
                                                    }
                                                },
                                                onClick = {
                                                    showOverflowMenu = false
                                                    confirmEndRoundPanel = true
                                                }
                                            )
                                            DropdownMenuItem(
                                                text = {
                                                    Column {
                                                        Text("Reset Board (Keep Cards)", fontWeight = FontWeight.SemiBold)
                                                        Text("Clears draws & phone daubs, keeps same cards", fontSize = 11.sp, color = BingoColors.Muted)
                                                    }
                                                },
                                                onClick = {
                                                    showOverflowMenu = false
                                                    if (ui.roundWinners.isNotEmpty() && !ui.roundSummaryMode) {
                                                        onResetBoardKeepCards()
                                                    } else if (drawnItems.isNotEmpty()) {
                                                        confirmReset = true
                                                    } else {
                                                        onResetBoardKeepCards()
                                                    }
                                                }
                                            )
                                            DropdownMenuItem(
                                                text = {
                                                    Column {
                                                        Text("New Round (New Cards)", fontWeight = FontWeight.SemiBold)
                                                        Text("Deals fresh phone cards, keeps room code", fontSize = 11.sp, color = BingoColors.Muted)
                                                    }
                                                },
                                                onClick = {
                                                    showOverflowMenu = false
                                                    if (ui.roundWinners.isNotEmpty() && !ui.roundSummaryMode) {
                                                        onStartNewRound()
                                                    } else if (drawnItems.isNotEmpty()) {
                                                        confirmNewRound = true
                                                    } else {
                                                        onStartNewRound()
                                                    }
                                                }
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
        }
    }

    // Confirmations
    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text("Reset Board (Keep Cards)?") },
            text = { Text("Clear all ${drawnItems.size} drawn items and phone daubs? Players keep their current cards and advance to the next round.") },
            confirmButton = {
                TextButton(onClick = { confirmReset = false; onResetBoardKeepCards() }) {
                    Text("Reset Board", color = BingoColors.Warn, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text("Cancel") } }
        )
    }

    if (confirmNewRound) {
        AlertDialog(
            onDismissRequest = { confirmNewRound = false },
            title = { Text("New Round (New Cards)?") },
            text = { Text("Clear all ${drawnItems.size} drawn labels and deal fresh cards to players? The room code stays the same.") },
            confirmButton = {
                TextButton(onClick = { confirmNewRound = false; onStartNewRound() }) {
                    Text("New Round", color = BingoColors.Primary, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmNewRound = false }) { Text("Cancel") } }
        )
    }

    if (confirmEndRoundPanel) {
        AlertDialog(
            onDismissRequest = { confirmEndRoundPanel = false },
            title = { Text("End Current Round?") },
            text = { Text("This stops timed draws and displays the Round Summary on the TV. Your Chromecast stays connected.") },
            confirmButton = {
                TextButton(onClick = { confirmEndRoundPanel = false; onEndRoundWithTrophy() }) {
                    Text("End Round", color = Color(0xFFFBBF24), fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmEndRoundPanel = false }) { Text("Cancel") } }
        )
    }

    if (confirmEndCode && ui.activeSession != null) {
        AlertDialog(
            onDismissRequest = { confirmEndCode = false },
            title = { Text("End Session ${ui.activeSession.code}?") },
            text = { Text("Ending this session disconnects active players/displays, and phone cards issued for ${ui.activeSession.code} will no longer verify.") },
            confirmButton = {
                TextButton(onClick = { confirmEndCode = false; onEndCode(ui.activeSession.code) }) {
                    Text("End Session", color = BingoColors.Danger, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmEndCode = false }) { Text("Cancel") } }
        )
    }

    if (confirmStartNewEndingOther && otherActiveSession != null) {
        AlertDialog(
            onDismissRequest = { confirmStartNewEndingOther = false },
            title = { Text("End Session ${otherActiveSession.code}?") },
            text = {
                Text("Starting a new session on \"${lib.name}\" will end session ${otherActiveSession.code} and disconnect active players/displays.")
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmStartNewEndingOther = false
                    onStartNewSessionEndingOther(otherActiveSession.code)
                }) {
                    Text("End & Start New", color = BingoColors.Danger, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = { TextButton(onClick = { confirmStartNewEndingOther = false }) { Text("Cancel") } }
        )
    }

    // Full-screen QR Code Modal Sheet
    if (ui.showQrSheet && ui.activeSession != null) {
        val code = ui.activeSession.code
        val joinUrl = buildJoinUrl(code)
        val qrBitmap = remember(joinUrl) { QrBitmapGenerator.generate(joinUrl, 720) }

        ModalBottomSheet(
            onDismissRequest = { onShowQr(false) },
            containerColor = BingoColors.Card
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp, vertical = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(lib.name, color = Color(0xFF93C5FD), fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Text("Scan to Get Your Bingo Card", fontWeight = FontWeight.ExtraBold, fontSize = 20.sp)
                if (qrBitmap != null) {
                    Box(
                        modifier = Modifier
                            .size(250.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color.White)
                            .padding(10.dp)
                    ) {
                        Image(
                            bitmap = qrBitmap.asImageBitmap(),
                            contentDescription = "Join QR Code $code",
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }
                Text(
                    code,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 38.sp,
                    fontWeight = FontWeight.Black,
                    letterSpacing = 6.sp,
                    color = Color(0xFFFBBF24)
                )
                Text(joinUrl, fontFamily = FontFamily.Monospace, fontSize = 12.sp, color = BingoColors.Muted, textAlign = TextAlign.Center)
                Button(onClick = { onShowQr(false) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Done")
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    // Unified Game, Play-Along & TV Display Settings Sheet
    if (ui.showCastSettingsSheet) {
        val ds = ui.displaySettings
        val canSellCards = ui.user?.canSellCards == true || ui.user?.entitlements?.canSellDigitalCards == true
        var priceText by remember(ds.cardPriceCents) {
            mutableStateOf(
                if (ds.cardPriceCents <= 0) "0.00"
                else String.format(Locale.US, "%.2f", ds.cardPriceCents / 100.0)
            )
        }
        val gameAlreadyStarted = ui.drawnKeys.isNotEmpty() || (ui.activeSession?.started == true)
        val alreadySeatedAsHost = ui.lobbyPlayers.any { it.isHost }
        val playAlongEligible = ds.cardPriceCents == 0 && (!gameAlreadyStarted || alreadySeatedAsHost)

        ModalBottomSheet(
            onDismissRequest = { onShowCastSettings(false) },
            containerColor = BingoColors.Card
        ) {
            val sheetView = LocalView.current
            val sheetFocusManager = LocalFocusManager.current
            val sheetKeyboardController = LocalSoftwareKeyboardController.current
            val sheetDismissKeyboard = {
                sheetFocusManager.clearFocus(force = true)
                sheetKeyboardController?.hide()
                val imm = sheetView.context.getSystemService(Context.INPUT_METHOD_SERVICE)
                    as? InputMethodManager
                imm?.hideSoftInputFromWindow(sheetView.windowToken, 0)
                imm?.hideSoftInputFromWindow(sheetView.rootView.windowToken, 0)
                sheetView.clearFocus()
            }
            val commitPrice = {
                val parsed = priceText.toDoubleOrNull() ?: 0.0
                val cents = if (parsed <= 0.0) 0 else (parsed * 100).roundToInt().coerceIn(100, 50000)
                priceText = String.format(Locale.US, "%.2f", cents / 100.0)
                onUpdateGamePricing(cents, ds.maxCardsPerPlayer)
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Text("Game & TV Display Settings", fontWeight = FontWeight.ExtraBold, fontSize = 18.sp)

                // ---- SECTION A: GAME SETTINGS ----
                Text("GAME SETTINGS", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                // Max Cards per Player stepper (1..20)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        if (canSellCards) "Max Cards per Player" else "Cards per Player",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { onUpdateGamePricing(ds.cardPriceCents, ds.maxCardsPerPlayer - 1) },
                            enabled = ds.maxCardsPerPlayer > 1,
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("−") }
                        Text(
                            ds.maxCardsPerPlayer.toString(),
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Black,
                            fontSize = 16.sp
                        )
                        OutlinedButton(
                            onClick = { onUpdateGamePricing(ds.cardPriceCents, ds.maxCardsPerPlayer + 1) },
                            enabled = ds.maxCardsPerPlayer < 20,
                            shape = RoundedCornerShape(8.dp)
                        ) { Text("+") }
                    }
                }

                // Price per Card (only visible for authorized card sellers)
                if (canSellCards) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Price per Card (USD)", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            FilterChip(
                                selected = ds.cardPriceCents == 0,
                                onClick = {
                                    priceText = "0.00"
                                    onUpdateGamePricing(0, ds.maxCardsPerPlayer)
                                },
                                label = { Text("Free (\$0.00)") }
                            )
                            OutlinedTextField(
                                value = priceText,
                                onValueChange = { priceText = it },
                                prefix = { Text("$") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(
                                    onDone = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onNext = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onGo = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    },
                                    onSend = {
                                        commitPrice()
                                        sheetDismissKeyboard()
                                    }
                                ),
                                modifier = Modifier
                                    .weight(1f)
                                    .onPreviewKeyEvent { ev ->
                                        if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                            if (ev.type == KeyEventType.KeyUp) {
                                                commitPrice()
                                                sheetDismissKeyboard()
                                            }
                                            true
                                        } else {
                                            false
                                        }
                                    }
                            )
                            Button(
                                onClick = {
                                    commitPrice()
                                    sheetDismissKeyboard()
                                },
                                shape = RoundedCornerShape(9.dp)
                            ) { Text("Set") }
                        }
                    }
                }

                // ---- SECTION B: TIMED DRAWS & PLAY-ALONG ----
                HorizontalDivider(color = BingoColors.Border)
                Text("TIMED DRAWS & PLAY-ALONG", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Timed Draws",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                        if (ui.playAlongEnabled) {
                            Text("Always on while playing along.", fontSize = 12.sp, color = BingoColors.Muted)
                        }
                    }
                    Switch(
                        checked = ui.timedDrawsEnabled || ui.playAlongEnabled,
                        onCheckedChange = onSetTimedDrawsEnabled,
                        enabled = !ui.playAlongEnabled
                    )
                }

                if (ui.timedDrawsEnabled || ui.playAlongEnabled) {
                    var autoSlider by remember(ui.autoDrawSeconds) {
                        mutableStateOf(ui.autoDrawSeconds.coerceIn(5, 60).toFloat())
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            "Auto-Draw Timer · ${autoSlider.roundToInt()}s",
                            fontWeight = FontWeight.Bold,
                            fontSize = 13.5.sp,
                            color = BingoColors.Text
                        )
                        Slider(
                            value = autoSlider,
                            onValueChange = { autoSlider = it },
                            onValueChangeFinished = { onSetAutoDrawSeconds(autoSlider.roundToInt().coerceIn(5, 60)) },
                            valueRange = 5f..60f,
                            steps = 10
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(5, 15, 30, 60).forEach { preset ->
                                FilterChip(
                                    selected = ui.autoDrawSeconds == preset,
                                    onClick = {
                                        autoSlider = preset.toFloat()
                                        onSetAutoDrawSeconds(preset)
                                    },
                                    label = { Text("${preset}s") }
                                )
                            }
                        }
                    }
                }

                val hostNameLocked = ui.playAlongEnabled
                if (playAlongEligible || ui.playAlongEnabled) {
                    OutlinedTextField(
                        value = ui.hostPlayerName,
                        onValueChange = { onSetHostPlayerName(it.take(15)) },
                        label = { Text("Your Player Name") },
                        enabled = !hostNameLocked,
                        supportingText = if (hostNameLocked) {
                            { Text("To change it, turn off \"I want to play too\" and rejoin.") }
                        } else null,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Text, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(
                            onDone = { sheetDismissKeyboard() },
                            onNext = { sheetDismissKeyboard() },
                            onGo = { sheetDismissKeyboard() },
                            onSend = { sheetDismissKeyboard() }
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .onPreviewKeyEvent { ev ->
                                if (ev.key == Key.Enter || ev.key == Key.NumPadEnter) {
                                    if (ev.type == KeyEventType.KeyUp) {
                                        sheetDismissKeyboard()
                                    }
                                    true
                                } else {
                                    false
                                }
                            }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "I want to play too",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                        if (!playAlongEligible && !ui.playAlongEnabled) {
                            val reason = when {
                                gameAlreadyStarted ->
                                    "Cannot join after the game has started."
                                else ->
                                    "Only available for free games (\$0.00)."
                            }
                            Text(reason, fontSize = 12.sp, color = BingoColors.Muted)
                        } else if (!ui.playAlongEnabled && ui.hostPlayerName.isBlank()) {
                            Text("Enter your name above to join.", fontSize = 12.sp, color = BingoColors.Muted)
                        }
                    }
                    Switch(
                        checked = ui.playAlongEnabled,
                        onCheckedChange = onSetPlayAlongEnabled,
                        enabled = (playAlongEligible && (ui.hostPlayerName.isNotBlank() || alreadySeatedAsHost)) || ui.playAlongEnabled
                    )
                }

                val hasEnoughForNoFree = lib.items.size >= 25
                val freeSpaceLocked = !hasEnoughForNoFree || drawnItems.isNotEmpty() || ui.lobbyPlayers.isNotEmpty()
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Include FREE Space",
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp
                        )
                        if (!hasEnoughForNoFree) {
                            Text("Add at least 25 items to play without a FREE space.", fontSize = 12.sp, color = BingoColors.Muted)
                        } else if (drawnItems.isNotEmpty() || ui.lobbyPlayers.isNotEmpty()) {
                            Text("Locked once players join or the round starts.", fontSize = 12.sp, color = BingoColors.Muted)
                        }
                    }
                    Switch(
                        checked = ui.sessionHasFreeSpace,
                        onCheckedChange = onSetSessionHasFreeSpace,
                        enabled = !freeSpaceLocked
                    )
                }

                // ---- SECTION C: TV DISPLAY SETTINGS ----
                HorizontalDivider(color = BingoColors.Border)
                Text("TV DISPLAY SETTINGS", fontSize = 11.5.sp, fontWeight = FontWeight.Black, color = Color(0xFF93C5FD))

                Text("Stage Theme", fontWeight = FontWeight.Bold, fontSize = 13.5.sp, color = BingoColors.Text)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("dark" to "Dark", "light" to "Light", "hall" to "Bingo Hall").forEach { (id, lbl) ->
                        Button(
                            onClick = { onUpdateDisplaySettings { it.copy(theme = id) } },
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (ds.theme == id) BingoColors.Primary else BingoColors.Elevated
                            ),
                            shape = RoundedCornerShape(9.dp)
                        ) { Text(lbl, fontSize = 12.5.sp) }
                    }
                }

                var sliderScale by remember(ds.boardFontScale) {
                    mutableStateOf(ds.boardFontScale.toFloat().coerceIn(0.5f, 2.0f))
                }
                val pct = (sliderScale * 100).roundToInt()
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        "Flashboard Font Size · $pct%",
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.5.sp,
                        color = BingoColors.Text
                    )
                    Slider(
                        value = sliderScale,
                        onValueChange = { v ->
                            sliderScale = ((v * 20).roundToInt() / 20f).coerceIn(0.5f, 2.0f)
                        },
                        onValueChangeFinished = {
                            val snapped = (sliderScale * 20).roundToInt() / 20.0
                            onUpdateDisplaySettings { it.copy(boardFontScale = snapped) }
                        },
                        valueRange = 0.5f..2.0f
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Enable BINGO Flash on TV", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Switch(
                        checked = ds.enableBingoFlash,
                        onCheckedChange = { enabled ->
                            onUpdateDisplaySettings { it.copy(enableBingoFlash = enabled) }
                        }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Show Verified Card on TV", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Switch(
                        checked = ds.showVerifiedCardOnDisplay,
                        onCheckedChange = { enabled ->
                            onUpdateDisplaySettings { it.copy(showVerifiedCardOnDisplay = enabled) }
                        }
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Disqualify Card on False Bingo", fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Switch(
                        checked = ds.disqualifyOnFalseBingo,
                        onCheckedChange = { enabled ->
                            onUpdateDisplaySettings { it.copy(disqualifyOnFalseBingo = enabled) }
                        }
                    )
                }

                Button(onClick = { onShowCastSettings(false) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Close")
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }
}

@Composable
private fun StatTile(label: String, value: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(BingoColors.Elevated)
            .border(1.dp, BingoColors.Border, RoundedCornerShape(10.dp))
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(value, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, fontFamily = FontFamily.Monospace)
        Text(label.uppercase(), fontSize = 10.sp, color = BingoColors.Muted, fontWeight = FontWeight.Bold)
    }
}

@Composable
internal fun OpenInBrowserIcon(
    tint: Color,
    modifier: Modifier = Modifier
) {
    Canvas(modifier = modifier.size(22.dp)) {
        val strokeW = size.width * 0.095f
        // Outer rounded box with top-right corner open via lines
        val left = size.width * 0.14f
        val top = size.height * 0.22f
        val right = size.width * 0.78f
        val bottom = size.height * 0.86f
        // Bottom + Left + partial Top + partial Right
        drawLine(color = tint, start = Offset(left, bottom), end = Offset(right, bottom), strokeWidth = strokeW, cap = StrokeCap.Round)
        drawLine(color = tint, start = Offset(left, bottom), end = Offset(left, top), strokeWidth = strokeW, cap = StrokeCap.Round)
        drawLine(color = tint, start = Offset(left, top), end = Offset(size.width * 0.48f, top), strokeWidth = strokeW, cap = StrokeCap.Round)
        drawLine(color = tint, start = Offset(right, bottom), end = Offset(right, size.height * 0.52f), strokeWidth = strokeW, cap = StrokeCap.Round)
        // Diagonal arrow to top-right
        val tip = Offset(size.width * 0.88f, size.height * 0.12f)
        drawLine(color = tint, start = Offset(size.width * 0.45f, size.height * 0.55f), end = tip, strokeWidth = strokeW, cap = StrokeCap.Round)
        drawLine(color = tint, start = Offset(size.width * 0.62f, size.height * 0.12f), end = tip, strokeWidth = strokeW, cap = StrokeCap.Round)
        drawLine(color = tint, start = Offset(size.width * 0.88f, size.height * 0.38f), end = tip, strokeWidth = strokeW, cap = StrokeCap.Round)
    }
}

@Composable
private fun CastConnectedIcon(
    connected: Boolean,
    modifier: Modifier = Modifier
) {
    val activeColor = if (connected) Color(0xFF60A5FA) else Color(0xFF94A3B8)
    Canvas(modifier = modifier.size(24.dp)) {
        val strokeW = size.width * 0.085f
        val corner = CornerRadius(size.width * 0.10f, size.width * 0.10f)
        // Outer TV frame
        drawRoundRect(
            color = activeColor,
            topLeft = Offset(size.width * 0.06f, size.height * 0.16f),
            size = Size(size.width * 0.88f, size.height * 0.68f),
            cornerRadius = corner,
            style = Stroke(width = strokeW)
        )
        // Filled inner screen when connected
        if (connected) {
            drawRoundRect(
                color = activeColor.copy(alpha = 0.85f),
                topLeft = Offset(size.width * 0.18f, size.height * 0.28f),
                size = Size(size.width * 0.64f, size.height * 0.44f),
                cornerRadius = CornerRadius(size.width * 0.04f, size.width * 0.04f)
            )
        }
        // Cast corner waves (bottom-left)
        val dotRadius = size.width * 0.06f
        val origin = Offset(size.width * 0.08f, size.height * 0.86f)
        drawCircle(
            color = if (connected) Color(0xFF0B1020) else activeColor,
            radius = dotRadius * 1.9f,
            center = origin
        )
        drawCircle(color = activeColor, radius = dotRadius, center = origin)
        drawArc(
            color = activeColor,
            startAngle = -90f,
            sweepAngle = 90f,
            useCenter = false,
            topLeft = Offset(origin.x - size.width * 0.22f, origin.y - size.width * 0.22f),
            size = Size(size.width * 0.44f, size.width * 0.44f),
            style = Stroke(width = strokeW * 0.85f)
        )
        drawArc(
            color = activeColor,
            startAngle = -90f,
            sweepAngle = 90f,
            useCenter = false,
            topLeft = Offset(origin.x - size.width * 0.36f, origin.y - size.width * 0.36f),
            size = Size(size.width * 0.72f, size.width * 0.72f),
            style = Stroke(width = strokeW * 0.85f)
        )
    }
}

@Composable
private fun PlayAlongPlayerView(
    ui: CallerUiState,
    cast: CastUiState,
    libName: String,
    libItems: List<com.spotlightbingo.caller.core.BingoItem>,
    hasFreeSpace: Boolean,
    colShort: List<String>,
    colColors: List<Color>,
    drawnCount: Int,
    minDrawsForBingo: Int,
    onToggleHostCardDaub: (Long, String) -> Unit,
    onSubmitHostBingo: () -> Unit,
    onKeepPlayingAfterBingo: () -> Unit,
    onEndRoundWithTrophy: () -> Unit,
    onToggleHostPause: () -> Unit,
    onDismissPauseOverlay: () -> Unit,
    onExitPlayAlongSeat: () -> Unit,
    onDisconnectAndEndPlayAlong: () -> Unit,
    onExitPlayAlongToPanel: () -> Unit
) {
    val pBg = Color(0xFF0B1020)
    val pSurface = Color(0xFF131C33)
    val pBorder = Color(0xFF253456)

    var showCastDisconnectConfirm by remember { mutableStateOf(false) }
    var showEndRoundConfirm by remember { mutableStateOf(false) }
    val webViewHolder = remember {
        object {
            var view: android.webkit.WebView? = null
        }
    }
    val latestUi by rememberUpdatedState(ui)
    val latestGamePaused by rememberUpdatedState(ui.gamePaused)
    val latestHostWonSeeds by rememberUpdatedState(ui.hostWonSeeds)
    val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE

    LaunchedEffect(ui.gamePaused) {
        webViewHolder.view?.evaluateJavascript(
            "window.__setHostPaused && window.__setHostPaused(${ui.gamePaused});",
            null
        )
    }

    LaunchedEffect(ui.hostWonSeeds) {
        if (ui.hostWonSeeds.isNotEmpty()) {
            val csv = ui.hostWonSeeds.joinToString(",")
            webViewHolder.view?.evaluateJavascript(
                "window.__syncHostWonSeeds && window.__syncHostWonSeeds([$csv]);",
                null
            )
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            val wv = webViewHolder.view
            webViewHolder.view = null
            wv?.stopLoading()
            wv?.destroy()
        }
    }

    // Intercept system Back button to return cleanly to Host Controls without losing cards
    BackHandler(enabled = true) {
        if (ui.postBingoWinner == null) {
            onExitPlayAlongToPanel()
        }
    }

    // Movable WebView content so rotating between portrait and landscape keeps the live card state
    val webViewContent = remember {
        movableContentOf {
            val curUi = latestUi
            val activeCode = curUi.activeSession?.code
            val activeToken = curUi.hostPlayerToken
            if (activeCode == null || activeToken == null || curUi.hostSeeds.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(pBg),
                    contentAlignment = Alignment.Center
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.padding(24.dp)
                    ) {
                        CircularProgressIndicator(color = Color(0xFF60A5FA))
                        Text(
                            "Dealing your bingo card…",
                            color = Color(0xFF94A3B8),
                            fontSize = 14.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            } else {
                val webCtx = androidx.compose.ui.platform.LocalContext.current
                val playBase = remember(activeCode) {
                    com.spotlightbingo.caller.data.TokenStore(webCtx).getEffectivePlayBaseUrl().trimEnd('/')
                }
                val allowedPlayHost = remember(playBase) { android.net.Uri.parse(playBase).host.orEmpty() }
                val encodedCode = android.net.Uri.encode(activeCode)
                val encodedToken = android.net.Uri.encode(activeToken)
                val encodedName = android.net.Uri.encode(curUi.hostPlayerName.trim().ifBlank { "Host" })
                val encodedSeeds = android.net.Uri.encode(curUi.hostSeeds.joinToString(","))
                val embeddedUrl = "$playBase/play/?code=$encodedCode&embedded=1&hostName=$encodedName&hostSeeds=$encodedSeeds#hostToken=$encodedToken"

                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        android.webkit.WebView(ctx).apply {
                            layoutParams = android.view.ViewGroup.LayoutParams(
                                android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                                android.view.ViewGroup.LayoutParams.MATCH_PARENT
                            )
                            isFocusable = true
                            isFocusableInTouchMode = true
                            setBackgroundColor(0xFF0B1020.toInt())
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.useWideViewPort = true
                            settings.loadWithOverviewMode = true
                            settings.cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
                            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.safeBrowsingEnabled = true
                            @Suppress("DEPRECATION")
                            settings.allowFileAccessFromFileURLs = false
                            @Suppress("DEPRECATION")
                            settings.allowUniversalAccessFromFileURLs = false
                            webViewClient = object : android.webkit.WebViewClient() {
                                override fun shouldOverrideUrlLoading(
                                    view: android.webkit.WebView?,
                                    request: android.webkit.WebResourceRequest?
                                ): Boolean {
                                    val reqUrl = request?.url ?: return true
                                    return !(reqUrl.scheme.equals("https", ignoreCase = true) &&
                                        reqUrl.host.equals(allowedPlayHost, ignoreCase = true))
                                }

                                override fun onPageFinished(view: android.webkit.WebView?, url: String?) {
                                    super.onPageFinished(view, url)
                                    val loaded = url?.let { android.net.Uri.parse(it) }
                                    if (loaded != null &&
                                        loaded.scheme.equals("https", ignoreCase = true) &&
                                        loaded.host.equals(allowedPlayHost, ignoreCase = true)
                                    ) {
                                        view?.evaluateJavascript(
                                            "window.__setHostPaused && window.__setHostPaused($latestGamePaused);",
                                            null
                                        )
                                        if (latestHostWonSeeds.isNotEmpty()) {
                                            val csv = latestHostWonSeeds.joinToString(",")
                                            view?.evaluateJavascript(
                                                "window.__syncHostWonSeeds && window.__syncHostWonSeeds([$csv]);",
                                                null
                                            )
                                        }
                                    }
                                }
                            }
                            webChromeClient = android.webkit.WebChromeClient()
                            webViewHolder.view = this
                        }
                    },
                    update = { wv ->
                        webViewHolder.view = wv
                        if ((wv.tag as? String) != embeddedUrl) {
                            wv.tag = embeddedUrl
                            wv.loadUrl(embeddedUrl)
                        }
                    },
                    onRelease = { wv ->
                        if (webViewHolder.view === wv) {
                            webViewHolder.view = null
                        }
                        wv.stopLoading()
                        wv.destroy()
                    }
                )
            }
        }
    }

    if (isLandscape) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .background(pBg)
                .statusBarsPadding()
                .navigationBarsPadding()
        ) {
            // ==================== LANDSCAPE LEFT-HAND ICON RAIL ====================
            Column(
                modifier = Modifier
                    .width(60.dp)
                    .fillMaxHeight()
                    .background(pSurface)
                    .padding(vertical = 8.dp, horizontal = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                // 1. Compact Room Code pill
                ui.activeSession?.code?.let { code ->
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x333B82F6))
                            .border(1.dp, Color(0x8C60A5FA), RoundedCornerShape(999.dp))
                            .padding(horizontal = 3.dp, vertical = 4.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = code,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.Black,
                            color = Color(0xFF93C5FD),
                            maxLines = 1,
                            softWrap = false,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                // 2. Persistent Cast button
                if (cast.connected) {
                    Box(
                        modifier = Modifier
                            .size(42.dp)
                            .clip(CircleShape)
                            .background(Color(0x283B82F6))
                            .border(
                                width = 1.dp,
                                color = Color(0x7060A5FA),
                                shape = CircleShape
                            )
                            .clickable { showCastDisconnectConfirm = true },
                        contentAlignment = Alignment.Center
                    ) {
                        CastConnectedIcon(connected = true)
                    }
                } else {
                    NativeCastButton(modifier = Modifier.size(42.dp))
                }

                Spacer(Modifier.weight(1f))

                // 4. Play / Pause icon button
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(if (ui.gamePaused) Color(0xFF065F46) else Color(0x33F59E0B))
                        .border(
                            1.dp,
                            if (ui.gamePaused) Color(0xFF34D399) else Color(0x99F59E0B),
                            CircleShape
                        )
                        .clickable { onToggleHostPause() },
                    contentAlignment = Alignment.Center
                ) {
                    val iconTint = if (ui.gamePaused) Color(0xFFA7F3D0) else Color(0xFFFDE68A)
                    Canvas(modifier = Modifier.size(20.dp)) {
                        if (ui.gamePaused) {
                            val playPath = Path().apply {
                                moveTo(size.width * 0.26f, size.height * 0.16f)
                                lineTo(size.width * 0.84f, size.height * 0.50f)
                                lineTo(size.width * 0.26f, size.height * 0.84f)
                                close()
                            }
                            drawPath(path = playPath, color = iconTint)
                        } else {
                            val barW = size.width * 0.22f
                            val barH = size.height * 0.66f
                            val top = (size.height - barH) / 2f
                            val r = CornerRadius(barW * 0.45f, barW * 0.45f)
                            drawRoundRect(
                                color = iconTint,
                                topLeft = Offset(size.width * 0.20f, top),
                                size = Size(barW, barH),
                                cornerRadius = r
                            )
                            drawRoundRect(
                                color = iconTint,
                                topLeft = Offset(size.width * 0.58f, top),
                                size = Size(barW, barH),
                                cornerRadius = r
                            )
                        }
                    }
                }

                // 5. Dismiss Pause Overlay icon button (Eye)
                if (ui.gamePaused && ui.pauseOverlayVisible) {
                    Box(
                        modifier = Modifier
                            .size(44.dp)
                            .clip(CircleShape)
                            .background(Color(0x26F59E0B))
                            .border(1.dp, Color(0x99FBBF24), CircleShape)
                            .clickable { onDismissPauseOverlay() },
                        contentAlignment = Alignment.Center
                    ) {
                        val eyeTint = Color(0xFFFDE68A)
                        Canvas(modifier = Modifier.size(22.dp)) {
                            val eyePath = Path().apply {
                                moveTo(size.width * 0.08f, size.height * 0.50f)
                                cubicTo(
                                    size.width * 0.28f, size.height * 0.16f,
                                    size.width * 0.72f, size.height * 0.16f,
                                    size.width * 0.92f, size.height * 0.50f
                                )
                                cubicTo(
                                    size.width * 0.72f, size.height * 0.84f,
                                    size.width * 0.28f, size.height * 0.84f,
                                    size.width * 0.08f, size.height * 0.50f
                                )
                                close()
                            }
                            drawPath(
                                path = eyePath,
                                color = eyeTint,
                                style = Stroke(width = size.width * 0.09f, cap = StrokeCap.Round, join = StrokeJoin.Round)
                            )
                            drawCircle(
                                color = eyeTint,
                                radius = size.width * 0.14f,
                                center = Offset(size.width * 0.50f, size.height * 0.50f)
                            )
                        }
                    }
                }

                // 6. End Round icon button (red stop square)
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(Color(0x33EF4444))
                        .border(1.dp, Color(0xCCEF4444), CircleShape)
                        .clickable { showEndRoundConfirm = true },
                    contentAlignment = Alignment.Center
                ) {
                    Canvas(modifier = Modifier.size(18.dp)) {
                        val sq = size.width * 0.68f
                        val off = (size.width - sq) / 2f
                        drawRoundRect(
                            color = Color(0xFFF87171),
                            topLeft = Offset(off, off),
                            size = Size(sq, sq),
                            cornerRadius = CornerRadius(size.width * 0.14f, size.width * 0.14f)
                        )
                    }
                }

                // 7. Exit icon button (open doorway)
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(Color(0x2694A3B8))
                        .border(1.dp, Color(0x6694A3B8), CircleShape)
                        .clickable { onExitPlayAlongToPanel() },
                    contentAlignment = Alignment.Center
                ) {
                    val doorTint = Color(0xFFE2E8F0)
                    Canvas(modifier = Modifier.size(20.dp)) {
                        val strokeW = size.width * 0.095f
                        // Door frame (top, left, bottom)
                        val frameLeft = size.width * 0.16f
                        val frameRight = size.width * 0.68f
                        val frameTop = size.height * 0.12f
                        val frameBottom = size.height * 0.88f
                        drawLine(doorTint, Offset(frameLeft, frameBottom), Offset(frameLeft, frameTop), strokeW, StrokeCap.Round)
                        drawLine(doorTint, Offset(frameLeft, frameTop), Offset(frameRight, frameTop), strokeW, StrokeCap.Round)
                        drawLine(doorTint, Offset(frameLeft, frameBottom), Offset(frameRight, frameBottom), strokeW, StrokeCap.Round)
                        // Open angled door panel
                        val doorPath = Path().apply {
                            moveTo(frameLeft, frameTop)
                            lineTo(size.width * 0.50f, size.height * 0.22f)
                            lineTo(size.width * 0.50f, size.height * 0.78f)
                            lineTo(frameLeft, frameBottom)
                            close()
                        }
                        drawPath(doorPath, doorTint.copy(alpha = 0.28f))
                        drawPath(doorPath, doorTint, style = Stroke(width = strokeW * 0.85f, join = StrokeJoin.Round))
                        // Exit arrow pointing right out of doorway
                        val arrowY = size.height * 0.50f
                        drawLine(doorTint, Offset(size.width * 0.54f, arrowY), Offset(size.width * 0.90f, arrowY), strokeW, StrokeCap.Round)
                        drawLine(doorTint, Offset(size.width * 0.74f, size.height * 0.34f), Offset(size.width * 0.90f, arrowY), strokeW, StrokeCap.Round)
                        drawLine(doorTint, Offset(size.width * 0.74f, size.height * 0.66f), Offset(size.width * 0.90f, arrowY), strokeW, StrokeCap.Round)
                    }
                }
            }

            Box(
                modifier = Modifier
                    .width(1.dp)
                    .fillMaxHeight()
                    .background(pBorder)
            )

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
            ) {
                webViewContent()
            }
        }
    } else {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(pBg)
                .statusBarsPadding()
                .navigationBarsPadding()
        ) {
            // ==================== MINIMAL TOP HEADER (WITH PERSISTENT CAST BUTTON) ====================
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(pSurface)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    ui.activeSession?.code?.let { code ->
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(Color(0x333B82F6))
                                .border(1.dp, Color(0x8C60A5FA), RoundedCornerShape(999.dp))
                                .padding(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Text(
                                text = code,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Black,
                                letterSpacing = 1.sp,
                                color = Color(0xFF93C5FD)
                            )
                        }
                    }
                    Text(
                        text = libName,
                        color = Color(0xFFF8FAFC),
                        fontSize = 15.sp,
                        fontWeight = FontWeight.ExtraBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                // Right action: Persistent Cast Button (disconnect confirm when connected, picker when disconnected)
                if (cast.connected) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(CircleShape)
                            .background(Color(0x283B82F6))
                            .border(
                                width = 1.dp,
                                color = Color(0x7060A5FA),
                                shape = CircleShape
                            )
                            .clickable { showCastDisconnectConfirm = true },
                        contentAlignment = Alignment.Center
                    ) {
                        CastConnectedIcon(connected = true)
                    }
                } else {
                    NativeCastButton()
                }
            }
            HorizontalDivider(color = pBorder, thickness = 1.dp)

            // ==================== COMPACT HOST CONTROLS BAR ====================
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF0F172A))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (ui.gamePaused) Color(0xFF065F46) else Color(0x33F59E0B))
                            .border(
                                1.dp,
                                if (ui.gamePaused) Color(0xFF34D399) else Color(0x99F59E0B),
                                RoundedCornerShape(999.dp)
                            )
                            .clickable { onToggleHostPause() }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (ui.gamePaused) "▶ Resume" else "⏸ Pause",
                            color = if (ui.gamePaused) Color(0xFFA7F3D0) else Color(0xFFFDE68A),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x26D97706))
                            .border(1.dp, Color(0x99F59E0B), RoundedCornerShape(999.dp))
                            .clickable { showEndRoundConfirm = true }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (ui.roundWinners.isNotEmpty()) "\uD83C\uDFC6 End Round" else "End Round",
                            color = Color(0xFFFDE68A),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x2694A3B8))
                            .border(1.dp, Color(0x6694A3B8), RoundedCornerShape(999.dp))
                            .clickable { onExitPlayAlongToPanel() }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "Exit",
                            color = Color(0xFFE2E8F0),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                }

                if (ui.gamePaused && ui.pauseOverlayVisible) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(Color(0x26F59E0B))
                            .border(1.dp, Color(0x99FBBF24), RoundedCornerShape(10.dp))
                            .clickable { onDismissPauseOverlay() }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "👁 Dismiss Pause Overlay (Show Board)",
                            color = Color(0xFFFDE68A),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.ExtraBold,
                            textAlign = TextAlign.Center
                        )
                    }
                } else if (ui.gamePaused) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color(0x1F94A3B8))
                            .padding(horizontal = 12.dp, vertical = 5.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "Paused · Board visible to players",
                            color = Color(0xFFCBD5E1),
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
            HorizontalDivider(color = pBorder, thickness = 1.dp)

            // ==================== CENTER EMBEDDED PLAYER WEBVIEW STAGE ====================
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
                webViewContent()
            }
        }
    }

    // ==================== END ROUND CONFIRMATION DIALOG (KEEPS CAST CONNECTED) ====================
    if (showEndRoundConfirm) {
        AlertDialog(
            onDismissRequest = { showEndRoundConfirm = false },
            containerColor = Color(0xFF131C33),
            title = {
                Text(
                    "End Current Round?",
                    color = Color(0xFFF8FAFC),
                    fontWeight = FontWeight.ExtraBold
                )
            },
            text = {
                Text(
                    "This will stop the auto-draw timer, display the Round Summary on the TV, and return you to the Control Panel. Your Chromecast will stay connected.",
                    color = Color(0xFFCBD5E1),
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showEndRoundConfirm = false
                        onEndRoundWithTrophy()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706))
                ) {
                    Text("End Round", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showEndRoundConfirm = false }) {
                    Text("Keep Playing", color = Color(0xFF93C5FD), fontWeight = FontWeight.SemiBold)
                }
            }
        )
    }

    // ==================== CAST DISCONNECT WARNING DIALOG ====================
    if (showCastDisconnectConfirm && cast.connected) {
        AlertDialog(
            onDismissRequest = { showCastDisconnectConfirm = false },
            containerColor = Color(0xFF131C33),
            title = {
                Text(
                    "Disconnect Chromecast?",
                    color = Color(0xFFF8FAFC),
                    fontWeight = FontWeight.ExtraBold
                )
            },
            text = {
                Text(
                    "Disconnecting will only disconnect this device from Chromecast. The game and round will keep running.",
                    color = Color(0xFFCBD5E1),
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showCastDisconnectConfirm = false
                        onDisconnectAndEndPlayAlong()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = BingoColors.Danger)
                ) {
                    Text("Disconnect Cast", fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCastDisconnectConfirm = false }) {
                    Text("Cancel", color = Color(0xFF93C5FD), fontWeight = FontWeight.Bold)
                }
            }
        )
    }

    // ==================== BLOCKING POST-BINGO MODAL OVERLAY ====================
    ui.postBingoWinner?.let { win ->
        val isLandscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
        Dialog(
            onDismissRequest = {},
            properties = DialogProperties(
                dismissOnBackPress = false,
                dismissOnClickOutside = false,
                usePlatformDefaultWidth = false
            )
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xD9020617))
                    .padding(horizontal = 24.dp, vertical = if (isLandscape) 12.dp else 24.dp),
                contentAlignment = Alignment.Center
            ) {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF064E3B)),
                    shape = RoundedCornerShape(22.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(2.dp, BingoColors.Success, RoundedCornerShape(22.dp))
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 24.dp, vertical = if (isLandscape) 18.dp else 28.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(if (isLandscape) 10.dp else 14.dp)
                    ) {
                        Text(
                            "🎉 BINGO!",
                            fontSize = if (isLandscape) 30.sp else 36.sp,
                            fontWeight = FontWeight.Black,
                            color = Color(0xFFECFDF5),
                            textAlign = TextAlign.Center
                        )
                        Text(
                            if (win.winningCards.size > 1) "${win.playerName.uppercase()} — ${win.winningCards.size} Winning Cards!"
                            else win.playerName.uppercase(),
                            fontSize = if (isLandscape) 20.sp else 24.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = Color(0xFFFDE68A),
                            textAlign = TextAlign.Center
                        )
                        if (win.linesText.isNotBlank()) {
                            Text(
                                win.linesText,
                                fontSize = 15.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = Color(0xFFA7F3D0),
                                textAlign = TextAlign.Center
                            )
                        }
                        Spacer(Modifier.height(if (isLandscape) 2.dp else 6.dp))
                        if (isLandscape) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Button(
                                    onClick = onKeepPlayingAfterBingo,
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(50.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                                ) {
                                    Text("▶ Continue Playing", fontSize = 16.sp, fontWeight = FontWeight.Black, maxLines = 1, softWrap = false)
                                }
                                Button(
                                    onClick = onEndRoundWithTrophy,
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(50.dp),
                                    shape = RoundedCornerShape(12.dp),
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706))
                                ) {
                                    Text("End Round", fontSize = 16.sp, fontWeight = FontWeight.Black, maxLines = 1, softWrap = false)
                                }
                            }
                        } else {
                            Button(
                                onClick = onKeepPlayingAfterBingo,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(54.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2563EB))
                            ) {
                                Text("▶ Continue Playing", fontSize = 17.sp, fontWeight = FontWeight.Black)
                            }
                            Button(
                                onClick = onEndRoundWithTrophy,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(54.dp),
                                shape = RoundedCornerShape(12.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706))
                            ) {
                                Text("End Round", fontSize = 17.sp, fontWeight = FontWeight.Black)
                            }
                        }
                    }
                }
            }
        }
    }
}
