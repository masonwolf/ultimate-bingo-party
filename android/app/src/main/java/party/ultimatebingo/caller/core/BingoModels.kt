package party.ultimatebingo.caller.core

import kotlinx.serialization.Serializable
import party.ultimatebingo.caller.BuildConfig
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

@Serializable
data class UserEntitlements(
    val isPro: Boolean = false,
    val showStudioAds: Boolean = true,
    val canPrintPaperCards: Boolean = false,
    val canSellDigitalCards: Boolean = false
)

@Serializable
data class DisplaySettings(
    val theme: String = "dark",
    val imageFit: String = "contain",
    val boardFontScale: Double = 1.0,
    val showNumberOnOverlay: Boolean = false,
    val includeCurrentInHistory: Boolean = true,
    val enableBingoFlash: Boolean = true,
    val showVerifiedCardOnDisplay: Boolean = false,
    val disqualifyOnFalseBingo: Boolean = false,
    val bingoMessage: String = "BINGO",
    val bingoColor: String = "#fbbf24",
    val bingoFlashSpeed: Double = 0.65,
    val noBingoMessage: String = "No Bingo",
    val noBingoColor: String = "#f87171",
    val cardPriceCents: Int = 0,
    val maxCardsPerPlayer: Int = 1,
    val castAppId: String = "",
    val showCallColumn: Boolean = true,
    val waitToShowCallColumn: Boolean = false,
    val showCallLabel: Boolean = true,
    val waitToShowCallLabel: Boolean = false
)

@Serializable
data class UserProfile(
    val id: Int = 0,
    val email: String = "",
    val username: String = "",
    val role: String = "user",
    val plan: String = "free",
    val entitlements: UserEntitlements? = null,
    val status: String = "active",
    val canSellCards: Boolean = false,
    val isGuest: Boolean = false,
    val displaySettings: DisplaySettings = DisplaySettings()
) {
    val isPro: Boolean
        get() = BuildConfig.PRO_FEATURES_ENABLED && (role == "owner" || plan == "pro" || entitlements?.isPro == true)
}

@Serializable
data class LibraryColumns(
    val labels: List<String> = listOf("", "", "", "", ""),
    val fullNames: List<String> = listOf("", "", "", "", ""),
    val colors: List<String> = listOf("#fca5a5", "#fdba74", "#fef08a", "#86efac", "#93c5fd")
)

@Serializable
data class BingoItem(
    val number: Int,
    val label: String,
    val column: Int? = null,
    val imageRef: String = ""
)

@Serializable
data class PaperSeedMeta(
    val hasFreeSpace: Boolean = true,
    val batchLabel: String = ""
)

@Serializable
data class PaperBundleSummary(
    val batchLabel: String = "",
    val displayLabel: String = "(Unlabeled Batch)",
    val seedCount: Int = 0,
    val hasFreeSpace: Boolean = true
)

@Serializable
data class CallRevealSettings(
    val showColumn: Boolean = true,
    val waitToShowColumn: Boolean = false,
    val showLabel: Boolean = true,
    val waitToShowLabel: Boolean = false,
    val showNumber: Boolean = false,
    val includeCurrentInHistory: Boolean = true
)

@Serializable
data class BingoLibrary(
    val id: Int,
    val name: String,
    val slug: String = "",
    val hasFreeSpace: Boolean = true,
    val columns: LibraryColumns = LibraryColumns(),
    val items: List<BingoItem> = emptyList(),
    val paperSeeds: List<Long> = emptyList(),
    val paperSeedMeta: Map<String, PaperSeedMeta> = emptyMap(),
    val paperBundles: List<PaperBundleSummary> = emptyList(),
    val paperSeedCount: Int = 0,
    val callReveal: CallRevealSettings = CallRevealSettings()
) {
    fun paperSeedHasFreeSpace(seed: Long): Boolean? = paperSeedMeta[seed.toString()]?.hasFreeSpace
    fun paperSeedBatchLabel(seed: Long): String = paperSeedMeta[seed.toString()]?.batchLabel.orEmpty()
}

@Serializable
data class CatalogPackSummary(
    val id: Int,
    val name: String,
    val description: String = "",
    val accessTier: String = "published",
    val canImport: Boolean = true,
    val isPublished: Boolean = true,
    val itemCount: Int = 0,
    val defaultColumns: LibraryColumns = LibraryColumns()
)

@Serializable
data class SeedCounts(
    val paper: Int = 0,
    val mobile: Int = 0,
    val total: Int = 0
)

@Serializable
data class IssuedSeedEntry(
    val source: String = "mobile",
    val issuedAt: String? = null
)

@Serializable
data class CallerStateDto(
    val showColumn: Boolean = true,
    val waitToShowColumn: Boolean = false,
    val showLabel: Boolean = true,
    val waitToShowLabel: Boolean = false,
    val showNumber: Boolean = false,
    val includeCurrentInHistory: Boolean = true,
    val showQrLobby: Boolean = true,
    val timedDrawsEnabled: Boolean = false,
    val autoDrawSeconds: Int = 15,
    val timerActive: Boolean = false,
    val timerPaused: Boolean = false,
    val timerNextAtMs: Long? = null,
    val timerRemainingMs: Long? = null,
    val finalDrawCompleted: Boolean = false,
    val finalDrawCompletedAtMs: Long? = null,
    val pauseOverlayVisible: Boolean = false,
    val wasRunningBeforeOverlay: Boolean = false,
    val verifyingClaimId: Long? = null,
    val overlayId: String? = null,
    val overlayState: JsonObject? = null,
    val overlayExpiresAtMs: Long? = null,
    val roundSummary: JsonObject? = null,
    val activePaperBatches: List<String>? = null,
    val disqualifiedSeeds: List<Long> = emptyList()
)

@Serializable
data class AuthoritativeSessionStateDto(
    val serverNowMs: Long = 0L,
    val stateVersion: Int = 1,
    val code: String = "",
    val libraryId: Int = 0,
    val libraryName: String = "",
    val hasFreeSpace: Boolean = true,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val roundNumber: Int = 1,
    val started: Boolean = false,
    val minDrawsForBingo: Int = 4,
    val cardPriceCents: Int = 0,
    val maxCardsPerPlayer: Int = 1,
    val callerState: CallerStateDto = CallerStateDto()
)

@Serializable
data class DrawResponseDto(
    val ok: Boolean = false,
    val noop: Boolean = false,
    val conflict: Boolean = false,
    val reason: String? = null,
    val drawnKey: String? = null,
    val error: String? = null,
    val serverNowMs: Long = 0L,
    val sessionState: AuthoritativeSessionStateDto? = null
)

@Serializable
data class UndoResponseDto(
    val ok: Boolean = false,
    val noop: Boolean = false,
    val conflict: Boolean = false,
    val undoneKey: String? = null,
    val error: String? = null,
    val serverNowMs: Long = 0L,
    val sessionState: AuthoritativeSessionStateDto? = null
)

@Serializable
data class CallerStateResponseDto(
    val ok: Boolean = false,
    val serverNowMs: Long = 0L,
    val sessionState: AuthoritativeSessionStateDto? = null
)

@Serializable
data class ResolveClaimResponseDto(
    val ok: Boolean = false,
    val alreadyClaimed: Boolean = false,
    val serverNowMs: Long = 0L,
    val sessionState: AuthoritativeSessionStateDto? = null
)

@Serializable
data class GameSession(
    val id: Int = 0,
    val code: String,
    val libraryId: Int,
    val libraryName: String = "",
    val hasFreeSpace: Boolean = true,
    val started: Boolean = false,
    val roundNumber: Int = 1,
    val stateVersion: Int = 1,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val minDrawsForBingo: Int = 4,
    val cardPriceCents: Int = 0,
    val maxCardsPerPlayer: Int = 1,
    val playAlongEnabled: Boolean = false,
    val autoDrawSeconds: Int? = null,
    val showQrLobby: Boolean = true,
    val callerState: CallerStateDto? = null,
    val seedCounts: SeedCounts = SeedCounts(),
    val expiresAtMs: Long? = null
)

@Serializable
data class LobbyPlayer(
    val id: Int,
    val displayName: String,
    val isHost: Boolean = false,
    val cardCount: Int = 0,
    val joinedAt: String? = null
)

@Serializable
data class WinningCardPayload(
    val seed: Long,
    val linesText: String,
    val cardNumber: Int = 1
)

@Serializable
data class PendingBingoClaim(
    val id: Long,
    val playerId: Int,
    val displayName: String,
    val status: String = "pending",
    val drawnCountAtClaim: Int = 0,
    val seeds: List<Long> = emptyList(),
    val allSeeds: List<Long> = emptyList(),
    val wonSeeds: List<Long> = emptyList(),
    val createdAt: String? = null
)

@Serializable
data class RoundWinner(
    val claimId: Long,
    val playerId: Int = 0,
    val displayName: String = "",
    val winningSeed: Long? = null,
    val cardNumber: Int? = null,
    val winningDetail: JsonElement? = null,
    val resolvedAt: String? = null
) {
    val linesText: String
        get() = when (val wd = winningDetail) {
            is JsonObject -> (wd["text"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            is JsonPrimitive -> wd.contentOrNull.orEmpty()
            else -> ""
        }
}

@Serializable
data class SessionPollResult(
    val ok: Boolean = false,
    val serverNowMs: Long = 0L,
    val expiresAtMs: Long? = null,
    val stateVersion: Int = 1,
    val libraryId: Int = 0,
    val libraryName: String = "",
    val hasFreeSpace: Boolean = true,
    val roundNumber: Int = 1,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val minDrawsForBingo: Int = 4,
    val started: Boolean = false,
    val showQrLobby: Boolean = true,
    val playAlongEnabled: Boolean = false,
    val autoDrawSeconds: Int? = null,
    val callerState: CallerStateDto = CallerStateDto(),
    val displaySettings: DisplaySettings? = null,
    val hostWonSeeds: List<Long> = emptyList(),
    val players: List<LobbyPlayer> = emptyList(),
    val pendingClaims: List<PendingBingoClaim> = emptyList(),
    val roundWinners: List<RoundWinner> = emptyList()
)

@Serializable
data class HostJoinResult(
    val ok: Boolean = false,
    val playerToken: String = "",
    val playerId: Int = 0,
    val displayName: String = "",
    val roundNumber: Int = 1,
    val seeds: List<Long> = emptyList(),
    val wonSeeds: List<Long> = emptyList()
)

@Serializable
data class ClaimSubmitResult(
    val id: Long,
    val status: String = "pending",
    val drawnCountAtClaim: Int = 0,
    val queuePosition: Int = 1
)

data class RoundSummaryState(
    val roundNumber: Int,
    val winners: List<RoundWinner> = emptyList()
)

data class PostBingoWinnerState(
    val claimId: Long,
    val playerName: String,
    val winningSeed: Long? = null,
    val linesText: String = "",
    val winningCards: List<WinningCardPayload> = emptyList()
)

data class PauseStatePayload(
    val paused: Boolean,
    val showOverlay: Boolean
)

@Serializable
data class SessionLedger(
    val code: String,
    val started: Boolean = false,
    val drawnKeys: List<String> = emptyList(),
    val drawnCount: Int = 0,
    val issuedSeeds: Map<String, IssuedSeedEntry> = emptyMap(),
    val seedCounts: SeedCounts = SeedCounts()
)

data class CardCell(
    val index: Int,
    val row: Int,
    val col: Int,
    val column: Int,
    val isFree: Boolean,
    val key: String,
    val number: Int?,
    val label: String,
    val matched: Boolean = false,
    val inWinningLine: Boolean = false
)

data class GeneratedCard(
    val seed: Long,
    val freeSpace: Boolean,
    val cells: List<CardCell>,
    val signature: String
)

data class WinningLine(
    val name: String,
    val type: String,
    val indices: List<Int>
)

data class VerificationResult(
    val seed: Long,
    val card: GeneratedCard,
    val hasBingo: Boolean,
    val winningLines: List<WinningLine>,
    val totalMatched: Int,
    val isRegistered: Boolean,
    val sourceLabel: String?
)
