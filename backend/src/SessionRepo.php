<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Transactional MySQL Game Sessions & Stateless Mobile Player Card Issuance.
 * Uses 3-letter unambiguous uppercase codes (23^3 = 12,167 concurrent rooms)
 * with row-level locking (SELECT ... FOR UPDATE) for concurrent QR joins.
 */
final class SessionRepo
{
    private const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
    private const SESSION_TTL_HOURS = 72;
    private const GUEST_SESSION_TTL_HOURS = 1;
    private const GUEST_CODE_LENGTH = 4;
    public const MIN_PAID_CARD_PRICE_CENTS = 100; // $1.00 minimum when not free
    public const FEE_THRESHOLD_CENTS = 500;       // $0.00 platform fee up to $4.99; 10% at $5.00+
    public const PLATFORM_FEE_RATE = 0.10;        // 10% per card at $5.00 or more

    /**
     * Platform share per card for paid digital games (Stripe Connect application_fee_amount):
     *  - Free games ($0.00): 0 cents
     *  - Owner's own games (role === 'owner'): 0 cents
     *  - Pro hosts selling cards up to $4.99 (100–499 cents): 0 cents
     *  - Pro hosts selling cards at $5.00+ (500+ cents): 10% per card.
     */
    public static function platformFeePerCardCents(int $cardPriceCents, string $hostRole): int
    {
        if ($cardPriceCents < self::FEE_THRESHOLD_CENTS || $hostRole === 'owner') {
            return 0;
        }
        return (int)round($cardPriceCents * self::PLATFORM_FEE_RATE);
    }

    public static function calculateApplicationFeeCents(int $cardPriceCents, int $quantity, string $hostRole): int
    {
        $qty = max(0, $quantity);
        return self::platformFeePerCardCents($cardPriceCents, $hostRole) * $qty;
    }

    /**
     * Delegates per-session active player limits to the optional Pro plugin hook.
     * Standalone open-core installs (without ultimate-bingo-pro) fall back to the
     * core server-wide Platform Defaults limit.
     *
     * @param array<string, mixed> $sessionRow
     */
    public static function resolveMaxPlayers(PDO $pdo, array $sessionRow): ?int
    {
        if (class_exists('\\BingoStudioPro\\ProStoreRepo') && method_exists('\\BingoStudioPro\\ProStoreRepo', 'getEffectiveMaxPlayers')) {
            return \BingoStudioPro\ProStoreRepo::getEffectiveMaxPlayers($pdo, $sessionRow);
        }
        return max(1, (int)(SettingsRepo::getBaseLimits($pdo)['maxPlayersPerGame'] ?? 100));
    }

    public static function sanitizeCode(string $raw): ?string
    {
        $clean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
        if (strlen($clean) < 3 || strlen($clean) > 10) {
            return null;
        }
        return $clean;
    }

    public static function sanitizeDisplayName(?string $raw): string
    {
        $s = (string)($raw ?? '');
        $s = preg_replace('/[\x00-\x1F\x7F]+/u', '', $s) ?? '';
        $s = preg_replace('/\s+/u', ' ', trim($s)) ?? '';
        if ($s === '') {
            return '';
        }
        if (function_exists('mb_substr')) {
            return mb_substr($s, 0, 15, 'UTF-8');
        }
        return substr($s, 0, 15);
    }

    public static function normalizePlayerToken(?string $raw): string
    {
        $tok = trim((string)($raw ?? ''));
        if ($tok !== '' && preg_match('/^[A-Za-z0-9-]{16,36}$/', $tok)) {
            return strtolower($tok);
        }
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    public static function minDrawsForFreeSpace(bool $hasFreeSpace): int
    {
        return $hasFreeSpace ? 4 : 5;
    }

    /**
     * Resolves effective hasFreeSpace for a game session row:
     * uses game_sessions.has_free_space when explicitly set (non-null),
     * otherwise falls back to libraries.has_free_space for backwards compatibility.
     *
     * @param array<string, mixed> $row
     */
    private static function resolveHasFreeSpace(array $row): bool
    {
        if (array_key_exists('session_has_free_space', $row) && $row['session_has_free_space'] !== null) {
            return !empty($row['session_has_free_space']);
        }
        if (array_key_exists('library_has_free_space', $row) && $row['library_has_free_space'] !== null) {
            return !empty($row['library_has_free_space']);
        }
        if (array_key_exists('has_free_space', $row) && $row['has_free_space'] !== null) {
            return !empty($row['has_free_space']);
        }
        return true;
    }

    private static function countDrawnKeys(?string $drawnJson): int
    {
        if (empty($drawnJson)) {
            return 0;
        }
        $d = json_decode($drawnJson, true);
        return is_array($d) ? count($d) : 0;
    }

    public static function liveHeartbeatDir(): string
    {
        return CuratedMedia::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'live';
    }

    private static function ensureLiveHeartbeatDir(): string
    {
        $dir = self::liveHeartbeatDir();
        if (!is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }
        $hta = $dir . DIRECTORY_SEPARATOR . '.htaccess';
        if (is_dir($dir) && !is_file($hta)) {
            $rules = implode("\n", [
                'Options -Indexes -ExecCGI',
                '<IfModule mod_php.c>',
                '  php_flag engine off',
                '</IfModule>',
                '<FilesMatch "\.(php|phtml|phar|html|htm|svg|js)$">',
                '  Require all denied',
                '</FilesMatch>',
                '<IfModule mod_headers.c>',
                '  Header set Cache-Control "no-store, no-cache, must-revalidate"',
                '  Header set Access-Control-Allow-Origin "*"',
                '</IfModule>',
                '',
            ]);
            @file_put_contents($hta, $rules);
        }
        return $dir;
    }

    /**
     * Current UTC timestamp in epoch milliseconds.
     */
    public static function nowMs(): int
    {
        return (int)round(microtime(true) * 1000);
    }

    /**
     * Default server-authoritative caller state stored in game_sessions.caller_state_json.
     *
     * @return array<string, mixed>
     */
    public static function defaultCallerState(?int $autoDrawSecondsFallback = null, bool $showQrLobby = true, ?array $callReveal = null): array
    {
        $adSec = ($autoDrawSecondsFallback !== null && $autoDrawSecondsFallback >= 5)
            ? min(120, $autoDrawSecondsFallback)
            : 15;
        $reveal = LibraryValidation::normalizeCallReveal($callReveal);
        return [
            'showColumn' => $reveal['showColumn'],
            'waitToShowColumn' => $reveal['waitToShowColumn'],
            'showLabel' => $reveal['showLabel'],
            'waitToShowLabel' => $reveal['waitToShowLabel'],
            'showNumber' => $reveal['showNumber'],
            'includeCurrentInHistory' => $reveal['includeCurrentInHistory'],
            'showQrLobby' => $showQrLobby,
            'timedDrawsEnabled' => ($autoDrawSecondsFallback !== null && $autoDrawSecondsFallback >= 5),
            'autoDrawSeconds' => $adSec,
            'timerActive' => false,
            'timerPaused' => false,
            'timerNextAtMs' => null,
            'timerRemainingMs' => null,
            'finalDrawCompleted' => false,
            'finalDrawCompletedAtMs' => null,
            'pauseOverlayVisible' => false,
            'wasRunningBeforeOverlay' => false,
            'verifyingClaimId' => null,
            'overlayId' => null,
            'overlayState' => null,
            'overlayExpiresAtMs' => null,
            'roundSummary' => null,
            'boardResetSeq' => 0,
            'activePaperBatches' => null,
            'disqualifiedSeeds' => [],
        ];
    }

    /**
     * Normalizes decoded caller_state_json merged with defaults and session fallback columns.
     *
     * @param array<string, mixed>|null $raw
     * @return array<string, mixed>
     */
    public static function normalizeCallerState(?array $raw, ?int $autoDrawSecondsFallback = null, bool $showQrLobbyFallback = true): array
    {
        $base = self::defaultCallerState($autoDrawSecondsFallback, $showQrLobbyFallback);
        if (!is_array($raw)) {
            return $base;
        }
        $out = $base;
        if (array_key_exists('showColumn', $raw)) {
            $out['showColumn'] = (bool)$raw['showColumn'];
        }
        if (array_key_exists('waitToShowColumn', $raw)) {
            $out['waitToShowColumn'] = (bool)$raw['waitToShowColumn'];
        }
        if (array_key_exists('showLabel', $raw)) {
            $out['showLabel'] = (bool)$raw['showLabel'];
        }
        if (array_key_exists('waitToShowLabel', $raw)) {
            $out['waitToShowLabel'] = (bool)$raw['waitToShowLabel'];
        }
        if (array_key_exists('showNumber', $raw)) {
            $out['showNumber'] = (bool)$raw['showNumber'];
        }
        if (array_key_exists('includeCurrentInHistory', $raw)) {
            $out['includeCurrentInHistory'] = (bool)$raw['includeCurrentInHistory'];
        }
        if (array_key_exists('showQrLobby', $raw)) {
            $out['showQrLobby'] = (bool)$raw['showQrLobby'];
        }
        if (array_key_exists('timedDrawsEnabled', $raw)) {
            $out['timedDrawsEnabled'] = (bool)$raw['timedDrawsEnabled'];
        }
        if (array_key_exists('autoDrawSeconds', $raw) && is_numeric($raw['autoDrawSeconds'])) {
            $out['autoDrawSeconds'] = max(5, min(120, (int)$raw['autoDrawSeconds']));
        }
        if (array_key_exists('timerActive', $raw)) {
            $out['timerActive'] = (bool)$raw['timerActive'];
        }
        if (array_key_exists('timerPaused', $raw)) {
            $out['timerPaused'] = (bool)$raw['timerPaused'];
        }
        if (array_key_exists('timerNextAtMs', $raw)) {
            $out['timerNextAtMs'] = ($raw['timerNextAtMs'] !== null && is_numeric($raw['timerNextAtMs']))
                ? (int)$raw['timerNextAtMs']
                : null;
        }
        if (array_key_exists('timerRemainingMs', $raw)) {
            $out['timerRemainingMs'] = ($raw['timerRemainingMs'] !== null && is_numeric($raw['timerRemainingMs']))
                ? max(0, (int)$raw['timerRemainingMs'])
                : null;
        }
        if (array_key_exists('finalDrawCompleted', $raw)) {
            $out['finalDrawCompleted'] = (bool)$raw['finalDrawCompleted'];
        }
        if (array_key_exists('finalDrawCompletedAtMs', $raw)) {
            $out['finalDrawCompletedAtMs'] = ($raw['finalDrawCompletedAtMs'] !== null && is_numeric($raw['finalDrawCompletedAtMs']))
                ? (int)$raw['finalDrawCompletedAtMs']
                : null;
        }
        if (array_key_exists('pauseOverlayVisible', $raw)) {
            $out['pauseOverlayVisible'] = (bool)$raw['pauseOverlayVisible'];
        }
        if (array_key_exists('wasRunningBeforeOverlay', $raw)) {
            $out['wasRunningBeforeOverlay'] = (bool)$raw['wasRunningBeforeOverlay'];
        }
        if (array_key_exists('verifyingClaimId', $raw)) {
            $out['verifyingClaimId'] = ($raw['verifyingClaimId'] !== null && is_numeric($raw['verifyingClaimId']))
                ? (int)$raw['verifyingClaimId']
                : null;
        }
        if (array_key_exists('overlayId', $raw)) {
            $out['overlayId'] = (is_string($raw['overlayId']) && trim($raw['overlayId']) !== '')
                ? trim($raw['overlayId'])
                : null;
        }
        if (array_key_exists('overlayState', $raw)) {
            $out['overlayState'] = is_array($raw['overlayState']) ? $raw['overlayState'] : null;
        }
        if (array_key_exists('overlayExpiresAtMs', $raw)) {
            $out['overlayExpiresAtMs'] = ($raw['overlayExpiresAtMs'] !== null && is_numeric($raw['overlayExpiresAtMs']))
                ? (int)$raw['overlayExpiresAtMs']
                : null;
        }
        if (array_key_exists('roundSummary', $raw)) {
            $out['roundSummary'] = is_array($raw['roundSummary']) ? $raw['roundSummary'] : null;
        }
        if (array_key_exists('boardResetSeq', $raw) && is_numeric($raw['boardResetSeq'])) {
            $out['boardResetSeq'] = max(0, (int)$raw['boardResetSeq']);
        }
        if (array_key_exists('activePaperBatches', $raw)) {
            if ($raw['activePaperBatches'] === null) {
                $out['activePaperBatches'] = null;
            } elseif (is_array($raw['activePaperBatches'])) {
                $cleanBatches = [];
                $seenBatches = [];
                foreach ($raw['activePaperBatches'] as $b) {
                    if (!is_string($b) && !is_numeric($b)) {
                        continue;
                    }
                    $lbl = trim((string)$b);
                    if (!isset($seenBatches[$lbl])) {
                        $seenBatches[$lbl] = true;
                        $cleanBatches[] = $lbl;
                    }
                }
                $out['activePaperBatches'] = $cleanBatches;
            }
        }
        if (array_key_exists('disqualifiedSeeds', $raw) && is_array($raw['disqualifiedSeeds'])) {
            $dqSeeds = [];
            $seenDq = [];
            foreach ($raw['disqualifiedSeeds'] as $sVal) {
                $seedInt = (int)$sVal;
                if ($seedInt > 0 && !isset($seenDq[$seedInt])) {
                    $seenDq[$seedInt] = true;
                    $dqSeeds[] = $seedInt;
                }
            }
            $out['disqualifiedSeeds'] = $dqSeeds;
        }
        return $out;
    }

    /**
     * Decodes caller_state_json from a game_sessions DB row.
     *
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function callerStateFromRow(array $row): array
    {
        $raw = null;
        if (!empty($row['caller_state_json']) && is_string($row['caller_state_json'])) {
            $decoded = json_decode($row['caller_state_json'], true);
            if (is_array($decoded)) {
                $raw = $decoded;
            }
        }
        $adFallback = (isset($row['auto_draw_seconds']) && $row['auto_draw_seconds'] !== null)
            ? (int)$row['auto_draw_seconds']
            : null;
        $qrFallback = array_key_exists('show_qr_lobby', $row) ? !empty($row['show_qr_lobby']) : true;
        return self::normalizeCallerState($raw, $adFallback, $qrFallback);
    }

    /**
     * Decodes drawn_keys_json from a game_sessions DB row.
     *
     * @param array<string, mixed> $row
     * @return array<int, string>
     */
    private static function drawnKeysFromRow(array $row): array
    {
        if (!empty($row['drawn_keys_json']) && is_string($row['drawn_keys_json'])) {
            $d = json_decode($row['drawn_keys_json'], true);
            if (is_array($d)) {
                return array_values(array_map('strval', $d));
            }
        }
        return [];
    }

    /**
     * Lazily expires an expired overlay (e.g. 'no-bingo' after 4s) and resumes the auto-draw timer
     * if it was running before the overlay appeared. Returns true if $callerState was mutated.
     *
     * @param array<string, mixed> $callerState
     */
    public static function lazyExpireOverlay(array &$callerState, int $nowMs): bool
    {
        $exp = $callerState['overlayExpiresAtMs'] ?? null;
        if ($callerState['overlayState'] !== null && $exp !== null && $nowMs >= (int)$exp) {
            $callerState['overlayState'] = null;
            $callerState['overlayId'] = null;
            $callerState['overlayExpiresAtMs'] = null;
            if (!empty($callerState['wasRunningBeforeOverlay'])) {
                $callerState['wasRunningBeforeOverlay'] = false;
                if (!empty($callerState['timerActive']) && !empty($callerState['timerPaused'])) {
                    $callerState['timerPaused'] = false;
                    $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                    $remMs = isset($callerState['timerRemainingMs']) && $callerState['timerRemainingMs'] !== null
                        ? max(1000, (int)$callerState['timerRemainingMs'])
                        : ($adSec * 1000);
                    $callerState['timerNextAtMs'] = $nowMs + $remMs;
                    $callerState['timerRemainingMs'] = null;
                }
            }
            return true;
        }
        return false;
    }

    /**
     * Builds the canonical autoDrawTimer object for display.js / receiver.js.
     *
     * @param array<string, mixed> $callerState
     * @return array{active: bool, paused: bool, durationSec: int, remainingSec: int|null, nextAtMs: int|null}
     */
    private static function buildDisplayAutoDrawTimer(array $callerState, int $nowMs): array
    {
        $active = !empty($callerState['timerActive']);
        $paused = !empty($callerState['timerPaused']);
        $durationSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
        $nextAtMs = ($active && !$paused && isset($callerState['timerNextAtMs']) && $callerState['timerNextAtMs'] !== null)
            ? (int)$callerState['timerNextAtMs']
            : null;
        $remainingSec = null;
        if ($active) {
            if ($paused && isset($callerState['timerRemainingMs']) && $callerState['timerRemainingMs'] !== null) {
                $remainingSec = max(0, (int)ceil(((int)$callerState['timerRemainingMs']) / 1000));
            } elseif ($nextAtMs !== null) {
                $remainingSec = max(0, (int)ceil(($nextAtMs - $nowMs) / 1000));
            } else {
                $remainingSec = $durationSec;
            }
        }
        return [
            'active' => $active,
            'paused' => $paused,
            'durationSec' => $durationSec,
            'remainingSec' => $remainingSec,
            'nextAtMs' => $nextAtMs,
        ];
    }

    /**
     * Formats the authoritative session state returned by draw/undo/caller-state/claims/new-round.
     *
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function formatAuthoritativeState(array $row, ?array $callerStateOverride = null, ?int $nowMs = null): array
    {
        $now = $nowMs ?? self::nowMs();
        $drawn = self::drawnKeysFromRow($row);
        $hasFreeSpace = self::resolveHasFreeSpace($row);
        $callerState = $callerStateOverride ?? self::callerStateFromRow($row);
        return [
            'serverNowMs' => $now,
            'stateVersion' => max(1, (int)($row['state_version'] ?? 1)),
            'code' => (string)($row['code'] ?? ''),
            'libraryId' => (int)($row['library_id'] ?? 0),
            'libraryName' => (string)($row['library_name'] ?? 'Custom Bingo'),
            'hasFreeSpace' => $hasFreeSpace,
            'drawnKeys' => $drawn,
            'drawnCount' => count($drawn),
            'roundNumber' => max(1, (int)($row['round_number'] ?? 1)),
            'started' => !empty($row['started']) || count($drawn) > 0,
            'minDrawsForBingo' => self::minDrawsForFreeSpace($hasFreeSpace),
            'cardPriceCents' => (int)($row['card_price_cents'] ?? 0),
            'maxCardsPerPlayer' => (int)($row['max_cards_per_player'] ?? 1),
            'callerState' => $callerState,
        ];
    }

    public static function writeLiveHeartbeat(
        string $code,
        int $drawnCount,
        int $minDraws,
        int $roundNumber,
        int $cardPriceCents,
        string $status = 'active',
        bool $isPaused = false,
        int $boardResetSeq = 0,
        bool $roundEnded = false
    ): void {
        $clean = self::sanitizeCode($code);
        if ($clean === null) {
            return;
        }
        $dir = self::ensureLiveHeartbeatDir();
        if (!is_dir($dir)) {
            return;
        }
        $payloadData = [
            'd' => max(0, $drawnCount),
            'min' => max(1, $minDraws),
            'r' => max(1, $roundNumber),
            'p' => max(0, $cardPriceCents),
            'ps' => $isPaused,
            're' => $roundEnded,
            'br' => max(0, $boardResetSeq),
            'st' => $status,
            'status' => $status,
            'ended' => ($status === 'ended'),
        ];
        $payload = json_encode($payloadData, JSON_UNESCAPED_SLASHES);
        if (!is_string($payload)) {
            return;
        }
        $target = $dir . DIRECTORY_SEPARATOR . $clean . '.json';
        $tmp = $target . '.tmp.' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $payload, LOCK_EX) !== false) {
            @chmod($tmp, 0644);
            if (!@rename($tmp, $target)) {
                @unlink($tmp);
                @file_put_contents($target, $payload, LOCK_EX);
                @chmod($target, 0644);
            }
        }
    }

    /**
     * Server-authoritative display snapshot writer (assets/live/display_{CODE}.json).
     * Must be called OUTSIDE MySQL transactions. Uses exclusive flock() on display_{CODE}.lock
     * and checks stateVersion to prevent out-of-order rollbacks.
     *
     * @param array<string, mixed> $eventPayload
     */
    public static function writeDisplaySnapshot(
        PDO $pdo,
        int $sessionId,
        string $eventType = 'STATE_SYNC',
        array $eventPayload = []
    ): void {
        $stmt = $pdo->prepare(
            "SELECT gs.*, l.name AS library_name, l.columns_json,
                    gs.has_free_space AS session_has_free_space,
                    l.has_free_space AS library_has_free_space,
                    u.display_settings_json
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             INNER JOIN users u ON u.id = gs.host_user_id
             WHERE gs.id = :id AND gs.status = 'active'
             LIMIT 1"
        );
        $stmt->execute([':id' => $sessionId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return;
        }

        $code = self::sanitizeCode((string)($row['code'] ?? ''));
        if ($code === null) {
            return;
        }
        $newStateVersion = max(1, (int)($row['state_version'] ?? 1));
        $nowMs = self::nowMs();
        $hasFreeSpace = self::resolveHasFreeSpace($row);
        $drawnKeys = self::drawnKeysFromRow($row);
        $drawnCount = count($drawnKeys);
        $callerState = self::callerStateFromRow($row);

        // Load library items and assign canonical columns (exact parity with prng.js)
        $itStmt = $pdo->prepare(
            'SELECT item_number, label, pinned_column, image_ref FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC'
        );
        $itStmt->execute([':lid' => (int)$row['library_id']]);
        $rawItems = [];
        foreach ($itStmt->fetchAll() as $it) {
            $entry = [
                'number' => (int)$it['item_number'],
                'label' => (string)$it['label'],
            ];
            if ($it['pinned_column'] !== null) {
                $entry['column'] = (int)$it['pinned_column'];
            }
            if (!empty($it['image_ref'])) {
                $entry['imageRef'] = (string)$it['image_ref'];
            }
            $rawItems[] = $entry;
        }

        $part = LibraryValidation::partitionLibraryIntoColumns($rawItems);
        $colByKey = $part['columnByKey'];
        $items = [];
        $imageByKey = [];
        foreach ($rawItems as $it) {
            $num = (int)$it['number'];
            $lbl = (string)$it['label'];
            $key = LibraryValidation::canonicalItemKey($num, $lbl);
            $col = isset($colByKey[$key]) ? (int)$colByKey[$key] : 1;
            $outItem = [
                'key' => $key,
                'number' => $num,
                'label' => $lbl,
                'column' => $col,
            ];
            if (!empty($it['imageRef'])) {
                $outItem['imageDataUrl'] = (string)$it['imageRef'];
                $imageByKey[$key] = (string)$it['imageRef'];
            }
            $items[] = $outItem;
        }

        $currentImageUrl = '';
        if ($drawnCount > 0) {
            $lastKey = $drawnKeys[$drawnCount - 1];
            if (isset($imageByKey[$lastKey])) {
                $currentImageUrl = $imageByKey[$lastKey];
            }
        }

        $colsRaw = !empty($row['columns_json']) && is_string($row['columns_json']) ? json_decode($row['columns_json'], true) : null;
        $cols = LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null);
        $columnLabels = array_map(
            static fn (string $v, int $i): string => $v !== '' ? $v : LibraryValidation::DEFAULT_COL_CODES[$i],
            $cols['labels'],
            array_keys($cols['labels'])
        );

        // User display settings
        $displaySettings = [];
        if (!empty($row['display_settings_json']) && is_string($row['display_settings_json'])) {
            $dsDecoded = json_decode($row['display_settings_json'], true);
            if (is_array($dsDecoded)) {
                $displaySettings = $dsDecoded;
            }
        }
        // Keep caller-level label flags aligned with displaySettings overrides expected by hydrateRemoteState()
        $displaySettings['showColumn'] = (bool)$callerState['showColumn'];
        $displaySettings['waitToShowColumn'] = (bool)$callerState['waitToShowColumn'];
        $displaySettings['showLabel'] = (bool)$callerState['showLabel'];
        $displaySettings['waitToShowLabel'] = (bool)$callerState['waitToShowLabel'];
        $displaySettings['showNumberOnOverlay'] = (bool)$callerState['showNumber'];
        $displaySettings['includeCurrentInHistory'] = (bool)$callerState['includeCurrentInHistory'];

        // Join URLs
        $branding = SettingsRepo::getPublicBranding($pdo);
        $domain = trim((string)($branding['primaryDomain'] ?? 'spotlightbingo.com'));
        if ($domain === '') {
            $domain = 'spotlightbingo.com';
        }
        $domain = preg_replace('/^https?:\/\//i', '', rtrim($domain, '/')) ?? $domain;
        $joinUrlShort = $domain . '/play?code=' . $code;
        $joinUrl = 'https://' . $domain . '/play/?code=' . $code;

        // Active players for TV lobby roster
        $roundNumber = max(1, (int)($row['round_number'] ?? 1));
        $isPaidGame = ((int)($row['card_price_cents'] ?? 0)) > 0;
        $isActiveRound = !empty($row['started']) || $drawnCount > 0;
        $awayFilter = (!$isPaidGame && !$isActiveRound)
            ? ' AND (p.away_since IS NULL OR p.away_since >= UTC_TIMESTAMP() - INTERVAL 90 SECOND)'
            : '';
        $pStmt = $pdo->prepare(
            "SELECT p.id, p.display_name, p.is_host, p.joined_at,
                    (SELECT COUNT(*) FROM session_issued_seeds s
                     WHERE s.session_id = p.session_id AND s.player_id = p.id AND s.round_number = :rnd) AS card_count
             FROM session_players p
             WHERE p.session_id = :sid AND p.left_at IS NULL{$awayFilter}
             ORDER BY p.joined_at ASC, p.id ASC"
        );
        $pStmt->execute([':sid' => $sessionId, ':rnd' => $roundNumber]);
        $players = [];
        foreach ($pStmt->fetchAll() as $p) {
            $players[] = [
                'id' => (int)$p['id'],
                'displayName' => (string)$p['display_name'],
                'isHost' => !empty($p['is_host']),
                'cardCount' => (int)$p['card_count'],
                'joinedAt' => $p['joined_at'],
            ];
        }

        $pauseState = [
            'paused' => !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
            'showOverlay' => !empty($callerState['pauseOverlayVisible']),
        ];
        $autoDrawTimer = self::buildDisplayAutoDrawTimer($callerState, $nowMs);
        $overlayState = is_array($callerState['overlayState']) ? $callerState['overlayState'] : null;
        $roundSummary = is_array($callerState['roundSummary']) ? $callerState['roundSummary'] : null;

        $state = [
            'inStandby' => false,
            'stateVersion' => $newStateVersion,
            'displaySettings' => $displaySettings,
            'libraryName' => (string)($row['library_name'] ?? 'Custom Bingo'),
            'hasFreeSpace' => $hasFreeSpace,
            'columnLabels' => $columnLabels,
            'columnFullNames' => $cols['fullNames'],
            'columnColors' => $cols['colors'],
            'items' => $items,
            'drawnKeys' => $drawnKeys,
            'currentImageUrl' => $currentImageUrl,
            'gameCode' => $code,
            'joinUrl' => $joinUrl,
            'joinUrlShort' => $joinUrlShort,
            'showQrLobby' => !empty($callerState['showQrLobby']),
            'showColumn' => !empty($callerState['showColumn']),
            'waitToShowColumn' => !empty($callerState['waitToShowColumn']),
            'showLabel' => !empty($callerState['showLabel']),
            'waitToShowLabel' => !empty($callerState['waitToShowLabel']),
            'showNumber' => !empty($callerState['showNumber']),
            'includeCurrentInHistory' => !empty($callerState['includeCurrentInHistory']),
            'players' => $players,
            'roundSummary' => $roundSummary,
            'overlayState' => $overlayState,
            'pauseState' => $pauseState,
            'autoDrawTimer' => $autoDrawTimer,
            'finalDrawCompleted' => !empty($callerState['finalDrawCompleted']),
            'finalDrawCompletedAtMs' => $callerState['finalDrawCompletedAtMs'] !== null ? (int)$callerState['finalDrawCompletedAtMs'] : null,
        ];

        $dir = self::ensureLiveHeartbeatDir();
        if (!is_dir($dir)) {
            return;
        }
        $target = $dir . DIRECTORY_SEPARATOR . 'display_' . $code . '.json';
        $lockPath = $dir . DIRECTORY_SEPARATOR . 'display_' . $code . '.lock';
        $lockFp = @fopen($lockPath, 'c+');
        if ($lockFp === false) {
            return;
        }
        try {
            if (!@flock($lockFp, LOCK_EX)) {
                return;
            }
            $doc = [
                'code' => $code,
                'eventSeq' => 0,
                'stateVersion' => 0,
                'ended' => false,
                'state' => [],
                'lastEvent' => null,
            ];
            if (is_file($target)) {
                $rawExisting = @file_get_contents($target);
                if (is_string($rawExisting) && $rawExisting !== '') {
                    $decoded = json_decode($rawExisting, true);
                    if (is_array($decoded)) {
                        $doc = array_merge($doc, $decoded);
                    }
                }
            }
            $existingStateVersion = (int)($doc['stateVersion'] ?? ($doc['state']['stateVersion'] ?? 0));
            if ($existingStateVersion > $newStateVersion) {
                return;
            }

            $seq = ((int)($doc['eventSeq'] ?? 0)) + 1;
            $cleanType = strtoupper(trim($eventType));
            if (!in_array($cleanType, self::ALLOWED_DISPLAY_TYPES, true)) {
                $cleanType = 'STATE_SYNC';
            }
            $doc['code'] = $code;
            $doc['eventSeq'] = $seq;
            $doc['stateVersion'] = $newStateVersion;
            $doc['ended'] = false;
            $doc['updatedAt'] = gmdate('c');
            $doc['state'] = $state;
            $defaultEventPayload = $state;
            if ($cleanType === 'PAUSE_STATE') {
                $defaultEventPayload = array_merge($state, [
                    'paused' => $pauseState['paused'],
                    'showOverlay' => $pauseState['showOverlay'],
                ]);
            }
            $doc['lastEvent'] = [
                'seq' => $seq,
                'type' => $cleanType,
                'payload' => !empty($eventPayload) ? $eventPayload : $defaultEventPayload,
                'ts' => $nowMs,
            ];

            $encoded = json_encode($doc, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (is_string($encoded)) {
                $tmp = $target . '.tmp.' . bin2hex(random_bytes(4));
                if (@file_put_contents($tmp, $encoded, LOCK_EX) !== false) {
                    @chmod($tmp, 0644);
                    if (!@rename($tmp, $target)) {
                        @unlink($tmp);
                        @file_put_contents($target, $encoded, LOCK_EX);
                        @chmod($target, 0644);
                    }
                }
            }
        } finally {
            @flock($lockFp, LOCK_UN);
            @fclose($lockFp);
        }

        // Opportunistically prune stale display_*.json files older than 24 hours (~1 in 50 calls)
        if (random_int(1, 50) === 1) {
            $cutoff = time() - 86400;
            $files = @glob($dir . DIRECTORY_SEPARATOR . 'display_*.json');
            if (is_array($files)) {
                foreach ($files as $f) {
                    $mt = @filemtime($f);
                    if ($mt !== false && $mt < $cutoff) {
                        @unlink($f);
                    }
                }
            }
        }
    }

    /**
     * Refreshes the display snapshot for a host's active session (e.g. after PUT /settings/display).
     */
    public static function writeDisplaySnapshotForHost(PDO $pdo, int $hostUserId, string $eventType = 'STATE_SYNC'): void
    {
        $stmt = $pdo->prepare(
            "SELECT id FROM game_sessions WHERE host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP() ORDER BY id DESC LIMIT 1"
        );
        $stmt->execute([':uid' => $hostUserId]);
        $sid = $stmt->fetchColumn();
        if ($sid !== false && (int)$sid > 0) {
            self::writeDisplaySnapshot($pdo, (int)$sid, $eventType);
        }
    }

    public static function deleteLiveHeartbeat(string $code): void
    {
        $clean = self::sanitizeCode($code);
        if ($clean === null) {
            return;
        }
        $dir = self::liveHeartbeatDir();
        $target = $dir . DIRECTORY_SEPARATOR . $clean . '.json';
        $payload = json_encode([
            'st' => 'ended',
            'status' => 'ended',
            'ended' => true,
        ], JSON_UNESCAPED_SLASHES);
        if (is_dir($dir) && is_string($payload)) {
            $tmp = $target . '.tmp.' . bin2hex(random_bytes(4));
            if (@file_put_contents($tmp, $payload, LOCK_EX) !== false) {
                @chmod($tmp, 0644);
                if (!@rename($tmp, $target)) {
                    @unlink($tmp);
                    @unlink($target);
                }
            }
        } elseif (is_file($target)) {
            @unlink($target);
        }
    }

    private const ALLOWED_DISPLAY_TYPES = [
        'STATE_SYNC',
        'DRAW_UPDATE',
        'PAUSE_STATE',
        'AUTO_DRAW_TIMER',
        'CLAIM_VERIFYING',
        'CLAIM_FALSE_X',
        'VERIFY_OVERLAY',
        'CLEAR_OVERLAY',
        'ROUND_SUMMARY',
        'DISPLAY_SETTINGS',
        'STANDBY',
    ];

    /**
     * Host-only: Zero-DB static display relay (assets/live/display_{CODE}.json).
     * Mirrors every Cast display message so multiple independent Web Audience Displays
     * can follow the same 3-letter Game Code simultaneously.
     *
     * @param array<string, mixed> $payload
     * @return array<string, mixed>
     */
    public static function pushDisplaySync(
        PDO $pdo,
        int $hostUserId,
        string $rawCode,
        string $type,
        array $payload
    ): array {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $cleanType = strtoupper(trim($type));
        if (!in_array($cleanType, self::ALLOWED_DISPLAY_TYPES, true)) {
            Http::json(400, ['ok' => false, 'error' => 'Unsupported display sync type.']);
        }

        $chk = $pdo->prepare(
            "SELECT id, code FROM game_sessions WHERE code = :c AND host_user_id = :uid AND status = 'active' LIMIT 1"
        );
        $chk->execute([':c' => $code, ':uid' => $hostUserId]);
        $row = $chk->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
        }

        $dir = self::ensureLiveHeartbeatDir();
        if (!is_dir($dir)) {
            Http::json(500, ['ok' => false, 'error' => 'Live relay directory unavailable.']);
        }

        $target = $dir . DIRECTORY_SEPARATOR . 'display_' . $code . '.json';
        $doc = [
            'code' => $code,
            'eventSeq' => 0,
            'ended' => false,
            'state' => [],
            'lastEvent' => null,
        ];
        if (is_file($target)) {
            $rawExisting = @file_get_contents($target);
            if (is_string($rawExisting) && $rawExisting !== '') {
                $decoded = json_decode($rawExisting, true);
                if (is_array($decoded)) {
                    $doc = array_merge($doc, $decoded);
                    if (!is_array($doc['state'] ?? null)) {
                        $doc['state'] = [];
                    }
                }
            }
        }

        $seq = ((int)($doc['eventSeq'] ?? 0)) + 1;
        $state = $doc['state'];

        switch ($cleanType) {
            case 'STATE_SYNC':
                $state = $payload;
                $state['inStandby'] = false;
                break;

            case 'DRAW_UPDATE':
                foreach (['drawnKeys', 'currentKey', 'currentImageUrl', 'gameCode', 'joinUrl', 'joinUrlShort', 'showQrLobby', 'players'] as $field) {
                    if (array_key_exists($field, $payload)) {
                        $state[$field] = $payload[$field];
                    }
                }
                if (array_key_exists('autoDrawTimer', $payload)) {
                    $state['autoDrawTimer'] = $payload['autoDrawTimer'];
                }
                $state['roundSummary'] = null;
                $state['pauseState'] = ['paused' => false, 'showOverlay' => false];
                if (!array_key_exists('clearOverlay', $payload) || $payload['clearOverlay'] !== false) {
                    $state['overlayState'] = null;
                }
                $state['inStandby'] = false;
                break;

            case 'PAUSE_STATE':
                $state['pauseState'] = [
                    'paused' => !empty($payload['paused']),
                    'showOverlay' => !empty($payload['showOverlay']),
                ];
                if (array_key_exists('autoDrawTimer', $payload)) {
                    $state['autoDrawTimer'] = $payload['autoDrawTimer'];
                }
                break;

            case 'AUTO_DRAW_TIMER':
                $state['autoDrawTimer'] = $payload;
                break;

            case 'CLAIM_VERIFYING':
                $state['overlayState'] = [
                    'status' => 'verifying',
                    'playerName' => (string)($payload['playerName'] ?? 'Player'),
                ];
                $state['roundSummary'] = null;
                $state['inStandby'] = false;
                break;

            case 'CLAIM_FALSE_X':
                // Transient animation handled by lastEvent; clear persisted overlay
                $state['overlayState'] = null;
                break;

            case 'VERIFY_OVERLAY':
            case 'CLEAR_OVERLAY':
                $st = strtolower(trim((string)($payload['status'] ?? $payload['type'] ?? '')));
                if ($cleanType === 'CLEAR_OVERLAY' || in_array($st, ['', 'clear', 'none', 'dismiss'], true)) {
                    $state['overlayState'] = null;
                    if (!array_key_exists('clearRoundSummary', $payload) || $payload['clearRoundSummary'] !== false) {
                        $state['roundSummary'] = null;
                    }
                } else {
                    $state['overlayState'] = $payload;
                    $state['roundSummary'] = null;
                    $state['inStandby'] = false;
                }
                break;

            case 'ROUND_SUMMARY':
                $state['roundSummary'] = $payload;
                $state['overlayState'] = null;
                $state['autoDrawTimer'] = null;
                $state['pauseState'] = ['paused' => false, 'showOverlay' => false];
                $state['inStandby'] = false;
                break;

            case 'DISPLAY_SETTINGS':
                $existingSettings = is_array($state['displaySettings'] ?? null) ? $state['displaySettings'] : [];
                $state['displaySettings'] = array_merge($existingSettings, $payload);
                break;

            case 'STANDBY':
                $state['inStandby'] = true;
                $state['overlayState'] = null;
                $state['roundSummary'] = null;
                $state['autoDrawTimer'] = null;
                $state['pauseState'] = ['paused' => false, 'showOverlay' => false];
                $state['standby'] = $payload;
                break;
        }

        $doc['code'] = $code;
        $doc['eventSeq'] = $seq;
        $doc['ended'] = false;
        $doc['updatedAt'] = gmdate('c');
        $doc['state'] = $state;
        $doc['lastEvent'] = [
            'seq' => $seq,
            'type' => $cleanType,
            'payload' => $payload,
            'ts' => (int)round(microtime(true) * 1000),
        ];

        $encoded = json_encode($doc, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if (is_string($encoded)) {
            $tmp = $target . '.tmp.' . bin2hex(random_bytes(4));
            if (@file_put_contents($tmp, $encoded, LOCK_EX) !== false) {
                @chmod($tmp, 0644);
                if (!@rename($tmp, $target)) {
                    @unlink($tmp);
                    @file_put_contents($target, $encoded, LOCK_EX);
                    @chmod($target, 0644);
                }
            }
        }

        // Opportunistically prune stale display_*.json files older than 24 hours (~1 in 50 calls)
        if (random_int(1, 50) === 1) {
            $cutoff = time() - 86400;
            $files = @glob($dir . DIRECTORY_SEPARATOR . 'display_*.json');
            if (is_array($files)) {
                foreach ($files as $f) {
                    $mt = @filemtime($f);
                    if ($mt !== false && $mt < $cutoff) {
                        @unlink($f);
                    }
                }
            }
        }

        return ['ok' => true, 'eventSeq' => $seq];
    }

    public static function markDisplayEnded(string $code): void
    {
        $clean = self::sanitizeCode($code);
        if ($clean === null) {
            return;
        }
        $dir = self::ensureLiveHeartbeatDir();
        if (!is_dir($dir)) {
            return;
        }
        $target = $dir . DIRECTORY_SEPARATOR . 'display_' . $clean . '.json';
        $seq = 0;
        if (is_file($target)) {
            $raw = @file_get_contents($target);
            if (is_string($raw) && $raw !== '') {
                $decoded = json_decode($raw, true);
                if (is_array($decoded)) {
                    $seq = (int)($decoded['eventSeq'] ?? 0);
                }
            }
        }
        $payload = json_encode([
            'code' => $clean,
            'ended' => true,
            'status' => 'ended',
            'st' => 'ended',
            'eventSeq' => $seq + 1,
            'updatedAt' => gmdate('c'),
        ], JSON_UNESCAPED_SLASHES);
        if (!is_string($payload)) {
            return;
        }
        $tmp = $target . '.tmp.' . bin2hex(random_bytes(4));
        if (@file_put_contents($tmp, $payload, LOCK_EX) !== false) {
            @chmod($tmp, 0644);
            if (!@rename($tmp, $target)) {
                @unlink($tmp);
                @file_put_contents($target, $payload, LOCK_EX);
                @chmod($target, 0644);
            }
        }
    }

    private static function supersedeOlderActiveSessions(PDO $pdo): void
    {
        $sel = $pdo->query(
            "SELECT DISTINCT s1.id, s1.code
             FROM game_sessions s1
             INNER JOIN game_sessions s2
               ON s2.host_user_id = s1.host_user_id
              AND COALESCE(s2.host_token_id, 0) = COALESCE(s1.host_token_id, 0)
              AND s2.status = 'active'
              AND s2.expires_at > UTC_TIMESTAMP()
              AND s2.id > s1.id
             WHERE s1.status = 'active'"
        );
        if ($sel === false) {
            return;
        }
        $rows = $sel->fetchAll();
        if (empty($rows)) {
            return;
        }
        $ids = [];
        $codes = [];
        foreach ($rows as $r) {
            $ids[] = (int)$r['id'];
            $c = self::sanitizeCode((string)($r['code'] ?? ''));
            if ($c !== null) {
                $codes[] = $c;
            }
        }
        if (!empty($ids)) {
            $placeholders = implode(',', array_fill(0, count($ids), '?'));
            $updClaims = $pdo->prepare(
                "UPDATE session_bingo_claims
                 SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                 WHERE session_id IN ({$placeholders}) AND status IN ('pending', 'verifying')"
            );
            $updClaims->execute($ids);

            $endStmt = $pdo->prepare(
                "UPDATE game_sessions SET status = 'ended' WHERE id IN ({$placeholders})"
            );
            $endStmt->execute($ids);
        }
        foreach ($codes as $c) {
            self::deleteLiveHeartbeat($c);
            self::markDisplayEnded($c);
        }
    }

    public static function pruneExpired(PDO $pdo): void
    {
        self::supersedeOlderActiveSessions($pdo);
        $staleMap = [];
        foreach ([
            "SELECT code FROM game_sessions WHERE status = 'ended'",
            "SELECT code FROM game_sessions WHERE expires_at <= UTC_TIMESTAMP()",
        ] as $sql) {
            $sel = $pdo->query($sql);
            if ($sel === false) {
                continue;
            }
            foreach ($sel->fetchAll() as $r) {
                $c = self::sanitizeCode((string)($r['code'] ?? ''));
                if ($c !== null) {
                    $staleMap[$c] = true;
                }
            }
        }
        $pdo->exec("DELETE FROM game_sessions WHERE status = 'ended'");
        $pdo->exec("DELETE FROM game_sessions WHERE expires_at <= UTC_TIMESTAMP()");
        foreach (array_keys($staleMap) as $c) {
            self::deleteLiveHeartbeat($c);
            self::markDisplayEnded($c);
        }
    }

    private static function generateUniqueCode(PDO $pdo, int $length = 3): string
    {
        $len = max(3, min(10, $length));
        $alpha = self::CODE_ALPHABET;
        $max = strlen($alpha) - 1;
        $chk = $pdo->prepare('SELECT id FROM game_sessions WHERE code = :c LIMIT 1');
        for ($attempt = 0; $attempt < 80; $attempt++) {
            $code = '';
            for ($i = 0; $i < $len; $i++) {
                $code .= $alpha[random_int(0, $max)];
            }
            $chk->execute([':c' => $code]);
            if ($chk->fetch() === false) {
                return $code;
            }
        }
        throw new \RuntimeException('Could not allocate a unique ' . $len . '-letter game code. Please try again.');
    }

    /**
     * @return array{paper: int, mobile: int, total: int}
     */
    private static function getSeedCounts(PDO $pdo, int $sessionId, int $roundNumber = 1): array
    {
        $rnd = max(1, $roundNumber);
        $paperStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM session_issued_seeds WHERE session_id = :sid AND source = 'paper'"
        );
        $paperStmt->execute([':sid' => $sessionId]);
        $paper = (int)$paperStmt->fetchColumn();

        $mobileStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND source = 'mobile'"
        );
        $mobileStmt->execute([':sid' => $sessionId, ':rnd' => $rnd]);
        $mobile = (int)$mobileStmt->fetchColumn();

        return ['paper' => $paper, 'mobile' => $mobile, 'total' => $paper + $mobile];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function formatSessionSummary(PDO $pdo, array $row): array
    {
        $drawn = [];
        if (!empty($row['drawn_keys_json']) && is_string($row['drawn_keys_json'])) {
            $d = json_decode($row['drawn_keys_json'], true);
            if (is_array($d)) {
                $drawn = array_values(array_map('strval', $d));
            }
        }
        $roundNumber = max(1, (int)($row['round_number'] ?? 1));
        $counts = self::getSeedCounts($pdo, (int)$row['id'], $roundNumber);
        $hasFreeSpace = self::resolveHasFreeSpace($row);
        $callerState = self::callerStateFromRow($row);
        return [
            'id' => (int)$row['id'],
            'code' => (string)$row['code'],
            'libraryId' => (int)$row['library_id'],
            'libraryName' => (string)($row['library_name'] ?? 'Custom Bingo'),
            'hasFreeSpace' => $hasFreeSpace,
            'started' => !empty($row['started']) || count($drawn) > 0,
            'roundNumber' => $roundNumber,
            'drawnKeys' => $drawn,
            'drawnCount' => count($drawn),
            'minDrawsForBingo' => self::minDrawsForFreeSpace($hasFreeSpace),
            'cardPriceCents' => (int)$row['card_price_cents'],
            'maxCardsPerPlayer' => (int)$row['max_cards_per_player'],
            'playAlongEnabled' => !empty($row['play_along_enabled']),
            'autoDrawSeconds' => isset($row['auto_draw_seconds']) && $row['auto_draw_seconds'] !== null ? (int)$row['auto_draw_seconds'] : null,
            'showQrLobby' => array_key_exists('show_qr_lobby', $row) ? !empty($row['show_qr_lobby']) : true,
            'stateVersion' => max(1, (int)($row['state_version'] ?? 1)),
            'callerState' => $callerState,
            'serverNowMs' => self::nowMs(),
            'seedCounts' => $counts,
            'createdAt' => $row['created_at'],
            'updatedAt' => $row['updated_at'],
            'expiresAt' => $row['expires_at'],
            'expiresAtMs' => !empty($row['expires_at']) ? (int)(strtotime((string)$row['expires_at'] . ' UTC') * 1000) : null,
        ];
    }

    /**
     * Lists all active sessions owned by the current host user (optionally filtered by libraryId).
     * When $hostTokenId is non-null (guest mode), only returns sessions created by that guest token.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listForHost(PDO $pdo, int $hostUserId, ?int $libraryId = null, ?int $hostTokenId = null): array
    {
        self::pruneExpired($pdo);
        $sql = "
            SELECT gs.*, l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space
            FROM game_sessions gs
            INNER JOIN libraries l ON l.id = gs.library_id
            WHERE gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
        ";
        $params = [':uid' => $hostUserId];
        if ($hostTokenId !== null) {
            $sql .= ' AND gs.host_token_id = :tid';
            $params[':tid'] = $hostTokenId;
        }
        if ($libraryId !== null && $libraryId > 0) {
            $sql .= ' AND gs.library_id = :lid';
            $params[':lid'] = $libraryId;
        }
        $sql .= ' ORDER BY gs.updated_at DESC, gs.id DESC';
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[] = self::formatSessionSummary($pdo, $r);
        }
        return $out;
    }

    /**
     * Publishes a new session or updates an existing active session for the host's library.
     * When forceNewCode=true, deletes oldCode (invalidating its mobile seeds) and starts fresh (0 drawn).
     * When $hostTokenId is non-null (guest mode), assigns a 4-letter code, caps expiry at 1 hour,
     * forces free cards ($0), and isolates superseded-session cleanup to that guest token.
     *
     * @param array<string, mixed> $hostUser
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function publish(PDO $pdo, array $hostUser, array $body, ?int $hostTokenId = null): array
    {
        self::pruneExpired($pdo);
        $isGuest = ($hostTokenId !== null);
        $hostUserId = (int)$hostUser['id'];
        $libraryId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        if ($libraryId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }

        $lib = LibraryRepo::getForUser($pdo, $hostUserId, $libraryId);
        if ($lib === null) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        $itemCount = count($lib['items']);
        $hasFreeSpace = array_key_exists('hasFreeSpace', $body)
            ? (bool)$body['hasFreeSpace']
            : !empty($lib['hasFreeSpace']);
        if ($itemCount < 25) {
            $hasFreeSpace = true;
        }
        $needed = $hasFreeSpace ? 24 : 25;
        if ($itemCount < $needed) {
            Http::json(400, ['ok' => false, 'error' => 'Library needs at least ' . $needed . ' items before publishing a Game Code.']);
        }

        $forceNew = !empty($body['forceNewCode']);
        $oldCode = isset($body['oldCode']) ? self::sanitizeCode((string)$body['oldCode']) : null;
        $requestedCode = (!$forceNew && isset($body['code'])) ? self::sanitizeCode((string)$body['code']) : null;
        $priceCents = $isGuest ? 0 : max(0, min(50000, (int)($body['cardPriceCents'] ?? 0)));
        if ($priceCents > 0 && !Auth::canSellCards($hostUser)) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Only authorized card sellers can charge for digital cards.',
            ]);
        }
        if ($priceCents > 0) {
            $branding = SettingsRepo::getPublicBranding($pdo);
            $minPrice = max(self::MIN_PAID_CARD_PRICE_CENTS, (int)($branding['minCardPriceCents'] ?? self::MIN_PAID_CARD_PRICE_CENTS));
            // Enforce $0.25 (25 cent) price increments
            $priceCents = (int)(round($priceCents / 25) * 25);
            if ($priceCents < $minPrice) {
                Http::json(400, [
                    'ok' => false,
                    'error' => 'Paid cards require a minimum price of $' . number_format($minPrice / 100, 2) . ' per card (in $0.25 increments, or $0.00 for free games).',
                ]);
            }
        }
        $maxCards = max(1, min(20, (int)($body['maxCardsPerPlayer'] ?? 1)));

        $drawnKeys = [];
        if (!$forceNew && isset($body['drawnKeys']) && is_array($body['drawnKeys'])) {
            $drawnKeys = array_values(array_map('strval', $body['drawnKeys']));
        }
        $started = !$forceNew && (!empty($body['started']) || count($drawnKeys) > 0);
        $drawnJson = json_encode($drawnKeys, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $supersededCodes = [];
        $pdo->beginTransaction();
        try {
            // Serialize publish per host so concurrent requests can never leave >1 active session
            $hostLock = $pdo->prepare('SELECT id FROM users WHERE id = :uid FOR UPDATE');
            $hostLock->execute([':uid' => $hostUserId]);

            $existing = null;
            if ($requestedCode !== null) {
                $exSql = "SELECT * FROM game_sessions WHERE code = :c AND host_user_id = :uid AND status = 'active'";
                $exParams = [':c' => $requestedCode, ':uid' => $hostUserId];
                if ($isGuest) {
                    $exSql .= ' AND host_token_id = :tid';
                    $exParams[':tid'] = $hostTokenId;
                }
                $sel = $pdo->prepare($exSql . ' LIMIT 1 FOR UPDATE');
                $sel->execute($exParams);
                $row = $sel->fetch();
                if (is_array($row)) {
                    $existing = $row;
                }
            }

            // Collect any previous active sessions for this host (or guest token) that are being superseded
            // (all active sessions except the one being updated in-place via $existing).
            $prevSql = "SELECT id, code FROM game_sessions WHERE host_user_id = :uid AND status = 'active'";
            $prevParams = [':uid' => $hostUserId];
            if ($isGuest) {
                $prevSql .= ' AND host_token_id = :tid';
                $prevParams[':tid'] = $hostTokenId;
            }
            if ($existing !== null) {
                $prevSql .= ' AND id <> :keepId';
                $prevParams[':keepId'] = (int)$existing['id'];
            }
            $prevStmt = $pdo->prepare($prevSql);
            $prevStmt->execute($prevParams);
            $prevIds = [];
            foreach ($prevStmt->fetchAll() as $prevRow) {
                $prevIds[] = (int)$prevRow['id'];
                $prevCode = self::sanitizeCode((string)($prevRow['code'] ?? ''));
                if ($prevCode !== null && !in_array($prevCode, $supersededCodes, true)) {
                    $supersededCodes[] = $prevCode;
                }
            }

            if ($forceNew && $oldCode !== null && !in_array($oldCode, $supersededCodes, true)) {
                $supersededCodes[] = $oldCode;
            }

            // Mark superseded sessions as ended and supersede any open bingo claims
            if (!empty($prevIds)) {
                $placeholders = implode(',', array_fill(0, count($prevIds), '?'));
                $updClaims = $pdo->prepare(
                    "UPDATE session_bingo_claims
                     SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                     WHERE session_id IN ({$placeholders}) AND status IN ('pending', 'verifying')"
                );
                $updClaims->execute($prevIds);

                $endPrev = $pdo->prepare(
                    "UPDATE game_sessions SET status = 'ended' WHERE id IN ({$placeholders})"
                );
                $endPrev->execute($prevIds);
            }

            // If rolling over via New Code, also ensure oldCode is marked ended in case it wasn't status='active'
            if ($forceNew && $oldCode !== null) {
                $endOldSql = "UPDATE game_sessions SET status = 'ended' WHERE code = :c AND host_user_id = :uid";
                $endOldParams = [':c' => $oldCode, ':uid' => $hostUserId];
                if ($isGuest) {
                    $endOldSql .= ' AND host_token_id = :tid';
                    $endOldParams[':tid'] = $hostTokenId;
                }
                $endOld = $pdo->prepare($endOldSql);
                $endOld->execute($endOldParams);
            }

            if ($existing !== null) {
                $sessionId = (int)$existing['id'];
                $code = (string)$existing['code'];
                $existingDrawnCount = self::countDrawnKeys(is_string($existing['drawn_keys_json'] ?? null) ? $existing['drawn_keys_json'] : null);
                $activePlayerStmt = $pdo->prepare('SELECT COUNT(*) FROM session_players WHERE session_id = :sid AND left_at IS NULL');
                $activePlayerStmt->execute([':sid' => $sessionId]);
                $activePlayerCount = (int)$activePlayerStmt->fetchColumn();
                $effectiveFreeSpace = $hasFreeSpace;
                if ($existingDrawnCount > 0 || $activePlayerCount > 0) {
                    $effectiveFreeSpace = ($existing['has_free_space'] !== null)
                        ? !empty($existing['has_free_space'])
                        : !empty($lib['hasFreeSpace']);
                } else {
                    // Clean up any orphaned unplayed mobile seeds for this empty unstarted round
                    $roundNum = max(1, (int)($existing['round_number'] ?? 1));
                    $delOrphan = $pdo->prepare("DELETE FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND source = 'mobile'");
                    $delOrphan->execute([':sid' => $sessionId, ':rnd' => $roundNum]);
                }
                $updCaller = self::callerStateFromRow($existing);
                $libChanged = ((int)$existing['library_id'] !== $libraryId);
                $libReveal = LibraryValidation::normalizeCallReveal(
                    is_array($lib['callReveal'] ?? null) ? $lib['callReveal'] : null
                );
                if ($libChanged) {
                    foreach (array_keys(LibraryValidation::DEFAULT_CALL_REVEAL) as $rKey) {
                        $updCaller[$rKey] = array_key_exists($rKey, $body)
                            ? (bool)$body[$rKey]
                            : $libReveal[$rKey];
                    }
                } else {
                    foreach (array_keys(LibraryValidation::DEFAULT_CALL_REVEAL) as $rKey) {
                        if (array_key_exists($rKey, $body)) {
                            $updCaller[$rKey] = (bool)$body[$rKey];
                        }
                    }
                }
                $upd = $pdo->prepare(
                    "UPDATE game_sessions
                     SET library_id = :lid,
                         started = :st,
                         started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END,
                         drawn_keys_json = :dk,
                         card_price_cents = :price,
                         max_cards_per_player = :maxc,
                         has_free_space = :free,
                         state_version = state_version + 1,
                         caller_state_json = :cs,
                         status = 'active',
                         expires_at = CASE WHEN host_token_id IS NOT NULL THEN expires_at ELSE UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR END
                     WHERE id = :id"
                );
                $upd->execute([
                    ':lid' => $libraryId,
                    ':st' => $started ? 1 : 0,
                    ':st2' => $started ? 1 : 0,
                    ':dk' => $drawnJson,
                    ':price' => $priceCents,
                    ':maxc' => $maxCards,
                    ':free' => $effectiveFreeSpace ? 1 : 0,
                    ':cs' => json_encode($updCaller, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                    ':id' => $sessionId,
                ]);
            } else {
                $code = self::generateUniqueCode($pdo, $isGuest ? self::GUEST_CODE_LENGTH : 3);
                $ttlHours = $isGuest ? self::GUEST_SESSION_TTL_HOURS : self::SESSION_TTL_HOURS;
                $libReveal = LibraryValidation::normalizeCallReveal(
                    is_array($lib['callReveal'] ?? null) ? $lib['callReveal'] : null
                );
                $initCaller = self::defaultCallerState(null, true, $libReveal);
                foreach (array_keys(LibraryValidation::DEFAULT_CALL_REVEAL) as $rKey) {
                    if (array_key_exists($rKey, $body)) {
                        $initCaller[$rKey] = (bool)$body[$rKey];
                    }
                }
                $ins = $pdo->prepare(
                    "INSERT INTO game_sessions
                        (code, host_user_id, host_token_id, library_id, started, started_at, drawn_keys_json, card_price_cents, max_cards_per_player, has_free_space, state_version, caller_state_json, status, expires_at)
                     VALUES
                        (:code, :uid, :htid, :lid, 0, NULL, '[]', :price, :maxc, :free, 1, :cs, 'active', UTC_TIMESTAMP() + INTERVAL {$ttlHours} HOUR)"
                );
                $ins->execute([
                    ':code' => $code,
                    ':uid' => $hostUserId,
                    ':htid' => $hostTokenId,
                    ':lid' => $libraryId,
                    ':price' => $priceCents,
                    ':maxc' => $maxCards,
                    ':free' => $hasFreeSpace ? 1 : 0,
                    ':cs' => json_encode($initCaller, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ]);
                $sessionId = (int)$pdo->lastInsertId();
            }

            // Copy all registered paper seeds for this library into session_issued_seeds
            if (!empty($lib['paperSeeds'])) {
                $insSeed = $pdo->prepare(
                    "INSERT IGNORE INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'paper')"
                );
                foreach ($lib['paperSeeds'] as $pSeed) {
                    $sInt = (int)$pSeed;
                    if ($sInt > 0) {
                        $insSeed->execute([':sid' => $sessionId, ':seed' => $sInt]);
                    }
                }
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $selFinal = $pdo->prepare(
            'SELECT gs.*, l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id WHERE gs.id = :id LIMIT 1'
        );
        $selFinal->execute([':id' => $sessionId]);
        $finalRow = $selFinal->fetch();
        $summary = self::formatSessionSummary($pdo, $finalRow);
        $newCode = (string)$summary['code'];

        // Notify every connected player phone and audience display that superseded session(s) ended
        foreach ($supersededCodes as $supCode) {
            if ($supCode !== $newCode) {
                self::deleteLiveHeartbeat($supCode);
                self::markDisplayEnded($supCode);
            }
        }

        $pubCaller = is_array($summary['callerState'] ?? null) ? $summary['callerState'] : [];
        self::writeLiveHeartbeat(
            $newCode,
            (int)$summary['drawnCount'],
            (int)$summary['minDrawsForBingo'],
            (int)$summary['roundNumber'],
            (int)$summary['cardPriceCents'],
            'active',
            !empty($pubCaller['timerPaused']) || !empty($pubCaller['pauseOverlayVisible']),
            (int)($pubCaller['boardResetSeq'] ?? 0)
        );
        self::writeDisplaySnapshot($pdo, $sessionId, 'STATE_SYNC');
        return $summary;
    }

    /**
     * Host-only server-authoritative draw endpoint (POST /sessions/{code}/draw).
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function drawNext(PDO $pdo, int $hostUserId, string $rawCode, array $body = []): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $reason = strtolower(trim((string)($body['reason'] ?? 'manual')));
        if ($reason !== 'auto_draw') {
            $reason = 'manual';
        }
        $hasExpected = array_key_exists('expectedVersion', $body) && $body['expectedVersion'] !== null && is_numeric($body['expectedVersion']);
        $expectedVersion = $hasExpected ? (int)$body['expectedVersion'] : null;
        $nowMs = self::nowMs();

        $expiredChanged = false;
        $didDraw = false;
        $didConflict = false;
        $noopReason = null;
        $drawnKey = null;
        $sessionId = 0;
        $finalRow = null;
        $callerState = null;

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name,
                        gs.has_free_space AS session_has_free_space,
                        l.has_free_space AS library_has_free_space
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE"
            );
            $sel->execute([':c' => $code, ':uid' => $hostUserId]);
            $row = $sel->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
            $sessionId = (int)$row['id'];
            $stateVersion = max(1, (int)($row['state_version'] ?? 1));
            $drawnKeys = self::drawnKeysFromRow($row);
            $callerState = self::callerStateFromRow($row);
            $expiredChanged = self::lazyExpireOverlay($callerState, $nowMs);

            if ($callerState['verifyingClaimId'] !== null || $callerState['overlayState'] !== null) {
                $noopReason = 'overlay_active';
                if ($expiredChanged) {
                    $stateVersion++;
                    $row['state_version'] = $stateVersion;
                    $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                        ->execute([
                            ':sv' => $stateVersion,
                            ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            ':id' => $sessionId,
                        ]);
                }
                $finalRow = $row;
                $pdo->commit();
            } elseif ($reason === 'auto_draw') {
                $nextAt = $callerState['timerNextAtMs'];
                $due = !empty($callerState['timerActive'])
                    && empty($callerState['timerPaused'])
                    && $nextAt !== null
                    && $nowMs >= ((int)$nextAt - 250);
                if (!$due) {
                    if ($expiredChanged) {
                        $stateVersion++;
                        $row['state_version'] = $stateVersion;
                        $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                            ->execute([
                                ':sv' => $stateVersion,
                                ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                                ':id' => $sessionId,
                            ]);
                    }
                    $finalRow = $row;
                    $pdo->commit();
                } else {
                    $canProceed = true;
                }
            } elseif ($expectedVersion !== null && $expectedVersion !== $stateVersion) {
                $didConflict = true;
                if ($expiredChanged) {
                    $stateVersion++;
                    $row['state_version'] = $stateVersion;
                    $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                        ->execute([
                            ':sv' => $stateVersion,
                            ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            ':id' => $sessionId,
                        ]);
                }
                $finalRow = $row;
                $pdo->commit();
            } else {
                $canProceed = true;
            }

            if (!empty($canProceed)) {
                $itStmt = $pdo->prepare('SELECT item_number, label FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC');
                $itStmt->execute([':lid' => (int)$row['library_id']]);
                $drawnSet = array_fill_keys($drawnKeys, true);
                $remaining = [];
                foreach ($itStmt->fetchAll() as $it) {
                    $k = LibraryValidation::canonicalItemKey((int)$it['item_number'], (string)$it['label']);
                    if (!isset($drawnSet[$k])) {
                        $remaining[] = $k;
                    }
                }

                if (empty($remaining)) {
                    $noopReason = 'deck_empty';
                    $wasTimerChanged = !empty($callerState['timerActive'])
                        || !empty($callerState['timerPaused'])
                        || $callerState['timerNextAtMs'] !== null
                        || empty($callerState['finalDrawCompleted']);
                    $callerState['timerActive'] = false;
                    $callerState['timerPaused'] = false;
                    $callerState['timerNextAtMs'] = null;
                    $callerState['timerRemainingMs'] = null;
                    if (empty($callerState['finalDrawCompleted'])) {
                        $callerState['finalDrawCompleted'] = true;
                        $callerState['finalDrawCompletedAtMs'] = $nowMs;
                    }
                    if ($expiredChanged || $wasTimerChanged) {
                        $stateVersion++;
                        $row['state_version'] = $stateVersion;
                        $csJson = json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                        $row['caller_state_json'] = $csJson;
                        $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                            ->execute([
                                ':sv' => $stateVersion,
                                ':cs' => $csJson,
                                ':id' => $sessionId,
                            ]);
                    }
                    $finalRow = $row;
                    $pdo->commit();
                } else {
                    $idx = random_int(0, count($remaining) - 1);
                    $drawnKey = $remaining[$idx];
                    $drawnKeys[] = $drawnKey;
                    $didDraw = true;

                    $callerState['roundSummary'] = null;
                    $callerState['pauseOverlayVisible'] = false;
                    $isFinalItemDraw = (count($remaining) <= 1);
                    if (!empty($callerState['timedDrawsEnabled'])) {
                        $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                        $callerState['timerActive'] = true;
                        $callerState['timerPaused'] = false;
                        $callerState['timerNextAtMs'] = $nowMs + ($adSec * 1000);
                        $callerState['timerRemainingMs'] = $isFinalItemDraw ? ($adSec * 1000) : null;
                        $callerState['finalDrawCompleted'] = false;
                        $callerState['finalDrawCompletedAtMs'] = null;
                    } else {
                        $callerState['timerActive'] = false;
                        $callerState['timerPaused'] = false;
                        $callerState['timerNextAtMs'] = null;
                        $callerState['timerRemainingMs'] = null;
                        $callerState['finalDrawCompleted'] = $isFinalItemDraw;
                        $callerState['finalDrawCompletedAtMs'] = $isFinalItemDraw ? $nowMs : null;
                    }

                    $stateVersion++;
                    $dkJson = json_encode($drawnKeys, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                    $csJson = json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                    $upd = $pdo->prepare(
                        "UPDATE game_sessions
                         SET started = 1,
                             started_at = COALESCE(started_at, UTC_TIMESTAMP()),
                             drawn_keys_json = :dk,
                             state_version = :sv,
                             caller_state_json = :cs,
                             expires_at = CASE WHEN host_token_id IS NOT NULL THEN expires_at ELSE UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR END
                         WHERE id = :id"
                    );
                    $upd->execute([
                        ':dk' => $dkJson,
                        ':sv' => $stateVersion,
                        ':cs' => $csJson,
                        ':id' => $sessionId,
                    ]);
                    $row['started'] = 1;
                    $row['drawn_keys_json'] = $dkJson;
                    $row['state_version'] = $stateVersion;
                    $row['caller_state_json'] = $csJson;
                    $finalRow = $row;
                    $pdo->commit();
                }
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $sessionState = self::formatAuthoritativeState($finalRow, $callerState, $nowMs);
        if ($didDraw || $expiredChanged || $noopReason === 'deck_empty') {
            self::writeLiveHeartbeat(
                $code,
                (int)$sessionState['drawnCount'],
                (int)$sessionState['minDrawsForBingo'],
                (int)$sessionState['roundNumber'],
                (int)$sessionState['cardPriceCents'],
                'active',
                !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
                (int)($callerState['boardResetSeq'] ?? 0),
                is_array($callerState['roundSummary'] ?? null)
            );
            self::writeDisplaySnapshot($pdo, $sessionId, $didDraw ? 'DRAW_UPDATE' : 'STATE_SYNC');
        }

        if ($didConflict) {
            Http::json(409, [
                'ok' => false,
                'conflict' => true,
                'error' => 'Session updated on another device.',
                'serverNowMs' => $nowMs,
                'sessionState' => $sessionState,
            ]);
        }

        $resp = [
            'ok' => true,
            'noop' => !$didDraw,
            'serverNowMs' => $nowMs,
            'sessionState' => $sessionState,
        ];
        if ($noopReason !== null) {
            $resp['reason'] = $noopReason;
            if ($noopReason === 'deck_empty') {
                $resp['allDrawn'] = true;
            }
        }
        if ($drawnKey !== null) {
            $resp['drawnKey'] = $drawnKey;
        }
        return $resp;
    }

    /**
     * Host-only server-authoritative undo endpoint (POST /sessions/{code}/undo).
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function undoLastDraw(PDO $pdo, int $hostUserId, string $rawCode, array $body = []): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $hasExpected = array_key_exists('expectedVersion', $body) && $body['expectedVersion'] !== null && is_numeric($body['expectedVersion']);
        $expectedVersion = $hasExpected ? (int)$body['expectedVersion'] : null;
        $nowMs = self::nowMs();

        $didUndo = false;
        $didConflict = false;
        $expiredChanged = false;
        $undoneKey = null;
        $sessionId = 0;
        $finalRow = null;
        $callerState = null;

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name,
                        gs.has_free_space AS session_has_free_space,
                        l.has_free_space AS library_has_free_space
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE"
            );
            $sel->execute([':c' => $code, ':uid' => $hostUserId]);
            $row = $sel->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
            $sessionId = (int)$row['id'];
            $stateVersion = max(1, (int)($row['state_version'] ?? 1));
            $drawnKeys = self::drawnKeysFromRow($row);
            $callerState = self::callerStateFromRow($row);
            $expiredChanged = self::lazyExpireOverlay($callerState, $nowMs);

            if ($expectedVersion !== null && $expectedVersion !== $stateVersion) {
                $didConflict = true;
                if ($expiredChanged) {
                    $stateVersion++;
                    $row['state_version'] = $stateVersion;
                    $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                        ->execute([
                            ':sv' => $stateVersion,
                            ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            ':id' => $sessionId,
                        ]);
                }
                $finalRow = $row;
                $pdo->commit();
            } elseif (empty($drawnKeys)) {
                if ($expiredChanged) {
                    $stateVersion++;
                    $row['state_version'] = $stateVersion;
                    $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                        ->execute([
                            ':sv' => $stateVersion,
                            ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                            ':id' => $sessionId,
                        ]);
                }
                $finalRow = $row;
                $pdo->commit();
            } else {
                $undoneKey = array_pop($drawnKeys);
                $didUndo = true;
                $callerState['finalDrawCompleted'] = false;
                $callerState['finalDrawCompletedAtMs'] = null;
                $started = count($drawnKeys) > 0;
                if (!$started) {
                    $callerState['timerActive'] = false;
                    $callerState['timerPaused'] = false;
                    $callerState['timerNextAtMs'] = null;
                    $callerState['timerRemainingMs'] = null;
                    $callerState['pauseOverlayVisible'] = false;
                }
                $stateVersion++;
                $dkJson = json_encode(array_values($drawnKeys), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                $csJson = json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                $upd = $pdo->prepare(
                    "UPDATE game_sessions
                     SET started = :st,
                         started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END,
                         drawn_keys_json = :dk,
                         state_version = :sv,
                         caller_state_json = :cs,
                         expires_at = CASE WHEN host_token_id IS NOT NULL THEN expires_at ELSE UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR END
                     WHERE id = :id"
                );
                $upd->execute([
                    ':st' => $started ? 1 : 0,
                    ':st2' => $started ? 1 : 0,
                    ':dk' => $dkJson,
                    ':sv' => $stateVersion,
                    ':cs' => $csJson,
                    ':id' => $sessionId,
                ]);
                $row['started'] = $started ? 1 : 0;
                $row['drawn_keys_json'] = $dkJson;
                $row['state_version'] = $stateVersion;
                $row['caller_state_json'] = $csJson;
                $finalRow = $row;
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $sessionState = self::formatAuthoritativeState($finalRow, $callerState, $nowMs);
        if ($didUndo || $expiredChanged) {
            self::writeLiveHeartbeat(
                $code,
                (int)$sessionState['drawnCount'],
                (int)$sessionState['minDrawsForBingo'],
                (int)$sessionState['roundNumber'],
                (int)$sessionState['cardPriceCents'],
                'active',
                !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
                (int)($callerState['boardResetSeq'] ?? 0),
                is_array($callerState['roundSummary'] ?? null)
            );
            self::writeDisplaySnapshot($pdo, $sessionId, $didUndo ? 'DRAW_UPDATE' : 'STATE_SYNC');
        }

        if ($didConflict) {
            Http::json(409, [
                'ok' => false,
                'conflict' => true,
                'error' => 'Session updated on another device.',
                'serverNowMs' => $nowMs,
                'sessionState' => $sessionState,
            ]);
        }

        $resp = [
            'ok' => true,
            'noop' => !$didUndo,
            'serverNowMs' => $nowMs,
            'sessionState' => $sessionState,
        ];
        if ($undoneKey !== null) {
            $resp['undoneKey'] = $undoneKey;
        }
        return $resp;
    }

    /**
     * Host-only server-authoritative caller state mutation endpoint (POST /sessions/{code}/caller-state).
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function updateCallerState(PDO $pdo, int $hostUserId, string $rawCode, array $body): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $nowMs = self::nowMs();
        $sessionId = 0;
        $finalRow = null;
        $callerState = null;
        $changed = false;
        $eventType = 'STATE_SYNC';

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name,
                        gs.has_free_space AS session_has_free_space,
                        l.has_free_space AS library_has_free_space
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE"
            );
            $sel->execute([':c' => $code, ':uid' => $hostUserId]);
            $row = $sel->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
            $sessionId = (int)$row['id'];
            $stateVersion = max(1, (int)($row['state_version'] ?? 1));
            $drawnKeys = self::drawnKeysFromRow($row);
            $drawnCount = count($drawnKeys);
            $callerState = self::callerStateFromRow($row);
            if (self::lazyExpireOverlay($callerState, $nowMs)) {
                $changed = true;
            }

            $newFreeSpace = null;
            if (array_key_exists('hasFreeSpace', $body) && $body['hasFreeSpace'] !== null) {
                $requestedFree = (bool)$body['hasFreeSpace'];
                $currentFree = self::resolveHasFreeSpace($row);
                if ($requestedFree !== $currentFree) {
                    $pCntStmt = $pdo->prepare('SELECT COUNT(*) FROM session_players WHERE session_id = :sid AND left_at IS NULL');
                    $pCntStmt->execute([':sid' => $sessionId]);
                    $activePlayers = (int)$pCntStmt->fetchColumn();
                    if ($drawnCount > 0 || $activePlayers > 0) {
                        $pdo->rollBack();
                        Http::json(409, [
                            'ok' => false,
                            'error' => 'Free space setting can only be changed before any players join or numbers are drawn.',
                        ]);
                    }
                    $newFreeSpace = $requestedFree ? 1 : 0;
                    $changed = true;
                }
            }

            $revealFlagChanged = false;
            if (array_key_exists('showColumn', $body)) {
                $callerState['showColumn'] = (bool)$body['showColumn'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if (array_key_exists('waitToShowColumn', $body)) {
                $callerState['waitToShowColumn'] = (bool)$body['waitToShowColumn'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if (array_key_exists('showLabel', $body)) {
                $callerState['showLabel'] = (bool)$body['showLabel'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if (array_key_exists('waitToShowLabel', $body)) {
                $callerState['waitToShowLabel'] = (bool)$body['waitToShowLabel'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if (array_key_exists('showNumber', $body)) {
                $callerState['showNumber'] = (bool)$body['showNumber'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if (array_key_exists('includeCurrentInHistory', $body)) {
                $callerState['includeCurrentInHistory'] = (bool)$body['includeCurrentInHistory'];
                $changed = true;
                $revealFlagChanged = true;
            }
            if ($revealFlagChanged) {
                $persistedReveal = LibraryValidation::normalizeCallReveal($callerState);
                $pdo->prepare('UPDATE libraries SET call_reveal_json = :cr WHERE id = :lid AND owner_user_id = :uid')
                    ->execute([
                        ':cr' => json_encode($persistedReveal, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                        ':lid' => (int)$row['library_id'],
                        ':uid' => $hostUserId,
                    ]);
            }
            $newShowQr = null;
            if (array_key_exists('showQrLobby', $body)) {
                $callerState['showQrLobby'] = (bool)$body['showQrLobby'];
                $newShowQr = $callerState['showQrLobby'] ? 1 : 0;
                $changed = true;
            }
            $newAutoDrawDb = null;
            $updateAutoDrawDb = false;
            if (array_key_exists('autoDrawSeconds', $body) && is_numeric($body['autoDrawSeconds'])) {
                $adSec = max(5, min(120, (int)$body['autoDrawSeconds']));
                $callerState['autoDrawSeconds'] = $adSec;
                $updateAutoDrawDb = true;
                $newAutoDrawDb = !empty($callerState['timedDrawsEnabled']) ? $adSec : null;
                $changed = true;
            }
            if (array_key_exists('timedDrawsEnabled', $body)) {
                $enabled = (bool)$body['timedDrawsEnabled'];
                $callerState['timedDrawsEnabled'] = $enabled;
                $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                $updateAutoDrawDb = true;
                $newAutoDrawDb = $enabled ? $adSec : null;
                if (!$enabled) {
                    $callerState['timerActive'] = false;
                    $callerState['timerPaused'] = false;
                    $callerState['timerNextAtMs'] = null;
                    $callerState['timerRemainingMs'] = null;
                } elseif ($drawnCount > 0 && empty($callerState['timerActive'])) {
                    $callerState['timerActive'] = true;
                    $callerState['timerPaused'] = false;
                    $callerState['timerNextAtMs'] = $nowMs + ($adSec * 1000);
                    $callerState['timerRemainingMs'] = null;
                }
                $changed = true;
            }

            $action = strtolower(trim((string)($body['action'] ?? '')));
            switch ($action) {
                case 'pause':
                    if (!empty($callerState['timerActive']) && empty($callerState['timerPaused']) && $callerState['timerNextAtMs'] !== null) {
                        $callerState['timerRemainingMs'] = max(1000, (int)$callerState['timerNextAtMs'] - $nowMs);
                    }
                    $callerState['timerPaused'] = true;
                    $callerState['pauseOverlayVisible'] = true;
                    $eventType = 'PAUSE_STATE';
                    $changed = true;
                    break;

                case 'resume':
                    $callerState['timerPaused'] = false;
                    $callerState['pauseOverlayVisible'] = false;
                    $callerState['overlayState'] = null;
                    $callerState['overlayId'] = null;
                    $callerState['overlayExpiresAtMs'] = null;
                    $callerState['verifyingClaimId'] = null;
                    $callerState['wasRunningBeforeOverlay'] = false;
                    if (!empty($callerState['timerActive'])) {
                        $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                        $remMs = isset($callerState['timerRemainingMs']) && $callerState['timerRemainingMs'] !== null
                            ? max(1000, (int)$callerState['timerRemainingMs'])
                            : ($adSec * 1000);
                        $callerState['timerNextAtMs'] = $nowMs + $remMs;
                        $callerState['timerRemainingMs'] = null;
                    } elseif (!empty($callerState['timedDrawsEnabled']) && $drawnCount > 0) {
                        $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                        $callerState['timerActive'] = true;
                        $callerState['timerNextAtMs'] = $nowMs + ($adSec * 1000);
                        $callerState['timerRemainingMs'] = null;
                    }
                    $eventType = 'PAUSE_STATE';
                    $changed = true;
                    break;

                case 'dismiss_pause_overlay':
                    $callerState['pauseOverlayVisible'] = false;
                    $eventType = 'PAUSE_STATE';
                    $changed = true;
                    break;

                case 'dismiss_overlay':
                    $reqOid = isset($body['overlayId']) && is_string($body['overlayId']) ? trim($body['overlayId']) : '';
                    $curOid = is_string($callerState['overlayId'] ?? null) ? (string)$callerState['overlayId'] : '';
                    if ($reqOid === '' || $curOid === '' || hash_equals($curOid, $reqOid)) {
                        $callerState['overlayState'] = null;
                        $callerState['overlayId'] = null;
                        $callerState['overlayExpiresAtMs'] = null;
                        if (!empty($callerState['wasRunningBeforeOverlay'])) {
                            $callerState['wasRunningBeforeOverlay'] = false;
                            if (!empty($callerState['timerActive']) && !empty($callerState['timerPaused'])) {
                                $callerState['timerPaused'] = false;
                                $adSec = max(5, min(120, (int)($callerState['autoDrawSeconds'] ?? 15)));
                                $remMs = isset($callerState['timerRemainingMs']) && $callerState['timerRemainingMs'] !== null
                                    ? max(1000, (int)$callerState['timerRemainingMs'])
                                    : ($adSec * 1000);
                                $callerState['timerNextAtMs'] = $nowMs + $remMs;
                                $callerState['timerRemainingMs'] = null;
                            }
                        }
                        $eventType = 'CLEAR_OVERLAY';
                        $changed = true;
                    }
                    break;

                case 'set_overlay':
                    $ov = is_array($body['overlayState'] ?? null) ? $body['overlayState'] : null;
                    if ($ov === null) {
                        $callerState['overlayState'] = null;
                        $callerState['overlayId'] = null;
                        $callerState['overlayExpiresAtMs'] = null;
                        $eventType = 'CLEAR_OVERLAY';
                    } else {
                        $st = strtolower(trim((string)($ov['status'] ?? $ov['type'] ?? '')));
                        if ($st === 'no_bingo') {
                            $st = 'no-bingo';
                        }
                        if ($st !== '') {
                            $ov['status'] = $st;
                            $ov['type'] = $st;
                        }
                        $oid = (isset($ov['overlayId']) && is_string($ov['overlayId']) && $ov['overlayId'] !== '')
                            ? $ov['overlayId']
                            : bin2hex(random_bytes(8));
                        $ov['overlayId'] = $oid;
                        $callerState['overlayId'] = $oid;
                        $callerState['overlayState'] = $ov;
                        if (isset($body['overlayExpiresAtMs']) && is_numeric($body['overlayExpiresAtMs'])) {
                            $callerState['overlayExpiresAtMs'] = (int)$body['overlayExpiresAtMs'];
                        } elseif (isset($body['durationMs']) && is_numeric($body['durationMs']) && (int)$body['durationMs'] > 0) {
                            $callerState['overlayExpiresAtMs'] = $nowMs + (int)$body['durationMs'];
                        } elseif ($st === 'no-bingo') {
                            $callerState['overlayExpiresAtMs'] = $nowMs + 4000;
                        } else {
                            $callerState['overlayExpiresAtMs'] = null;
                        }
                        $eventType = 'VERIFY_OVERLAY';
                    }
                    $changed = true;
                    break;

                case 'end_round_summary':
                    $callerState['roundSummary'] = is_array($body['roundSummary'] ?? null) ? $body['roundSummary'] : [];
                    $callerState['overlayState'] = null;
                    $callerState['overlayId'] = null;
                    $callerState['overlayExpiresAtMs'] = null;
                    $callerState['verifyingClaimId'] = null;
                    $callerState['timerActive'] = false;
                    $callerState['timerPaused'] = false;
                    $callerState['timerNextAtMs'] = null;
                    $callerState['timerRemainingMs'] = null;
                    $callerState['pauseOverlayVisible'] = false;
                    $callerState['wasRunningBeforeOverlay'] = false;
                    $rnd = max(1, (int)($row['round_number'] ?? 1));
                    $pdo->prepare(
                        "UPDATE session_bingo_claims
                         SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                         WHERE session_id = :sid AND round_number = :rnd AND status IN ('pending', 'verifying')"
                    )->execute([':sid' => $sessionId, ':rnd' => $rnd]);
                    $eventType = 'ROUND_SUMMARY';
                    $changed = true;
                    break;

                case 'clear_round_summary':
                    $callerState['roundSummary'] = null;
                    $eventType = 'STATE_SYNC';
                    $changed = true;
                    break;

                case 'set_active_paper_batches':
                    $rawBatches = $body['batches'] ?? null;
                    if ($rawBatches === null) {
                        $callerState['activePaperBatches'] = null;
                    } elseif (is_array($rawBatches)) {
                        $cleanBatches = [];
                        $seenBatches = [];
                        foreach ($rawBatches as $b) {
                            if (!is_string($b) && !is_numeric($b)) {
                                continue;
                            }
                            $lbl = mb_substr(trim((string)$b), 0, 160);
                            if (!isset($seenBatches[$lbl])) {
                                $seenBatches[$lbl] = true;
                                $cleanBatches[] = $lbl;
                            }
                        }
                        $callerState['activePaperBatches'] = $cleanBatches;
                    } else {
                        Http::json(400, ['ok' => false, 'error' => 'batches must be an array of bundle labels or null.']);
                    }
                    $eventType = 'STATE_SYNC';
                    $changed = true;
                    break;
            }

            if ($changed) {
                $stateVersion++;
                $csJson = json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                $sets = ['state_version = :sv', 'caller_state_json = :cs'];
                $params = [':sv' => $stateVersion, ':cs' => $csJson, ':id' => $sessionId];
                if ($newFreeSpace !== null) {
                    $sets[] = 'has_free_space = :hfs';
                    $params[':hfs'] = $newFreeSpace;
                    $row['session_has_free_space'] = $newFreeSpace;
                }
                if ($newShowQr !== null) {
                    $sets[] = 'show_qr_lobby = :qr';
                    $params[':qr'] = $newShowQr;
                    $row['show_qr_lobby'] = $newShowQr;
                }
                if ($updateAutoDrawDb) {
                    $sets[] = 'auto_draw_seconds = :ad';
                    $params[':ad'] = $newAutoDrawDb;
                    $row['auto_draw_seconds'] = $newAutoDrawDb;
                }
                $pdo->prepare('UPDATE game_sessions SET ' . implode(', ', $sets) . ' WHERE id = :id')->execute($params);
                $row['state_version'] = $stateVersion;
                $row['caller_state_json'] = $csJson;
            }
            $finalRow = $row;
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $sessionState = self::formatAuthoritativeState($finalRow, $callerState, $nowMs);
        if ($changed) {
            self::writeLiveHeartbeat(
                $code,
                (int)$sessionState['drawnCount'],
                (int)$sessionState['minDrawsForBingo'],
                (int)$sessionState['roundNumber'],
                (int)$sessionState['cardPriceCents'],
                'active',
                !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
                (int)($callerState['boardResetSeq'] ?? 0),
                is_array($callerState['roundSummary'] ?? null)
            );
            self::writeDisplaySnapshot($pdo, $sessionId, $eventType);
        }

        return [
            'ok' => true,
            'serverNowMs' => $nowMs,
            'sessionState' => $sessionState,
        ];
    }

    /**
     * Syncs live draw/undo/reset state to MySQL so callers can resume on any device or refresh.
     *
     * @param array<int, string> $drawnKeys
     * @return array<string, mixed>
     */
    public static function updateProgress(PDO $pdo, int $hostUserId, string $rawCode, array $drawnKeys): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $cleanKeys = array_values(array_map('strval', $drawnKeys));
        $started = count($cleanKeys) > 0;
        $upd = $pdo->prepare(
            "UPDATE game_sessions
             SET started = :st,
                 started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END,
                 drawn_keys_json = :dk,
                 expires_at = CASE WHEN host_token_id IS NOT NULL THEN expires_at ELSE UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR END
             WHERE code = :c AND host_user_id = :uid AND status = 'active'"
        );
        $upd->execute([
            ':st' => $started ? 1 : 0,
            ':st2' => $started ? 1 : 0,
            ':dk' => json_encode($cleanKeys, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            ':c' => $code,
            ':uid' => $hostUserId,
        ]);
        $selMeta = $pdo->prepare(
            "SELECT gs.round_number, gs.card_price_cents, gs.caller_state_json, gs.auto_draw_seconds, gs.show_qr_lobby, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active'
             LIMIT 1"
        );
        $selMeta->execute([':c' => $code, ':uid' => $hostUserId]);
        $meta = $selMeta->fetch();
        if (!is_array($meta)) {
            Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
        }
        $roundNumber = max(1, (int)($meta['round_number'] ?? 1));
        $minDraws = self::minDrawsForFreeSpace(self::resolveHasFreeSpace($meta));
        $priceCents = max(0, (int)($meta['card_price_cents'] ?? 0));
        $metaCallerState = self::callerStateFromRow($meta);
        self::writeLiveHeartbeat(
            $code,
            count($cleanKeys),
            $minDraws,
            $roundNumber,
            $priceCents,
            'active',
            false,
            (int)($metaCallerState['boardResetSeq'] ?? 0)
        );
        return [
            'code' => $code,
            'started' => $started,
            'drawnCount' => count($cleanKeys),
            'roundNumber' => $roundNumber,
            'minDrawsForBingo' => $minDraws,
        ];
    }

    /**
     * Host-only: returns complete issued seed ledger + live draw count for a session.
     *
     * @return array<string, mixed>
     */
    public static function getLedger(PDO $pdo, int $hostUserId, string $rawCode): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $stmt = $pdo->prepare(
            "SELECT * FROM game_sessions WHERE code = :c AND host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP() LIMIT 1"
        );
        $stmt->execute([':c' => $code, ':uid' => $hostUserId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Game session "' . $code . '" not found.']);
        }

        $roundNumber = max(1, (int)($row['round_number'] ?? 1));
        $seedStmt = $pdo->prepare(
            "SELECT seed, source, issued_at FROM session_issued_seeds WHERE session_id = :sid1 AND source = 'paper'
             UNION ALL
             SELECT seed, source, issued_at FROM session_issued_seeds WHERE session_id = :sid2 AND round_number = :rnd AND source <> 'paper'"
        );
        $seedStmt->execute([':sid1' => (int)$row['id'], ':sid2' => (int)$row['id'], ':rnd' => $roundNumber]);
        $issuedMap = [];
        $paper = 0;
        $mobile = 0;
        foreach ($seedStmt->fetchAll() as $s) {
            $src = ((string)$s['source'] === 'paper') ? 'paper' : 'mobile';
            if ($src === 'paper') {
                $paper++;
            } else {
                $mobile++;
            }
            $issuedMap[(string)$s['seed']] = ['source' => $src, 'issuedAt' => $s['issued_at']];
        }

        $drawn = [];
        if (!empty($row['drawn_keys_json']) && is_string($row['drawn_keys_json'])) {
            $d = json_decode($row['drawn_keys_json'], true);
            if (is_array($d)) {
                $drawn = array_values(array_map('strval', $d));
            }
        }

        return [
            'code' => $code,
            'started' => !empty($row['started']) || count($drawn) > 0,
            'drawnKeys' => $drawn,
            'drawnCount' => count($drawn),
            'issuedSeeds' => $issuedMap,
            'seedCounts' => ['paper' => $paper, 'mobile' => $mobile, 'total' => $paper + $mobile],
        ];
    }

    public static function endForHost(PDO $pdo, int $hostUserId, string $rawCode): void
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $del = $pdo->prepare('DELETE FROM game_sessions WHERE code = :c AND host_user_id = :uid');
        $del->execute([':c' => $code, ':uid' => $hostUserId]);
        self::deleteLiveHeartbeat($code);
        self::markDisplayEnded($code);
    }

    /**
     * Propagates newly registered paper seeds into any active sessions for that library.
     *
     * @param array<int, int> $seeds
     */
    public static function syncPaperSeedsToActiveSessions(PDO $pdo, int $hostUserId, int $libraryId, array $seeds): void
    {
        if (empty($seeds)) {
            return;
        }
        $sel = $pdo->prepare(
            "SELECT id FROM game_sessions WHERE host_user_id = :uid AND library_id = :lid AND status = 'active' AND expires_at > UTC_TIMESTAMP()"
        );
        $sel->execute([':uid' => $hostUserId, ':lid' => $libraryId]);
        $sessions = $sel->fetchAll();
        if (empty($sessions)) {
            return;
        }
        $ins = $pdo->prepare("INSERT IGNORE INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'paper')");
        foreach ($sessions as $s) {
            $sid = (int)$s['id'];
            foreach ($seeds as $seed) {
                if ((int)$seed > 0) {
                    $ins->execute([':sid' => $sid, ':seed' => (int)$seed]);
                }
            }
        }
    }

    /**
     * Public: lightweight session pre-join metadata for play/.
     *
     * @return array<string, mixed>
     */
    public static function publicGameInfo(PDO $pdo, string $rawCode): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid 3-letter game code.']);
        }
        $stmt = $pdo->prepare(
            "SELECT gs.id, gs.host_user_id, gs.code, gs.status, gs.started, gs.drawn_keys_json, gs.round_number, gs.card_price_cents, gs.max_cards_per_player,
                    gs.caller_state_json, gs.auto_draw_seconds, gs.show_qr_lobby,
                    (gs.expires_at <= UTC_TIMESTAMP()) AS is_expired,
                    gs.has_free_space AS session_has_free_space, l.name AS library_name, l.has_free_space AS library_has_free_space
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE gs.code = :c
             LIMIT 1"
        );
        $stmt->execute([':c' => $code]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            self::deleteLiveHeartbeat($code);
            self::markDisplayEnded($code);
            Http::json(404, [
                'ok' => false,
                'ended' => true,
                'status' => 'ended',
                'error' => 'Game code "' . $code . '" was not found or has ended.',
            ]);
        }
        if ((string)($row['status'] ?? '') !== 'active' || !empty($row['is_expired'])) {
            self::deleteLiveHeartbeat($code);
            self::markDisplayEnded($code);
            Http::json(410, [
                'ok' => false,
                'ended' => true,
                'status' => 'ended',
                'error' => 'This game session has ended.',
            ]);
        }
        $supChk = $pdo->prepare(
            "SELECT 1 FROM game_sessions WHERE host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP() AND id > :id LIMIT 1"
        );
        $supChk->execute([':uid' => (int)$row['host_user_id'], ':id' => (int)$row['id']]);
        if ($supChk->fetch() !== false) {
            $pdo->prepare("UPDATE game_sessions SET status = 'ended' WHERE id = :id")->execute([':id' => (int)$row['id']]);
            self::deleteLiveHeartbeat($code);
            self::markDisplayEnded($code);
            Http::json(410, [
                'ok' => false,
                'ended' => true,
                'status' => 'ended',
                'error' => 'This game session has ended.',
            ]);
        }
        if (array_key_exists('show_qr_lobby', $row) && empty($row['show_qr_lobby'])) {
            Http::json(403, [
                'ok' => false,
                'electronicDisabled' => true,
                'error' => 'Electronic participation is disabled for this game. Paper cards only.',
            ]);
        }
        $drawnCount = self::countDrawnKeys(is_string($row['drawn_keys_json'] ?? null) ? $row['drawn_keys_json'] : null);
        $effectiveFreeSpace = self::resolveHasFreeSpace($row);
        $minDraws = self::minDrawsForFreeSpace($effectiveFreeSpace);
        $callerState = self::callerStateFromRow($row);
        return [
            'code' => (string)$row['code'],
            'libraryName' => (string)$row['library_name'],
            'gameTitle' => (string)$row['library_name'],
            'hasFreeSpace' => $effectiveFreeSpace,
            'started' => !empty($row['started']) || $drawnCount > 0,
            'roundNumber' => max(1, (int)($row['round_number'] ?? 1)),
            'boardResetSeq' => (int)($callerState['boardResetSeq'] ?? 0),
            'drawnCount' => $drawnCount,
            'minDrawsForBingo' => $minDraws,
            'cardPriceCents' => (int)$row['card_price_cents'],
            'maxCardsPerPlayer' => (int)$row['max_cards_per_player'],
        ];
    }

    /**
     * Public: transactional mobile player card issuance (SELECT ... FOR UPDATE).
     * Registers/updates the player in session_players and scopes seeds to round_number.
     * Never returns drawnKeys or other players' issuedSeeds!
     *
     * @param array<int, mixed> $rawExistingSeeds
     * @return array<string, mixed>
     */
    public static function publicIssueCard(
        PDO $pdo,
        string $rawCode,
        array $rawExistingSeeds = [],
        ?string $rawDisplayName = null,
        ?string $rawPlayerToken = null
    ): array {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid 3-letter game code.']);
        }
        $cleanName = self::sanitizeDisplayName($rawDisplayName);
        $playerToken = self::normalizePlayerToken($rawPlayerToken);

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                "SELECT gs.*, (gs.expires_at <= UTC_TIMESTAMP()) AS is_expired,
                        l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space, l.columns_json, l.template_json
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c
                 LIMIT 1
                 FOR UPDATE"
            );
            $stmt->execute([':c' => $code]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                self::deleteLiveHeartbeat($code);
                self::markDisplayEnded($code);
                Http::json(404, [
                    'ok' => false,
                    'ended' => true,
                    'status' => 'ended',
                    'error' => 'Game code "' . $code . '" was not found or has ended.',
                ]);
            }
            if ((string)($row['status'] ?? '') !== 'active' || !empty($row['is_expired'])) {
                $pdo->rollBack();
                self::deleteLiveHeartbeat($code);
                self::markDisplayEnded($code);
                Http::json(410, [
                    'ok' => false,
                    'ended' => true,
                    'status' => 'ended',
                    'error' => 'This game session has ended.',
                ]);
            }

            $supChk = $pdo->prepare(
                "SELECT 1 FROM game_sessions WHERE host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP() AND id > :id LIMIT 1"
            );
            $supChk->execute([':uid' => (int)$row['host_user_id'], ':id' => (int)$row['id']]);
            if ($supChk->fetch() !== false) {
                $pdo->prepare("UPDATE game_sessions SET status = 'ended' WHERE id = :id")->execute([':id' => (int)$row['id']]);
                $pdo->commit();
                self::deleteLiveHeartbeat($code);
                self::markDisplayEnded($code);
                Http::json(410, [
                    'ok' => false,
                    'ended' => true,
                    'status' => 'ended',
                    'error' => 'This game session has ended.',
                ]);
            }

            if (array_key_exists('show_qr_lobby', $row) && empty($row['show_qr_lobby'])) {
                $pdo->rollBack();
                Http::json(403, [
                    'ok' => false,
                    'electronicDisabled' => true,
                    'error' => 'Electronic participation is disabled for this game. Paper cards only.',
                ]);
            }

            $sessionId = (int)$row['id'];
            $priceCents = max(0, (int)$row['card_price_cents']);
            $maxCards = max(1, min(20, (int)$row['max_cards_per_player']));
            $roundNumber = max(1, (int)($row['round_number'] ?? 1));
            $drawnCount = self::countDrawnKeys(is_string($row['drawn_keys_json'] ?? null) ? $row['drawn_keys_json'] : null);
            $effectiveFreeSpace = self::resolveHasFreeSpace($row);
            $minDraws = self::minDrawsForFreeSpace($effectiveFreeSpace);
            $started = !empty($row['started']) || $drawnCount > 0;

            // Look up existing player row (if token matches)
            $pSel = $pdo->prepare(
                'SELECT id, display_name, left_at FROM session_players WHERE session_id = :sid AND player_token = :tok LIMIT 1 FOR UPDATE'
            );
            $pSel->execute([':sid' => $sessionId, ':tok' => $playerToken]);
            $existingPlayer = $pSel->fetch();

            $playerId = null;
            $effectiveName = $cleanName;
            $isNewJoin = !is_array($existingPlayer) || !empty($existingPlayer['left_at']);
            if ($isNewJoin) {
                $maxPlayers = self::resolveMaxPlayers($pdo, $row);
                if ($maxPlayers !== null) {
                    $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM session_players WHERE session_id = :sid AND left_at IS NULL');
                    $cntStmt->execute([':sid' => $sessionId]);
                    $activePlayers = (int)$cntStmt->fetchColumn();
                    if ($activePlayers >= $maxPlayers) {
                        $pdo->rollBack();
                        $isGuestRoom = ($row['host_token_id'] ?? null) !== null;
                        $hasProPlugin = class_exists('\\BingoStudioPro\\ProStoreRepo');
                        $isProHost = false;
                        if (!$isGuestRoom && class_exists('\\BingoStudio\\Auth')) {
                            $hostId = (int)($row['host_user_id'] ?? 0);
                            if ($hostId > 0) {
                                $uStmt = $pdo->prepare('SELECT id, role, plan FROM users WHERE id = :uid LIMIT 1');
                                $uStmt->execute([':uid' => $hostId]);
                                $hostRow = $uStmt->fetch();
                                $isProHost = is_array($hostRow) && \BingoStudio\Auth::isProUser($hostRow, $pdo);
                            }
                        }
                        if ($isGuestRoom) {
                            $limitError = 'This guest game is full (max ' . $maxPlayers . ' players).';
                        } elseif (!$hasProPlugin || $isProHost) {
                            $limitError = 'This game is full (max ' . $maxPlayers . ' players).';
                        } else {
                            $limitError = 'This game has reached the free account limit of ' . $maxPlayers . ' players. The host can upgrade to Pro for higher player limits.';
                        }
                        Http::json(403, [
                            'ok' => false,
                            'playerLimitReached' => true,
                            'maxPlayers' => $maxPlayers,
                            'error' => $limitError,
                        ]);
                    }
                }
            }
            if (is_array($existingPlayer)) {
                if ($started && !empty($existingPlayer['left_at'])) {
                    $pdo->rollBack();
                    Http::json(409, [
                        'ok' => false,
                        'started' => true,
                        'error' => 'Game has already started.',
                    ]);
                }
                $playerId = (int)$existingPlayer['id'];
                if ($effectiveName === '') {
                    $effectiveName = (string)$existingPlayer['display_name'];
                }
            }

            // Validate seeds already saved on the player's phone against THIS round
            $validSeeds = [];
            if (!empty($rawExistingSeeds)) {
                $chkSeed = $pdo->prepare(
                    'SELECT seed, player_id FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND seed = :seed LIMIT 1'
                );
                foreach ($rawExistingSeeds as $rs) {
                    $n = (int)$rs;
                    if ($n > 0 && !in_array($n, $validSeeds, true)) {
                        $chkSeed->execute([':sid' => $sessionId, ':rnd' => $roundNumber, ':seed' => $n]);
                        $sRow = $chkSeed->fetch();
                        if (is_array($sRow)) {
                            $validSeeds[] = $n;
                            if (count($validSeeds) >= $maxCards) {
                                break;
                            }
                        }
                    }
                }
            }

            // Also recover any seeds already linked to this playerId in the current round
            if ($playerId !== null && count($validSeeds) < $maxCards) {
                $ownSel = $pdo->prepare(
                    'SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid ORDER BY id ASC'
                );
                $ownSel->execute([':sid' => $sessionId, ':rnd' => $roundNumber, ':pid' => $playerId]);
                foreach ($ownSel->fetchAll() as $os) {
                    $n = (int)$os['seed'];
                    if ($n > 0 && !in_array($n, $validSeeds, true)) {
                        $validSeeds[] = $n;
                        if (count($validSeeds) >= $maxCards) {
                            break;
                        }
                    }
                }
            }

            $restored = false;
            $needNewSeeds = false;
            if ($priceCents > 0) {
                if (count($validSeeds) > 0) {
                    $restored = true;
                } elseif ($started) {
                    $pdo->rollBack();
                    Http::json(409, [
                        'ok' => false,
                        'started' => true,
                        'error' => 'This game has started, please be patient until the next round is ready to begin.',
                    ]);
                } else {
                    $pdo->rollBack();
                    Http::json(402, [
                        'ok' => false,
                        'paymentRequired' => true,
                        'cardPriceCents' => $priceCents,
                        'maxCardsPerPlayer' => $maxCards,
                        'roundNumber' => $roundNumber,
                        'error' => 'Payment is required for this game, and Stripe Connect checkout is not enabled yet.',
                    ]);
                }
            } else {
                // Free game
                if (count($validSeeds) >= $maxCards) {
                    $restored = true;
                } elseif ($started) {
                    if (count($validSeeds) > 0) {
                        $restored = true;
                    } else {
                        $pdo->rollBack();
                        Http::json(409, [
                            'ok' => false,
                            'started' => true,
                            'error' => 'This game has started, please be patient until the next round is ready to begin.',
                        ]);
                    }
                } else {
                    $needNewSeeds = true;
                }
            }

            // Upsert session_players now that join is allowed
            if ($effectiveName === '') {
                $cntStmt = $pdo->prepare('SELECT COUNT(*) FROM session_players WHERE session_id = :sid');
                $cntStmt->execute([':sid' => $sessionId]);
                $effectiveName = 'Player #' . ((int)$cntStmt->fetchColumn() + 1);
            }

            if ($playerId !== null) {
                $pUpd = $pdo->prepare(
                    'UPDATE session_players
                     SET display_name = :name, round_number = :rnd, left_at = NULL, away_since = NULL
                     WHERE id = :id'
                );
                $pUpd->execute([':name' => $effectiveName, ':rnd' => $roundNumber, ':id' => $playerId]);
            } else {
                $pIns = $pdo->prepare(
                    'INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number, away_since)
                     VALUES (:sid, :tok, :name, 0, :rnd, NULL)'
                );
                $pIns->execute([
                    ':sid' => $sessionId,
                    ':tok' => $playerToken,
                    ':name' => $effectiveName,
                    ':rnd' => $roundNumber,
                ]);
                $playerId = (int)$pdo->lastInsertId();
            }

            // Backfill player_id onto any restored seeds that belonged to a legacy/unlinked client
            if (!empty($validSeeds)) {
                $linkStmt = $pdo->prepare(
                    'UPDATE session_issued_seeds SET player_id = :pid
                     WHERE session_id = :sid AND round_number = :rnd AND seed = :seed AND player_id IS NULL'
                );
                foreach ($validSeeds as $vs) {
                    $linkStmt->execute([':pid' => $playerId, ':sid' => $sessionId, ':rnd' => $roundNumber, ':seed' => $vs]);
                }
            }

            if ($needNewSeeds) {
                $chkSeed = $pdo->prepare('SELECT id FROM session_issued_seeds WHERE session_id = :sid AND seed = :seed LIMIT 1');
                $insSeed = $pdo->prepare(
                    "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number)
                     VALUES (:sid, :seed, 'mobile', :pid, :rnd)"
                );
                while (count($validSeeds) < $maxCards) {
                    $seed = null;
                    for ($attempt = 0; $attempt < 200; $attempt++) {
                        $cand = random_int(100000, 999999);
                        $chkSeed->execute([':sid' => $sessionId, ':seed' => $cand]);
                        if ($chkSeed->fetch() === false) {
                            $seed = $cand;
                            break;
                        }
                    }
                    if ($seed === null) {
                        $seed = random_int(1000000, 9999999);
                    }
                    $insSeed->execute([
                        ':sid' => $sessionId,
                        ':seed' => $seed,
                        ':pid' => $playerId,
                        ':rnd' => $roundNumber,
                    ]);
                    $validSeeds[] = $seed;
                }
            }

            // Load public library items & design metadata (NO drawnKeys, NO other seeds)
            $itStmt = $pdo->prepare(
                'SELECT item_number, label, pinned_column, image_ref FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC'
            );
            $itStmt->execute([':lid' => (int)$row['library_id']]);
            $items = [];
            foreach ($itStmt->fetchAll() as $it) {
                $entry = [
                    'number' => (int)$it['item_number'],
                    'label' => (string)$it['label'],
                ];
                if ($it['pinned_column'] !== null) {
                    $entry['column'] = (int)$it['pinned_column'];
                }
                if (!empty($it['image_ref'])) {
                    $entry['imageDataUrl'] = (string)$it['image_ref'];
                }
                $items[] = $entry;
            }

            $colsRaw = !empty($row['columns_json']) && is_string($row['columns_json']) ? json_decode($row['columns_json'], true) : null;
            $cols = LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null);
            $tplRaw = !empty($row['template_json']) && is_string($row['template_json']) ? json_decode($row['template_json'], true) : [];
            $tpl = is_array($tplRaw) ? $tplRaw : [];
            $tpl['freeSpace'] = $effectiveFreeSpace;
            $tpl['columnLabels'] = array_map(
                static fn (string $v, int $i): string => $v !== '' ? $v : LibraryValidation::DEFAULT_COL_CODES[$i],
                $cols['labels'],
                array_keys($cols['labels'])
            );
            $tpl['columnColors'] = $cols['colors'];

            $wonStmt = $pdo->prepare(
                'SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid AND won_at IS NOT NULL ORDER BY id ASC'
            );
            $wonStmt->execute([':sid' => $sessionId, ':rnd' => $roundNumber, ':pid' => $playerId]);
            $wonSeeds = array_map(static fn (array $wr): int => (int)$wr['seed'], $wonStmt->fetchAll());

            $callerState = self::callerStateFromRow($row);
            $boardResetSeq = (int)($callerState['boardResetSeq'] ?? 0);

            $pdo->commit();

            self::writeDisplaySnapshot($pdo, $sessionId, 'STATE_SYNC');

            return [
                'ok' => true,
                'seeds' => $validSeeds,
                'seed' => $validSeeds[0],
                'wonSeeds' => $wonSeeds,
                'restored' => $restored,
                'playerToken' => $playerToken,
                'playerId' => $playerId,
                'displayName' => $effectiveName,
                'roundNumber' => $roundNumber,
                'boardResetSeq' => $boardResetSeq,
                'drawnCount' => $drawnCount,
                'minDrawsForBingo' => $minDraws,
                'game' => [
                    'code' => (string)$row['code'],
                    'libraryName' => (string)$row['library_name'],
                    'gameTitle' => (string)$row['library_name'],
                    'hasFreeSpace' => $effectiveFreeSpace,
                    'started' => $started,
                    'roundNumber' => $roundNumber,
                    'boardResetSeq' => $boardResetSeq,
                    'drawnCount' => $drawnCount,
                    'minDrawsForBingo' => $minDraws,
                    'cardPriceCents' => $priceCents,
                    'maxCardsPerPlayer' => $maxCards,
                    'columns' => $cols,
                    'template' => $tpl,
                    'items' => $items,
                ],
            ];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Public: creates a pending stripe_card_orders row and a Stripe Checkout Session
     * for a paid digital bingo game.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function publicCreateCheckout(PDO $pdo, array $body): array
    {
        $code = self::sanitizeCode((string)($body['code'] ?? ''));
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid 3-letter game code.']);
        }
        $playerToken = self::normalizePlayerToken(isset($body['playerToken']) ? (string)$body['playerToken'] : null);
        $displayName = self::sanitizeDisplayName(isset($body['displayName']) ? (string)$body['displayName'] : null);
        if ($displayName === '') {
            $displayName = 'Player';
        }
        $quantity = max(1, (int)($body['quantity'] ?? 1));

        $sel = $pdo->prepare(
            "SELECT gs.id, gs.code, gs.round_number, gs.started, gs.drawn_keys_json,
                    gs.card_price_cents, gs.max_cards_per_player, gs.show_qr_lobby, l.name AS library_name
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE gs.code = :c AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
             LIMIT 1"
        );
        $sel->execute([':c' => $code]);
        $sess = $sel->fetch();
        if (!is_array($sess)) {
            Http::json(404, ['ok' => false, 'error' => 'Game code "' . $code . '" was not found or has ended.']);
        }
        if (array_key_exists('show_qr_lobby', $sess) && empty($sess['show_qr_lobby'])) {
            Http::json(403, [
                'ok' => false,
                'electronicDisabled' => true,
                'error' => 'Electronic participation is disabled for this game. Paper cards only.',
            ]);
        }

        $sid = (int)$sess['id'];
        $roundNumber = max(1, (int)($sess['round_number'] ?? 1));
        $unitPrice = (int)$sess['card_price_cents'];
        $maxCards = max(1, min(20, (int)$sess['max_cards_per_player']));
        $drawnCount = self::countDrawnKeys(is_string($sess['drawn_keys_json'] ?? null) ? $sess['drawn_keys_json'] : null);
        $started = !empty($sess['started']) || $drawnCount > 0;

        if ($unitPrice <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'This is a free game — no payment is required.']);
        }
        if ($started) {
            Http::json(409, ['ok' => false, 'started' => true, 'error' => 'This game has already started. Please wait for the next round.']);
        }

        // Check existing cards for this player in the current round
        $existingCount = 0;
        $pSel = $pdo->prepare('SELECT id FROM session_players WHERE session_id = :sid AND player_token = :tok LIMIT 1');
        $pSel->execute([':sid' => $sid, ':tok' => $playerToken]);
        $pRow = $pSel->fetch();
        if (is_array($pRow)) {
            $cSel = $pdo->prepare(
                'SELECT COUNT(*) FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid'
            );
            $cSel->execute([':sid' => $sid, ':rnd' => $roundNumber, ':pid' => (int)$pRow['id']]);
            $existingCount = (int)$cSel->fetchColumn();
        }
        if ($existingCount + $quantity > $maxCards) {
            $remaining = max(0, $maxCards - $existingCount);
            Http::json(400, [
                'ok' => false,
                'error' => "You can purchase up to {$remaining} more card(s) for this round (limit: {$maxCards}).",
            ]);
        }

        if (!StripeClient::isConfigured($pdo)) {
            Http::json(503, [
                'ok' => false,
                'stripeNotConfigured' => true,
                'error' => 'Payment processing is not configured on this server yet.',
            ]);
        }

        $totalCents = $unitPrice * $quantity;
        $ins = $pdo->prepare(
            "INSERT INTO stripe_card_orders
                (game_session_id, round_number, player_token, display_name, card_count, unit_price_cents, total_cents, status)
             VALUES (:sid, :rnd, :tok, :name, :cnt, :unit, :total, 'pending')"
        );
        $ins->execute([
            ':sid' => $sid,
            ':rnd' => $roundNumber,
            ':tok' => $playerToken,
            ':name' => $displayName,
            ':cnt' => $quantity,
            ':unit' => $unitPrice,
            ':total' => $totalCents,
        ]);
        $orderId = (int)$pdo->lastInsertId();

        $branding = SettingsRepo::getPublicBranding($pdo);
        $domain = trim((string)($branding['primaryDomain'] ?? 'spotlightbingo.com'));
        if ($domain === '') {
            $domain = 'spotlightbingo.com';
        }
        $domain = preg_replace('/^https?:\/\//i', '', rtrim($domain, '/')) ?? $domain;

        $successUrl = 'https://' . $domain . '/play/?code=' . rawurlencode($code) . '&checkoutSuccess=1&orderId=' . $orderId;
        $cancelUrl = 'https://' . $domain . '/play/?code=' . rawurlencode($code) . '&checkoutCanceled=1';

        try {
            $stripeSess = StripeClient::createCheckoutSession($pdo, [
                'productName' => (string)$sess['library_name'] . ' — Bingo Card (' . $code . ')',
                'unitAmountCents' => $unitPrice,
                'quantity' => $quantity,
                'successUrl' => $successUrl,
                'cancelUrl' => $cancelUrl,
                'metadata' => [
                    'order_id' => (string)$orderId,
                    'game_code' => $code,
                    'round_number' => (string)$roundNumber,
                ],
            ]);
        } catch (\Throwable $e) {
            $pdo->prepare("UPDATE stripe_card_orders SET status = 'expired' WHERE id = :id")->execute([':id' => $orderId]);
            throw $e;
        }

        $stripeSessionId = (string)($stripeSess['id'] ?? '');
        $checkoutUrl = (string)($stripeSess['url'] ?? '');
        if ($stripeSessionId === '' || $checkoutUrl === '') {
            Http::json(502, ['ok' => false, 'error' => 'Stripe did not return a valid Checkout URL.']);
        }

        $upd = $pdo->prepare('UPDATE stripe_card_orders SET stripe_session_id = :ssid WHERE id = :id');
        $upd->execute([':ssid' => $stripeSessionId, ':id' => $orderId]);

        return [
            'ok' => true,
            'orderId' => $orderId,
            'checkoutUrl' => $checkoutUrl,
            'playerToken' => $playerToken,
        ];
    }

    /**
     * Webhook handler: idempotently fulfills a paid stripe_card_orders row and issues card seeds.
     *
     * @return array<string, mixed>
     */
    public static function fulfillStripeOrder(PDO $pdo, string $stripeSessionId): array
    {
        $stripeSessionId = trim($stripeSessionId);
        if ($stripeSessionId === '') {
            return ['ok' => false, 'error' => 'Missing Stripe session ID.'];
        }

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare('SELECT * FROM stripe_card_orders WHERE stripe_session_id = :ssid LIMIT 1 FOR UPDATE');
            $sel->execute([':ssid' => $stripeSessionId]);
            $order = $sel->fetch();
            if (!is_array($order)) {
                $pdo->rollBack();
                return ['ok' => true, 'ignored' => true];
            }
            if ((string)$order['status'] === 'paid') {
                $pdo->commit();
                return ['ok' => true, 'duplicate' => true];
            }

            $sid = (int)$order['game_session_id'];
            $roundNumber = max(1, (int)$order['round_number']);
            $playerToken = (string)$order['player_token'];
            $displayName = (string)$order['display_name'];
            $cardCount = max(1, (int)$order['card_count']);

            // Upsert session_players
            $pSel = $pdo->prepare(
                'SELECT id FROM session_players WHERE session_id = :sid AND player_token = :tok LIMIT 1 FOR UPDATE'
            );
            $pSel->execute([':sid' => $sid, ':tok' => $playerToken]);
            $pRow = $pSel->fetch();
            if (is_array($pRow)) {
                $playerId = (int)$pRow['id'];
                $pUpd = $pdo->prepare(
                    'UPDATE session_players SET display_name = :name, round_number = :rnd, left_at = NULL, away_since = NULL WHERE id = :id'
                );
                $pUpd->execute([':name' => $displayName, ':rnd' => $roundNumber, ':id' => $playerId]);
            } else {
                $pIns = $pdo->prepare(
                    'INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number, away_since)
                     VALUES (:sid, :tok, :name, 0, :rnd, NULL)'
                );
                $pIns->execute([':sid' => $sid, ':tok' => $playerToken, ':name' => $displayName, ':rnd' => $roundNumber]);
                $playerId = (int)$pdo->lastInsertId();
            }

            // Issue card_count unique seeds
            $chkSeed = $pdo->prepare('SELECT id FROM session_issued_seeds WHERE session_id = :sid AND seed = :seed LIMIT 1');
            $insSeed = $pdo->prepare(
                "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number)
                 VALUES (:sid, :seed, 'mobile', :pid, :rnd)"
            );
            $issuedSeeds = [];
            while (count($issuedSeeds) < $cardCount) {
                $seed = null;
                for ($attempt = 0; $attempt < 200; $attempt++) {
                    $cand = random_int(100000, 999999);
                    $chkSeed->execute([':sid' => $sid, ':seed' => $cand]);
                    if ($chkSeed->fetch() === false) {
                        $seed = $cand;
                        break;
                    }
                }
                if ($seed === null) {
                    $seed = random_int(1000000, 9999999);
                }
                $insSeed->execute([':sid' => $sid, ':seed' => $seed, ':pid' => $playerId, ':rnd' => $roundNumber]);
                $issuedSeeds[] = $seed;
            }

            $upd = $pdo->prepare(
                "UPDATE stripe_card_orders
                 SET status = 'paid', issued_seeds_json = :seeds, paid_at = UTC_TIMESTAMP()
                 WHERE id = :id"
            );
            $upd->execute([
                ':seeds' => json_encode($issuedSeeds),
                ':id' => (int)$order['id'],
            ]);

            $pdo->commit();
            self::writeDisplaySnapshot($pdo, $sid, 'STATE_SYNC');
            return ['ok' => true, 'orderId' => (int)$order['id'], 'seeds' => $issuedSeeds];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Public: returns order fulfillment status & issued seeds for the owning playerToken.
     *
     * @return array<string, mixed>
     */
    public static function publicOrderStatus(PDO $pdo, string $rawCode, int $orderId, string $rawPlayerToken): array
    {
        $code = self::sanitizeCode($rawCode);
        $tok = trim($rawPlayerToken);
        if ($code === null || $orderId <= 0 || $tok === '') {
            Http::json(400, ['ok' => false, 'error' => 'Valid code, orderId, and playerToken are required.']);
        }
        $stmt = $pdo->prepare(
            'SELECT o.id, o.status, o.issued_seeds_json, o.player_token
             FROM stripe_card_orders o
             INNER JOIN game_sessions gs ON gs.id = o.game_session_id
             WHERE o.id = :oid AND gs.code = :c
             LIMIT 1'
        );
        $stmt->execute([':oid' => $orderId, ':c' => $code]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Order not found.']);
        }
        if (!hash_equals((string)$row['player_token'], $tok)) {
            Http::json(403, ['ok' => false, 'error' => 'Order does not belong to this player.']);
        }
        $seeds = [];
        if (!empty($row['issued_seeds_json']) && is_string($row['issued_seeds_json'])) {
            $parsed = json_decode($row['issued_seeds_json'], true);
            if (is_array($parsed)) {
                $seeds = array_values(array_map('intval', $parsed));
            }
        }
        return [
            'ok' => true,
            'orderId' => (int)$row['id'],
            'status' => (string)$row['status'],
            'seeds' => $seeds,
        ];
    }

    /**
     * Public: player exit or tab visibility away/back beacon.
     *
     * @return array<string, mixed>
     */
    public static function publicLeave(PDO $pdo, string $rawCode, string $rawPlayerToken, string $mode = 'leave'): array
    {
        $code = self::sanitizeCode($rawCode);
        $tok = trim($rawPlayerToken);
        if ($code === null || $tok === '') {
            return ['ok' => true];
        }
        $sel = $pdo->prepare("SELECT id, card_price_cents, round_number, started, drawn_keys_json FROM game_sessions WHERE code = :c AND status = 'active' LIMIT 1");
        $sel->execute([':c' => $code]);
        $row = $sel->fetch();
        if (!is_array($row)) {
            return ['ok' => true];
        }
        $sid = (int)$row['id'];
        $priceCents = max(0, (int)($row['card_price_cents'] ?? 0));
        $cleanMode = strtolower(trim($mode));
        if ($cleanMode === 'away') {
            if ($priceCents > 0) {
                return ['ok' => true];
            }
            $upd = $pdo->prepare(
                'UPDATE session_players SET away_since = COALESCE(away_since, UTC_TIMESTAMP())
                 WHERE session_id = :sid AND player_token = :tok AND left_at IS NULL'
            );
            $upd->execute([':sid' => $sid, ':tok' => $tok]);
        } elseif ($cleanMode === 'back') {
            $upd = $pdo->prepare(
                'UPDATE session_players SET away_since = NULL
                 WHERE session_id = :sid AND player_token = :tok AND left_at IS NULL'
            );
            $upd->execute([':sid' => $sid, ':tok' => $tok]);
        } else {
            // Soft-leave: preserve player row so all winning claims (status = 'bingo') remain intact
            $pSel = $pdo->prepare('SELECT id FROM session_players WHERE session_id = :sid AND player_token = :tok LIMIT 1');
            $pSel->execute([':sid' => $sid, ':tok' => $tok]);
            $playerRow = $pSel->fetch();
            if (is_array($playerRow)) {
                $pid = (int)$playerRow['id'];
                $upd = $pdo->prepare(
                    'UPDATE session_players SET left_at = COALESCE(left_at, UTC_TIMESTAMP()) WHERE id = :pid'
                );
                $upd->execute([':pid' => $pid]);
                $sup = $pdo->prepare(
                    "UPDATE session_bingo_claims
                     SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                     WHERE session_id = :sid AND player_id = :pid AND status IN ('pending', 'verifying')"
                );
                $sup->execute([':sid' => $sid, ':pid' => $pid]);
                $roundNumber = max(1, (int)($row['round_number'] ?? 1));
                $drawnCount = self::countDrawnKeys(is_string($row['drawn_keys_json'] ?? null) ? $row['drawn_keys_json'] : null);
                if ($priceCents === 0 && $drawnCount === 0 && empty($row['started'])) {
                    $delSeeds = $pdo->prepare(
                        "DELETE FROM session_issued_seeds
                         WHERE session_id = :sid AND player_id = :pid AND round_number = :rnd AND source = 'mobile'"
                    );
                    $delSeeds->execute([':sid' => $sid, ':pid' => $pid, ':rnd' => $roundNumber]);
                }
            }
        }
        self::writeDisplaySnapshot($pdo, $sid, 'STATE_SYNC');
        return ['ok' => true];
    }

    /**
     * Public: submits a FIFO BINGO! claim for the current draw.
     * Enforces draw >= minDrawsForBingo and max 1 press per player per draw.
     *
     * @return array<string, mixed>
     */
    public static function publicClaimBingo(PDO $pdo, string $rawCode, string $rawPlayerToken, int $claimedSeed = 0): array
    {
        $code = self::sanitizeCode($rawCode);
        $tok = trim($rawPlayerToken);
        if ($code === null || $tok === '') {
            Http::json(400, ['ok' => false, 'error' => 'Valid game code and player token are required.']);
        }

        $sel = $pdo->prepare(
            "SELECT gs.id, gs.round_number, gs.drawn_keys_json, gs.caller_state_json, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE gs.code = :c AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
             LIMIT 1"
        );
        $sel->execute([':c' => $code]);
        $sess = $sel->fetch();
        if (!is_array($sess)) {
            Http::json(404, ['ok' => false, 'error' => 'Game session not found or has ended.']);
        }

        $claimCallerState = self::callerStateFromRow($sess);
        if (is_array($claimCallerState['roundSummary'] ?? null)) {
            Http::json(409, [
                'ok' => false,
                'roundEnded' => true,
                'error' => 'This round has ended. Please wait for the next round to begin.',
            ]);
        }

        $sid = (int)$sess['id'];
        $roundNumber = max(1, (int)($sess['round_number'] ?? 1));
        $drawnCount = self::countDrawnKeys(is_string($sess['drawn_keys_json'] ?? null) ? $sess['drawn_keys_json'] : null);
        $minDraws = self::minDrawsForFreeSpace(self::resolveHasFreeSpace($sess));

        if ($drawnCount < $minDraws) {
            Http::json(400, [
                'ok' => false,
                'error' => 'BINGO! unlocks after draw #' . $minDraws . '.',
            ]);
        }

        $pSel = $pdo->prepare('SELECT id, display_name FROM session_players WHERE session_id = :sid AND player_token = :tok AND left_at IS NULL LIMIT 1');
        $pSel->execute([':sid' => $sid, ':tok' => $tok]);
        $player = $pSel->fetch();
        if (!is_array($player)) {
            Http::json(404, ['ok' => false, 'error' => 'Player not registered in this game. Please rejoin.']);
        }

        $playerId = (int)$player['id'];
        $displayName = (string)$player['display_name'];

        $dqSeeds = is_array($claimCallerState['disqualifiedSeeds'] ?? null) ? $claimCallerState['disqualifiedSeeds'] : [];
        if ($claimedSeed > 0 && in_array($claimedSeed, $dqSeeds, true)) {
            Http::json(403, [
                'ok' => false,
                'disqualified' => true,
                'disqualifiedSeed' => $claimedSeed,
                'error' => 'Card #' . $claimedSeed . ' is disqualified for this round due to a false Bingo call.',
            ]);
        }

        // Block claim if all of this player's cards have already won this round
        $seedCntStmt = $pdo->prepare(
            'SELECT COUNT(*) AS total_cnt, SUM(CASE WHEN won_at IS NULL THEN 1 ELSE 0 END) AS unwon_cnt
             FROM session_issued_seeds
             WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid'
        );
        $seedCntStmt->execute([':sid' => $sid, ':rnd' => $roundNumber, ':pid' => $playerId]);
        $seedCntRow = $seedCntStmt->fetch();
        $totalPlayerSeeds = (int)($seedCntRow['total_cnt'] ?? 0);
        $unwonPlayerSeeds = (int)($seedCntRow['unwon_cnt'] ?? 0);
        if ($totalPlayerSeeds > 0 && $unwonPlayerSeeds === 0) {
            Http::json(409, [
                'ok' => false,
                'allCardsWon' => true,
                'error' => 'All of your cards have already won this round!',
            ]);
        }

        // Touch away_since = NULL on active claim
        $touch = $pdo->prepare('UPDATE session_players SET away_since = NULL WHERE id = :id');
        $touch->execute([':id' => $playerId]);

        try {
            $ins = $pdo->prepare(
                "INSERT INTO session_bingo_claims
                    (session_id, round_number, player_id, display_name, status, drawn_count_at_claim, winning_seed)
                 VALUES (:sid, :rnd, :pid, :name, 'pending', :dc, :ws)"
            );
            $ins->execute([
                ':sid' => $sid,
                ':rnd' => $roundNumber,
                ':pid' => $playerId,
                ':name' => $displayName,
                ':dc' => $drawnCount,
                ':ws' => $claimedSeed > 0 ? $claimedSeed : null,
            ]);
            $claimId = (int)$pdo->lastInsertId();
        } catch (\PDOException $e) {
            if ($e->getCode() === '23000' || (isset($e->errorInfo[1]) && (int)$e->errorInfo[1] === 1062)) {
                Http::json(409, [
                    'ok' => false,
                    'error' => 'You already pressed BINGO! on draw #' . $drawnCount . ' — wait for the next draw.',
                ]);
            }
            throw $e;
        }

        $posStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM session_bingo_claims
             WHERE session_id = :sid AND round_number = :rnd AND status IN ('pending', 'verifying') AND id <= :cid"
        );
        $posStmt->execute([':sid' => $sid, ':rnd' => $roundNumber, ':cid' => $claimId]);
        $queuePos = max(1, (int)$posStmt->fetchColumn());

        return [
            'ok' => true,
            'claim' => [
                'id' => $claimId,
                'status' => 'pending',
                'drawnCountAtClaim' => $drawnCount,
                'queuePosition' => $queuePos,
            ],
        ];
    }

    /**
     * Public: claimant polls resolution status of their own claim.
     *
     * @return array<string, mixed>
     */
    public static function publicClaimStatus(PDO $pdo, string $rawCode, int $claimId, string $rawPlayerToken = ''): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null || $claimId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid code and claimId are required.']);
        }
        $sql = "
            SELECT c.id, c.session_id, c.round_number, c.player_id, c.status, c.winning_seed,
                   c.winning_detail_json, c.winning_seeds_json, c.drawn_count_at_claim, p.player_token
            FROM session_bingo_claims c
            INNER JOIN game_sessions gs ON gs.id = c.session_id
            INNER JOIN session_players p ON p.id = c.player_id
            WHERE gs.code = :c AND c.id = :cid
            LIMIT 1
        ";
        $stmt = $pdo->prepare($sql);
        $stmt->execute([':c' => $code, ':cid' => $claimId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Claim not found.']);
        }
        if ($rawPlayerToken !== '' && !hash_equals((string)$row['player_token'], trim($rawPlayerToken))) {
            Http::json(403, ['ok' => false, 'error' => 'Claim does not belong to this player.']);
        }
        $detail = null;
        if (!empty($row['winning_detail_json']) && is_string($row['winning_detail_json'])) {
            $detail = json_decode($row['winning_detail_json'], true);
        }
        $winningCards = [];
        if (!empty($row['winning_seeds_json']) && is_string($row['winning_seeds_json'])) {
            $parsedCards = json_decode($row['winning_seeds_json'], true);
            if (is_array($parsedCards)) {
                $winningCards = array_values($parsedCards);
            }
        }
        $wonStmt = $pdo->prepare(
            'SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid AND won_at IS NOT NULL ORDER BY id ASC'
        );
        $wonStmt->execute([
            ':sid' => (int)$row['session_id'],
            ':rnd' => (int)$row['round_number'],
            ':pid' => (int)$row['player_id'],
        ]);
        $wonSeeds = array_map(static fn (array $wr): int => (int)$wr['seed'], $wonStmt->fetchAll());
        $csStmt = $pdo->prepare('SELECT caller_state_json FROM game_sessions WHERE id = :sid LIMIT 1');
        $csStmt->execute([':sid' => (int)$row['session_id']]);
        $csRow = $csStmt->fetch() ?: [];
        $statusCallerState = self::callerStateFromRow(is_array($csRow) ? $csRow : []);
        $dqSeeds = is_array($statusCallerState['disqualifiedSeeds'] ?? null) ? $statusCallerState['disqualifiedSeeds'] : [];
        $claimSeed = $row['winning_seed'] !== null ? (int)$row['winning_seed'] : 0;
        $isDq = ($claimSeed > 0 && in_array($claimSeed, $dqSeeds, true));
        return [
            'ok' => true,
            'wonSeeds' => $wonSeeds,
            'disqualified' => $isDq,
            'disqualifiedSeed' => $isDq ? $claimSeed : null,
            'disqualifiedSeeds' => $dqSeeds,
            'claim' => [
                'id' => (int)$row['id'],
                'status' => (string)$row['status'],
                'disqualified' => $isDq,
                'disqualifiedSeed' => $isDq ? $claimSeed : null,
                'winningSeed' => $row['winning_seed'] !== null ? (int)$row['winning_seed'] : null,
                'winningDetail' => $detail,
                'winningCards' => $winningCards,
                'wonSeeds' => $wonSeeds,
                'drawnCountAtClaim' => (int)$row['drawn_count_at_claim'],
            ],
        ];
    }

    /**
     * Host-only: lightweight poll returning roster, FIFO pending claims (with player seeds), and round winners.
     *
     * @return array<string, mixed>
     */
    public static function pollForHost(PDO $pdo, int $hostUserId, string $rawCode): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $stmt = $pdo->prepare(
            "SELECT gs.*, l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space,
                    u.display_settings_json
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             INNER JOIN users u ON u.id = gs.host_user_id
             WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
             LIMIT 1"
        );
        $stmt->execute([':c' => $code, ':uid' => $hostUserId]);
        $sess = $stmt->fetch();
        if (!is_array($sess)) {
            Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
        }

        $sid = (int)$sess['id'];
        $nowMs = self::nowMs();
        $drawnKeys = self::drawnKeysFromRow($sess);
        $callerState = self::callerStateFromRow($sess);
        $stateVersion = max(1, (int)($sess['state_version'] ?? 1));
        $expiredChanged = self::lazyExpireOverlay($callerState, $nowMs);
        if ($expiredChanged) {
            $pdo->beginTransaction();
            try {
                $lk = $pdo->prepare('SELECT state_version, caller_state_json, auto_draw_seconds, show_qr_lobby FROM game_sessions WHERE id = :id FOR UPDATE');
                $lk->execute([':id' => $sid]);
                $lkRow = $lk->fetch();
                if (is_array($lkRow)) {
                    $callerState = self::callerStateFromRow($lkRow);
                    $stateVersion = max(1, (int)($lkRow['state_version'] ?? 1));
                    if (self::lazyExpireOverlay($callerState, $nowMs)) {
                        $stateVersion++;
                        $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                            ->execute([
                                ':sv' => $stateVersion,
                                ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                                ':id' => $sid,
                            ]);
                    } else {
                        $expiredChanged = false;
                    }
                }
                $pdo->commit();
            } catch (\Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }
        }
        $roundNumber = max(1, (int)($sess['round_number'] ?? 1));
        $drawnCount = count($drawnKeys);
        $effectiveFreeSpace = self::resolveHasFreeSpace($sess);
        $minDraws = self::minDrawsForFreeSpace($effectiveFreeSpace);
        if ($expiredChanged) {
            self::writeLiveHeartbeat(
                $code,
                $drawnCount,
                $minDraws,
                $roundNumber,
                (int)($sess['card_price_cents'] ?? 0),
                'active',
                !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
                (int)($callerState['boardResetSeq'] ?? 0)
            );
            self::writeDisplaySnapshot($pdo, $sid, 'CLEAR_OVERLAY');
        }

        // Active players ordered strictly by joined_at ASC.
        // Free games ($0.00) BETWEEN rounds (not started & 0 drawn): exclude players away > 90s.
        // During an active round OR on any paid game (> $0.00): keep ALL non-exited players visible regardless of away_since.
        $isPaidGame = ((int)($sess['card_price_cents'] ?? 0)) > 0;
        $isActiveRound = !empty($sess['started']) || $drawnCount > 0;
        $awayFilter = (!$isPaidGame && !$isActiveRound)
            ? ' AND (p.away_since IS NULL OR p.away_since >= UTC_TIMESTAMP() - INTERVAL 90 SECOND)'
            : '';
        $pStmt = $pdo->prepare(
            "SELECT p.id, p.display_name, p.is_host, p.joined_at,
                    (SELECT COUNT(*) FROM session_issued_seeds s
                     WHERE s.session_id = p.session_id AND s.player_id = p.id AND s.round_number = :rnd) AS card_count
             FROM session_players p
             WHERE p.session_id = :sid AND p.left_at IS NULL{$awayFilter}
             ORDER BY p.joined_at ASC, p.id ASC"
        );
        $pStmt->execute([':sid' => $sid, ':rnd' => $roundNumber]);
        $players = [];
        $hostPlayerId = null;
        foreach ($pStmt->fetchAll() as $p) {
            $isHost = !empty($p['is_host']);
            if ($isHost && $hostPlayerId === null) {
                $hostPlayerId = (int)$p['id'];
            }
            $players[] = [
                'id' => (int)$p['id'],
                'displayName' => (string)$p['display_name'],
                'isHost' => $isHost,
                'cardCount' => (int)$p['card_count'],
                'joinedAt' => $p['joined_at'],
            ];
        }

        // Load all player seeds for this round so we know unwon vs won seeds & card numbering
        $allSeedsByPlayer = [];
        $unwonSeedsByPlayer = [];
        $wonSeedsByPlayer = [];
        $sStmt = $pdo->prepare(
            'SELECT player_id, seed, won_at FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id IS NOT NULL ORDER BY id ASC'
        );
        $sStmt->execute([':sid' => $sid, ':rnd' => $roundNumber]);
        foreach ($sStmt->fetchAll() as $sr) {
            $pid = (int)$sr['player_id'];
            $seedInt = (int)$sr['seed'];
            if (!isset($allSeedsByPlayer[$pid])) {
                $allSeedsByPlayer[$pid] = [];
                $unwonSeedsByPlayer[$pid] = [];
                $wonSeedsByPlayer[$pid] = [];
            }
            $allSeedsByPlayer[$pid][] = $seedInt;
            if (!empty($sr['won_at'])) {
                $wonSeedsByPlayer[$pid][] = $seedInt;
            } else {
                $unwonSeedsByPlayer[$pid][] = $seedInt;
            }
        }
        $hostWonSeeds = ($hostPlayerId !== null) ? ($wonSeedsByPlayer[$hostPlayerId] ?? []) : [];

        // Pending / verifying claims in strict FIFO order (id ASC)
        $cStmt = $pdo->prepare(
            "SELECT id, player_id, display_name, status, drawn_count_at_claim, winning_seed, created_at
             FROM session_bingo_claims
             WHERE session_id = :sid AND round_number = :rnd AND status IN ('pending', 'verifying')
             ORDER BY id ASC"
        );
        $cStmt->execute([':sid' => $sid, ':rnd' => $roundNumber]);
        $claimRows = $cStmt->fetchAll();

        $pendingClaims = [];
        foreach ($claimRows as $cr) {
            $pid = (int)$cr['player_id'];
            $claimedSeed = (int)($cr['winning_seed'] ?? 0);
            $seedsToCheck = $claimedSeed > 0
                ? [$claimedSeed]
                : ($unwonSeedsByPlayer[$pid] ?? []);
            $pendingClaims[] = [
                'id' => (int)$cr['id'],
                'playerId' => $pid,
                'displayName' => (string)$cr['display_name'],
                'status' => (string)$cr['status'],
                'drawnCountAtClaim' => (int)$cr['drawn_count_at_claim'],
                'claimedSeed' => $claimedSeed > 0 ? $claimedSeed : null,
                'seeds' => $seedsToCheck,
                'allSeeds' => $allSeedsByPlayer[$pid] ?? [],
                'wonSeeds' => $wonSeedsByPlayer[$pid] ?? [],
                'createdAt' => $cr['created_at'],
            ];
        }

        // Valid winners for current round ordered by win order (resolved_at ASC, id ASC)
        // Expanded to ONE entry per winning card so multi-card winners appear once per winning card
        $wStmt = $pdo->prepare(
            "SELECT id, player_id, display_name, winning_seed, winning_detail_json, winning_seeds_json, resolved_at
             FROM session_bingo_claims
             WHERE session_id = :sid AND round_number = :rnd AND status = 'bingo'
             ORDER BY resolved_at ASC, id ASC"
        );
        $wStmt->execute([':sid' => $sid, ':rnd' => $roundNumber]);
        $roundWinners = [];
        foreach ($wStmt->fetchAll() as $wr) {
            $expandedCards = [];
            if (!empty($wr['winning_seeds_json']) && is_string($wr['winning_seeds_json'])) {
                $parsed = json_decode($wr['winning_seeds_json'], true);
                if (is_array($parsed) && count($parsed) > 0) {
                    $expandedCards = array_values($parsed);
                }
            }
            if (!empty($expandedCards)) {
                foreach ($expandedCards as $wc) {
                    if (!is_array($wc)) {
                        continue;
                    }
                    $wcSeed = isset($wc['seed']) ? (int)$wc['seed'] : null;
                    $wcLines = isset($wc['linesText']) ? (string)$wc['linesText'] : '';
                    $wcNum = isset($wc['cardNumber']) ? (int)$wc['cardNumber'] : (isset($wc['cardIndex']) ? (int)$wc['cardIndex'] : 1);
                    $roundWinners[] = [
                        'claimId' => (int)$wr['id'],
                        'playerId' => (int)$wr['player_id'],
                        'displayName' => (string)$wr['display_name'],
                        'winningSeed' => $wcSeed,
                        'cardNumber' => $wcNum,
                        'winningDetail' => $wcLines !== '' ? ['text' => $wcLines] : null,
                        'resolvedAt' => $wr['resolved_at'],
                    ];
                }
            } else {
                $detail = null;
                if (!empty($wr['winning_detail_json']) && is_string($wr['winning_detail_json'])) {
                    $detail = json_decode($wr['winning_detail_json'], true);
                }
                $roundWinners[] = [
                    'claimId' => (int)$wr['id'],
                    'playerId' => (int)$wr['player_id'],
                    'displayName' => (string)$wr['display_name'],
                    'winningSeed' => $wr['winning_seed'] !== null ? (int)$wr['winning_seed'] : null,
                    'winningDetail' => $detail,
                    'resolvedAt' => $wr['resolved_at'],
                ];
            }
        }

        $rawDisp = null;
        if (!empty($sess['display_settings_json']) && is_string($sess['display_settings_json'])) {
            $decodedDisp = json_decode($sess['display_settings_json'], true);
            if (is_array($decodedDisp)) {
                $rawDisp = $decodedDisp;
            }
        }
        $displaySettings = Auth::normalizeDisplaySettings($rawDisp);
        $displaySettings['showNumberOnOverlay'] = (bool)$callerState['showNumber'];
        $displaySettings['includeCurrentInHistory'] = (bool)$callerState['includeCurrentInHistory'];

        return [
            'ok' => true,
            'serverNowMs' => $nowMs,
            'expiresAt' => $sess['expires_at'] ?? null,
            'expiresAtMs' => !empty($sess['expires_at']) ? (int)(strtotime((string)$sess['expires_at'] . ' UTC') * 1000) : null,
            'stateVersion' => $stateVersion,
            'libraryId' => (int)($sess['library_id'] ?? 0),
            'libraryName' => (string)($sess['library_name'] ?? 'Custom Bingo'),
            'hasFreeSpace' => $effectiveFreeSpace,
            'roundNumber' => $roundNumber,
            'drawnKeys' => $drawnKeys,
            'drawnCount' => $drawnCount,
            'minDrawsForBingo' => $minDraws,
            'started' => !empty($sess['started']) || $drawnCount > 0,
            'showQrLobby' => !empty($callerState['showQrLobby']),
            'playAlongEnabled' => !empty($sess['play_along_enabled']),
            'autoDrawSeconds' => isset($sess['auto_draw_seconds']) && $sess['auto_draw_seconds'] !== null ? (int)$sess['auto_draw_seconds'] : null,
            'callerState' => $callerState,
            'displaySettings' => $displaySettings,
            'hostWonSeeds' => $hostWonSeeds,
            'players' => $players,
            'pendingClaims' => $pendingClaims,
            'roundWinners' => $roundWinners,
        ];
    }

    /**
     * Host-only: registers the host (is_host = 1) in session_players for free games and issues digital card seeds.
     *
     * @param array<string, mixed> $hostUser
     * @return array<string, mixed>
     */
    public static function hostJoin(PDO $pdo, array $hostUser, string $rawCode, ?string $rawDisplayName = null, ?string $rawPlayerToken = null): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $hostUserId = (int)$hostUser['id'];
        $cleanName = self::sanitizeDisplayName($rawDisplayName);
        if ($cleanName === '') {
            $cleanName = 'Host';
        }
        $playerToken = self::normalizePlayerToken($rawPlayerToken);

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                "SELECT * FROM game_sessions
                 WHERE code = :c AND host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE"
            );
            $stmt->execute([':c' => $code, ':uid' => $hostUserId]);
            $sess = $stmt->fetch();
            if (!is_array($sess)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
            if (array_key_exists('show_qr_lobby', $sess) && empty($sess['show_qr_lobby'])) {
                $pdo->rollBack();
                Http::json(403, [
                    'ok' => false,
                    'electronicDisabled' => true,
                    'error' => 'Electronic participation is disabled for this game. Paper cards only.',
                ]);
            }
            if ((int)$sess['card_price_cents'] > 0) {
                $pdo->rollBack();
                Http::json(400, ['ok' => false, 'error' => 'Play-Along Mode is only available for free games ($0.00/card).']);
            }

            $sid = (int)$sess['id'];
            $roundNumber = max(1, (int)($sess['round_number'] ?? 1));
            $maxCards = max(1, min(20, (int)$sess['max_cards_per_player']));
            $drawnCount = self::countDrawnKeys(is_string($sess['drawn_keys_json'] ?? null) ? $sess['drawn_keys_json'] : null);
            $started = !empty($sess['started']) || $drawnCount > 0;

            // Check for existing host player row
            $pSel = $pdo->prepare('SELECT id, player_token, left_at FROM session_players WHERE session_id = :sid AND (player_token = :tok OR is_host = 1) ORDER BY is_host DESC LIMIT 1 FOR UPDATE');
            $pSel->execute([':sid' => $sid, ':tok' => $playerToken]);
            $existing = $pSel->fetch();

            if ($started && (!is_array($existing) || !empty($existing['left_at']))) {
                $pdo->rollBack();
                Http::json(409, [
                    'ok' => false,
                    'started' => true,
                    'error' => 'Cannot join Play-Along after the game has already started.',
                ]);
            }

            if (is_array($existing)) {
                $playerId = (int)$existing['id'];
                $playerToken = (string)$existing['player_token'];
                $pUpd = $pdo->prepare('UPDATE session_players SET display_name = :name, is_host = 1, round_number = :rnd, left_at = NULL, away_since = NULL WHERE id = :id');
                $pUpd->execute([':name' => $cleanName, ':rnd' => $roundNumber, ':id' => $playerId]);
            } else {
                $pIns = $pdo->prepare(
                    'INSERT INTO session_players (session_id, player_token, display_name, is_host, round_number, away_since)
                     VALUES (:sid, :tok, :name, 1, :rnd, NULL)'
                );
                $pIns->execute([':sid' => $sid, ':tok' => $playerToken, ':name' => $cleanName, ':rnd' => $roundNumber]);
                $playerId = (int)$pdo->lastInsertId();
            }

            $ownSel = $pdo->prepare(
                'SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid ORDER BY id ASC'
            );
            $ownSel->execute([':sid' => $sid, ':rnd' => $roundNumber, ':pid' => $playerId]);
            $seeds = array_map(static fn (array $r): int => (int)$r['seed'], $ownSel->fetchAll());

            if (count($seeds) < $maxCards) {
                $chkSeed = $pdo->prepare('SELECT id FROM session_issued_seeds WHERE session_id = :sid AND seed = :seed LIMIT 1');
                $insSeed = $pdo->prepare(
                    "INSERT INTO session_issued_seeds (session_id, seed, source, player_id, round_number)
                     VALUES (:sid, :seed, 'mobile', :pid, :rnd)"
                );
                while (count($seeds) < $maxCards) {
                    $seed = null;
                    for ($attempt = 0; $attempt < 200; $attempt++) {
                        $cand = random_int(100000, 999999);
                        $chkSeed->execute([':sid' => $sid, ':seed' => $cand]);
                        if ($chkSeed->fetch() === false) {
                            $seed = $cand;
                            break;
                        }
                    }
                    if ($seed === null) {
                        $seed = random_int(1000000, 9999999);
                    }
                    $insSeed->execute([':sid' => $sid, ':seed' => $seed, ':pid' => $playerId, ':rnd' => $roundNumber]);
                    $seeds[] = $seed;
                }
            }

            $wonSel = $pdo->prepare(
                'SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND round_number = :rnd AND player_id = :pid AND won_at IS NOT NULL ORDER BY id ASC'
            );
            $wonSel->execute([':sid' => $sid, ':rnd' => $roundNumber, ':pid' => $playerId]);
            $wonSeeds = array_map(static fn (array $r): int => (int)$r['seed'], $wonSel->fetchAll());

            $pdo->commit();
            self::writeDisplaySnapshot($pdo, $sid, 'STATE_SYNC');
            return [
                'ok' => true,
                'playerToken' => $playerToken,
                'playerId' => $playerId,
                'displayName' => $cleanName,
                'roundNumber' => $roundNumber,
                'seeds' => $seeds,
                'wonSeeds' => $wonSeeds,
            ];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Host-only: resolves a claim in the FIFO queue ('verifying' | 'bingo' | 'no_bingo').
     * Uses an atomic pending -> verifying lease inside FOR UPDATE to prevent double-verification.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function resolveClaim(PDO $pdo, int $hostUserId, string $rawCode, array $body): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $claimId = isset($body['claimId']) ? (int)$body['claimId'] : 0;
        $result = strtolower(trim((string)($body['result'] ?? '')));
        if ($result === 'no-bingo') {
            $result = 'no_bingo';
        }
        if ($claimId <= 0 || !in_array($result, ['verifying', 'bingo', 'no_bingo'], true)) {
            Http::json(400, ['ok' => false, 'error' => 'Valid claimId and result (verifying|bingo|no_bingo) are required.']);
        }

        $nowMs = self::nowMs();
        $alreadyClaimed = false;
        $winningCards = [];
        $winningSeed = null;
        $sid = 0;
        $finalRow = null;
        $callerState = null;
        $eventType = 'VERIFY_OVERLAY';

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name,
                        gs.has_free_space AS session_has_free_space,
                        l.has_free_space AS library_has_free_space,
                        u.display_settings_json
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 INNER JOIN users u ON u.id = gs.host_user_id
                 WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active'
                 LIMIT 1 FOR UPDATE"
            );
            $sel->execute([':c' => $code, ':uid' => $hostUserId]);
            $sess = $sel->fetch();
            if (!is_array($sess)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
            $sid = (int)$sess['id'];
            $stateVersion = max(1, (int)($sess['state_version'] ?? 1));
            $callerState = self::callerStateFromRow($sess);

            $cSel = $pdo->prepare('SELECT id, round_number, player_id, display_name, status, winning_seed FROM session_bingo_claims WHERE id = :cid AND session_id = :sid LIMIT 1 FOR UPDATE');
            $cSel->execute([':cid' => $claimId, ':sid' => $sid]);
            $claim = $cSel->fetch();
            if (!is_array($claim)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Claim not found for this session.']);
            }

            $claimStatus = (string)($claim['status'] ?? '');
            $claimName = (string)($claim['display_name'] ?? 'Player');

            $activeVerifyingId = ($callerState['verifyingClaimId'] !== null) ? (int)$callerState['verifyingClaimId'] : 0;
            $hasActiveOverlay = is_array($callerState['overlayState'] ?? null)
                && in_array(strtolower((string)($callerState['overlayState']['type'] ?? '')), ['verifying', 'bingo'], true);
            $earlierPending = false;
            if ($result === 'verifying' && $claimStatus === 'pending') {
                $eStmt = $pdo->prepare(
                    "SELECT id FROM session_bingo_claims
                     WHERE session_id = :sid AND round_number = :rnd AND status = 'pending' AND id < :cid
                     LIMIT 1"
                );
                $eStmt->execute([':sid' => $sid, ':rnd' => (int)$claim['round_number'], ':cid' => $claimId]);
                $earlierPending = ($eStmt->fetch() !== false);
            }
            if (
                $result === 'verifying' && (
                    $claimStatus !== 'pending' ||
                    ($activeVerifyingId > 0 && $activeVerifyingId !== $claimId) ||
                    $hasActiveOverlay ||
                    $earlierPending
                )
            ) {
                $alreadyClaimed = true;
                $finalRow = $sess;
                $pdo->commit();
            } else {
                if (isset($body['winningCards']) && is_array($body['winningCards'])) {
                    foreach ($body['winningCards'] as $wc) {
                        if (!is_array($wc)) {
                            continue;
                        }
                        $wcSeed = isset($wc['seed']) ? (int)$wc['seed'] : 0;
                        if ($wcSeed <= 0) {
                            continue;
                        }
                        $wcLines = isset($wc['linesText']) ? trim((string)$wc['linesText']) : '';
                        $wcNum = isset($wc['cardNumber']) ? max(1, (int)$wc['cardNumber']) : (isset($wc['cardIndex']) ? max(1, (int)$wc['cardIndex']) : 1);
                        $winningCards[] = [
                            'seed' => $wcSeed,
                            'linesText' => mb_substr($wcLines, 0, 250),
                            'cardNumber' => $wcNum,
                        ];
                    }
                }

                $winningSeed = isset($body['winningSeed']) && (int)$body['winningSeed'] > 0 ? (int)$body['winningSeed'] : null;
                $detailText = '';
                $winningDetailJson = null;
                if (array_key_exists('winningDetail', $body) && $body['winningDetail'] !== null) {
                    if (is_string($body['winningDetail'])) {
                        $detailText = trim($body['winningDetail']);
                        $winningDetailJson = json_encode(['text' => $detailText], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                    } else {
                        $winningDetailJson = json_encode($body['winningDetail'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                        if (is_array($body['winningDetail']) && isset($body['winningDetail']['text'])) {
                            $detailText = trim((string)$body['winningDetail']['text']);
                        }
                    }
                }

                if ($result === 'bingo' && empty($winningCards) && $winningSeed !== null) {
                    $winningCards[] = [
                        'seed' => $winningSeed,
                        'linesText' => mb_substr($detailText, 0, 250),
                        'cardNumber' => 1,
                    ];
                }
                if (!empty($winningCards) && $winningSeed === null) {
                    $winningSeed = (int)$winningCards[0]['seed'];
                }
                $winningSeedsJson = !empty($winningCards)
                    ? json_encode($winningCards, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
                    : null;
                if ($winningDetailJson === null && !empty($winningCards)) {
                    $summaryText = count($winningCards) === 1
                        ? (string)$winningCards[0]['linesText']
                        : implode(' · ', array_map(
                            static fn (array $wc): string => 'Card ' . (int)$wc['cardNumber'] . ($wc['linesText'] !== '' ? ': ' . $wc['linesText'] : ''),
                            $winningCards
                        ));
                    $winningDetailJson = json_encode(['text' => $summaryText], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                }

                $isTerminal = ($result === 'bingo' || $result === 'no_bingo');
                $upd = $pdo->prepare(
                    'UPDATE session_bingo_claims
                     SET status = :st,
                         winning_seed = COALESCE(:ws, winning_seed),
                         winning_detail_json = COALESCE(:wd, winning_detail_json),
                         winning_seeds_json = COALESCE(:wsj, winning_seeds_json),
                         resolved_at = CASE WHEN :term = 1 THEN UTC_TIMESTAMP() ELSE resolved_at END
                     WHERE id = :cid'
                );
                $upd->execute([
                    ':st' => $result,
                    ':ws' => $winningSeed,
                    ':wd' => $winningDetailJson,
                    ':wsj' => $winningSeedsJson,
                    ':term' => $isTerminal ? 1 : 0,
                    ':cid' => $claimId,
                ]);

                if ($result === 'bingo' && !empty($winningCards)) {
                    $markWon = $pdo->prepare(
                        'UPDATE session_issued_seeds
                         SET won_at = COALESCE(won_at, UTC_TIMESTAMP()),
                             winning_detail = :detail
                         WHERE session_id = :sid AND round_number = :rnd AND seed = :seed'
                    );
                    foreach ($winningCards as $wc) {
                        $markWon->execute([
                            ':detail' => mb_substr((string)$wc['linesText'], 0, 255),
                            ':sid' => $sid,
                            ':rnd' => (int)$claim['round_number'],
                            ':seed' => (int)$wc['seed'],
                        ]);
                    }
                }

                if (!empty($body['supersedeRemaining'])) {
                    $sup = $pdo->prepare(
                        "UPDATE session_bingo_claims
                         SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                         WHERE session_id = :sid AND round_number = :rnd AND id <> :cid AND status IN ('pending', 'verifying')"
                    );
                    $sup->execute([
                        ':sid' => $sid,
                        ':rnd' => (int)$claim['round_number'],
                        ':cid' => $claimId,
                    ]);
                }

                // Sync callerState overlay & timer pause
                $overlayId = bin2hex(random_bytes(8));
                $callerState['overlayId'] = $overlayId;
                $callerState['roundSummary'] = null;

                if ($result === 'verifying') {
                    $callerState['verifyingClaimId'] = $claimId;
                    if (!empty($callerState['timerActive']) && empty($callerState['timerPaused'])) {
                        $callerState['wasRunningBeforeOverlay'] = true;
                        $callerState['timerPaused'] = true;
                        $callerState['timerRemainingMs'] = $callerState['timerNextAtMs'] !== null
                            ? max(1000, (int)$callerState['timerNextAtMs'] - $nowMs)
                            : (max(5, (int)($callerState['autoDrawSeconds'] ?? 15)) * 1000);
                    }
                    $callerState['overlayState'] = [
                        'status' => 'verifying',
                        'type' => 'verifying',
                        'overlayId' => $overlayId,
                        'claimId' => $claimId,
                        'playerName' => $claimName,
                    ];
                    $callerState['overlayExpiresAtMs'] = null;
                    $eventType = 'CLAIM_VERIFYING';
                } elseif ($result === 'no_bingo') {
                    $callerState['verifyingClaimId'] = null;
                    $hostDsRaw = (!empty($sess['display_settings_json']) && is_string($sess['display_settings_json']))
                        ? json_decode($sess['display_settings_json'], true)
                        : null;
                    $dqOnFalse = is_array($hostDsRaw) && !empty($hostDsRaw['disqualifyOnFalseBingo']);
                    $claimSeed = (int)($claim['winning_seed'] ?? 0);
                    if ($dqOnFalse && $claimSeed > 0) {
                        $dqSeeds = is_array($callerState['disqualifiedSeeds'] ?? null) ? $callerState['disqualifiedSeeds'] : [];
                        if (!in_array($claimSeed, $dqSeeds, true)) {
                            $dqSeeds[] = $claimSeed;
                        }
                        $callerState['disqualifiedSeeds'] = $dqSeeds;
                    }
                    $callerState['overlayState'] = [
                        'status' => 'no-bingo',
                        'type' => 'no-bingo',
                        'overlayId' => $overlayId,
                        'claimId' => $claimId,
                        'seed' => $claimSeed > 0 ? $claimSeed : null,
                        'playerName' => $claimName,
                        'disqualified' => ($dqOnFalse && $claimSeed > 0),
                        'detailText' => ($dqOnFalse && $claimSeed > 0)
                            ? ('Card #' . $claimSeed . ' disqualified for this round')
                            : 'Not a valid Bingo yet',
                    ];
                    $callerState['overlayExpiresAtMs'] = $nowMs + 4000;
                    $eventType = 'VERIFY_OVERLAY';
                } else {
                    $callerState['verifyingClaimId'] = null;
                    $detailOut = null;
                    if ($winningDetailJson !== null) {
                        $dDec = json_decode($winningDetailJson, true);
                        $detailOut = is_array($dDec) ? ($dDec['text'] ?? null) : null;
                    }
                    $callerState['overlayState'] = [
                        'status' => 'bingo',
                        'type' => 'bingo',
                        'overlayId' => $overlayId,
                        'claimId' => $claimId,
                        'playerName' => $claimName,
                        'seed' => $winningSeed,
                        'winningSeed' => $winningSeed,
                        'winningCards' => $winningCards,
                        'linesText' => $detailOut ?? '',
                        'detail' => $detailOut,
                        'detailText' => $detailOut ?? '',
                    ];
                    $callerState['overlayExpiresAtMs'] = null;
                    $eventType = 'VERIFY_OVERLAY';
                }

                $stateVersion++;
                $csJson = json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
                $pdo->prepare('UPDATE game_sessions SET state_version = :sv, caller_state_json = :cs WHERE id = :id')
                    ->execute([':sv' => $stateVersion, ':cs' => $csJson, ':id' => $sid]);
                $sess['state_version'] = $stateVersion;
                $sess['caller_state_json'] = $csJson;
                $finalRow = $sess;
                $pdo->commit();
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $sessionState = self::formatAuthoritativeState($finalRow, $callerState, $nowMs);
        if (!$alreadyClaimed) {
            self::writeLiveHeartbeat(
                $code,
                (int)$sessionState['drawnCount'],
                (int)$sessionState['minDrawsForBingo'],
                (int)$sessionState['roundNumber'],
                (int)$sessionState['cardPriceCents'],
                'active',
                !empty($callerState['timerPaused']) || !empty($callerState['pauseOverlayVisible']),
                (int)($callerState['boardResetSeq'] ?? 0),
                is_array($callerState['roundSummary'] ?? null)
            );
            self::writeDisplaySnapshot($pdo, $sid, $eventType);
        }

        if ($alreadyClaimed) {
            return [
                'ok' => true,
                'alreadyClaimed' => true,
                'serverNowMs' => $nowMs,
                'sessionState' => $sessionState,
            ];
        }

        return [
            'ok' => true,
            'serverNowMs' => $nowMs,
            'sessionState' => $sessionState,
            'claim' => [
                'id' => $claimId,
                'status' => $result,
                'winningSeed' => $winningSeed,
                'winningCards' => $winningCards,
            ],
        ];
    }

    /**
     * Host-only: advances to the next round, resets draw state, supersedes open claims,
     * prunes away players (>90s), and updates static live heartbeat.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function startNewRound(PDO $pdo, int $hostUserId, string $rawCode, array $body = []): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }

        $pdo->beginTransaction();
        try {
            $sel = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c AND gs.host_user_id = :uid AND gs.status = 'active'
                 LIMIT 1 FOR UPDATE"
            );
            $sel->execute([':c' => $code, ':uid' => $hostUserId]);
            $sess = $sel->fetch();
            if (!is_array($sess)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }

            $sid = (int)$sess['id'];
            $currentLibId = (int)$sess['library_id'];
            $targetLibId = $currentLibId;
            $effectiveFreeSpace = self::resolveHasFreeSpace($sess);
            $switchingLibrary = false;
            $newLib = null;

            if (array_key_exists('libraryId', $body) && $body['libraryId'] !== null && (int)$body['libraryId'] > 0) {
                $requestedLibId = (int)$body['libraryId'];
                if ($requestedLibId !== $currentLibId) {
                    $newLib = LibraryRepo::getForUser($pdo, $hostUserId, $requestedLibId);
                    if ($newLib === null) {
                        $pdo->rollBack();
                        Http::json(404, ['ok' => false, 'error' => 'Target library not found.']);
                    }
                    $newItemCount = count($newLib['items'] ?? []);
                    if (array_key_exists('hasFreeSpace', $body) && $body['hasFreeSpace'] !== null) {
                        $effectiveFreeSpace = !empty($body['hasFreeSpace']);
                    } else {
                        $effectiveFreeSpace = !empty($newLib['hasFreeSpace']);
                    }
                    if ($newItemCount < 25) {
                        $effectiveFreeSpace = true;
                    }
                    $minRequired = $effectiveFreeSpace ? 24 : 25;
                    if ($newItemCount < $minRequired) {
                        $pdo->rollBack();
                        Http::json(400, ['ok' => false, 'error' => "Target library needs at least {$minRequired} items to start a round."]);
                    }
                    $targetLibId = $requestedLibId;
                    $switchingLibrary = true;
                }
            }

            if (!$switchingLibrary && array_key_exists('hasFreeSpace', $body) && $body['hasFreeSpace'] !== null) {
                $effectiveFreeSpace = !empty($body['hasFreeSpace']);
            }

            $keepCards = !empty($body['keepCards']) && !$switchingLibrary;
            $oldRound = max(1, (int)($sess['round_number'] ?? 1));
            $newRound = $oldRound + 1;
            $showQrLobby = array_key_exists('showQrLobby', $body)
                ? (!empty($body['showQrLobby']) ? 1 : 0)
                : (array_key_exists('show_qr_lobby', $sess) ? (int)$sess['show_qr_lobby'] : 1);
            $playAlong = array_key_exists('playAlongEnabled', $body)
                ? (!empty($body['playAlongEnabled']) ? 1 : 0)
                : (int)($sess['play_along_enabled'] ?? 0);
            $autoDraw = array_key_exists('autoDrawSeconds', $body)
                ? ($body['autoDrawSeconds'] === null ? null : max(5, min(120, (int)$body['autoDrawSeconds'])))
                : (isset($sess['auto_draw_seconds']) && $sess['auto_draw_seconds'] !== null ? (int)$sess['auto_draw_seconds'] : null);

            $callerState = self::callerStateFromRow($sess);
            if ($switchingLibrary && is_array($newLib)) {
                $newLibReveal = LibraryValidation::normalizeCallReveal(
                    is_array($newLib['callReveal'] ?? null) ? $newLib['callReveal'] : null
                );
                foreach (array_keys(LibraryValidation::DEFAULT_CALL_REVEAL) as $rKey) {
                    $callerState[$rKey] = array_key_exists($rKey, $body)
                        ? (bool)$body[$rKey]
                        : $newLibReveal[$rKey];
                }
            }
            if ($keepCards) {
                $callerState['boardResetSeq'] = max(0, (int)($callerState['boardResetSeq'] ?? 0)) + 1;
            }
            $callerState['showQrLobby'] = (bool)$showQrLobby;
            if ($autoDraw !== null) {
                $callerState['autoDrawSeconds'] = $autoDraw;
                $callerState['timedDrawsEnabled'] = true;
            }
            $callerState['timerActive'] = false;
            $callerState['timerPaused'] = false;
            $callerState['timerNextAtMs'] = null;
            $callerState['timerRemainingMs'] = null;
            $callerState['finalDrawCompleted'] = false;
            $callerState['finalDrawCompletedAtMs'] = null;
            $callerState['pauseOverlayVisible'] = false;
            $callerState['wasRunningBeforeOverlay'] = false;
            $callerState['verifyingClaimId'] = null;
            $callerState['overlayId'] = null;
            $callerState['overlayState'] = null;
            $callerState['overlayExpiresAtMs'] = null;
            $callerState['roundSummary'] = null;
            $callerState['disqualifiedSeeds'] = [];

            $upd = $pdo->prepare(
                "UPDATE game_sessions
                 SET library_id = :lid,
                     has_free_space = :hfs,
                     round_number = :rnd,
                     started = 0,
                     started_at = NULL,
                     drawn_keys_json = '[]',
                     show_qr_lobby = :qr,
                     play_along_enabled = :pa,
                     auto_draw_seconds = :ad,
                     state_version = state_version + 1,
                     caller_state_json = :cs,
                     expires_at = CASE WHEN host_token_id IS NOT NULL THEN expires_at ELSE UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR END
                 WHERE id = :id"
            );
            $upd->execute([
                ':lid' => $targetLibId,
                ':hfs' => $effectiveFreeSpace ? 1 : 0,
                ':rnd' => $newRound,
                ':qr' => $showQrLobby,
                ':pa' => $playAlong,
                ':ad' => $autoDraw,
                ':cs' => json_encode($callerState, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':id' => $sid,
            ]);

            if ($switchingLibrary && is_array($newLib)) {
                $delPaper = $pdo->prepare("DELETE FROM session_issued_seeds WHERE session_id = :sid AND source = 'paper'");
                $delPaper->execute([':sid' => $sid]);
                if (!empty($newLib['paperSeeds'])) {
                    $insSeed = $pdo->prepare(
                        "INSERT IGNORE INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'paper')"
                    );
                    foreach ($newLib['paperSeeds'] as $pSeed) {
                        $sInt = (int)$pSeed;
                        if ($sInt > 0) {
                            $insSeed->execute([':sid' => $sid, ':seed' => $sInt]);
                        }
                    }
                }
            }

            if ($keepCards) {
                $carrySeeds = $pdo->prepare(
                    "UPDATE session_issued_seeds
                     SET round_number = :newRnd, won_at = NULL, winning_detail = NULL
                     WHERE session_id = :sid AND round_number = :oldRnd AND source = 'mobile'"
                );
                $carrySeeds->execute([':newRnd' => $newRound, ':sid' => $sid, ':oldRnd' => $oldRound]);

                $carryPlayers = $pdo->prepare(
                    'UPDATE session_players SET round_number = :newRnd WHERE session_id = :sid AND left_at IS NULL'
                );
                $carryPlayers->execute([':newRnd' => $newRound, ':sid' => $sid]);

                $sup = $pdo->prepare(
                    "UPDATE session_bingo_claims
                     SET status = 'superseded', resolved_at = COALESCE(resolved_at, UTC_TIMESTAMP())
                     WHERE session_id = :sid AND round_number = :oldRnd AND status IN ('pending', 'verifying', 'valid', 'bingo')"
                );
                $sup->execute([':sid' => $sid, ':oldRnd' => $oldRound]);

                $clrPaperWon = $pdo->prepare(
                    "UPDATE session_issued_seeds
                     SET won_at = NULL, winning_detail = NULL
                     WHERE session_id = :sid AND source = 'paper' AND won_at IS NOT NULL"
                );
                $clrPaperWon->execute([':sid' => $sid]);
            } else {
                $sup = $pdo->prepare(
                    "UPDATE session_bingo_claims
                     SET status = 'superseded', resolved_at = UTC_TIMESTAMP()
                     WHERE session_id = :sid AND status IN ('pending', 'verifying')"
                );
                $sup->execute([':sid' => $sid]);
            }

            if ((int)($sess['card_price_cents'] ?? 0) === 0) {
                $prune = $pdo->prepare(
                    'UPDATE session_players
                     SET left_at = COALESCE(left_at, UTC_TIMESTAMP())
                     WHERE session_id = :sid AND left_at IS NULL AND away_since IS NOT NULL AND away_since < UTC_TIMESTAMP() - INTERVAL 90 SECOND'
                );
                $prune->execute([':sid' => $sid]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $selFinal = $pdo->prepare(
            'SELECT gs.*, l.name AS library_name, gs.has_free_space AS session_has_free_space, l.has_free_space AS library_has_free_space FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id WHERE gs.id = :id LIMIT 1'
        );
        $selFinal->execute([':id' => $sid]);
        $finalRow = $selFinal->fetch();
        $summary = self::formatSessionSummary($pdo, $finalRow);
        self::writeLiveHeartbeat(
            (string)$summary['code'],
            0,
            (int)$summary['minDrawsForBingo'],
            (int)$summary['roundNumber'],
            (int)$summary['cardPriceCents'],
            'active',
            false,
            (int)($callerState['boardResetSeq'] ?? 0)
        );
        self::writeDisplaySnapshot($pdo, $sid, 'STATE_SYNC');
        return $summary;
    }
}
