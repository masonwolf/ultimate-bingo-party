<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Unified multi-user authentication & authorization service.
 * Supports:
 *  - HttpOnly PHP session cookies + CSRF token (Web Studio & Owner Admin)
 *  - Hashed revocable Bearer API tokens in user_api_tokens (Native Android App)
 *  - First-user Owner bootstrap (first account created when users table is empty becomes role='owner')
 *  - MySQL sliding-window login rate limiting
 */
final class Auth
{
    public const SESSION_NAME = 'BINGO_STUDIO_SESS';
    public const RATE_WINDOW_SECONDS = 900; // 15 minutes
    public const RATE_MAX_ATTEMPTS = 8;

    private static bool $sessionStarted = false;
    /** @var array<string, mixed>|null */
    private static ?array $cachedContext = null;

    public static function startSession(): void
    {
        if (self::$sessionStarted || session_status() === PHP_SESSION_ACTIVE) {
            self::$sessionStarted = true;
            return;
        }
        @ini_set('session.use_only_cookies', '1');
        @ini_set('session.use_strict_mode', '1');
        session_name(self::SESSION_NAME);
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => Http::cookiePath(),
            'secure' => Http::isHttps(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        @session_start();
        self::$sessionStarted = true;
    }

    public static function ensureCsrfToken(): string
    {
        self::startSession();
        if (empty($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        }
        return $_SESSION['csrf_token'];
    }

    public static function hashToken(string $rawToken): string
    {
        $secret = (string)Config::get('app_secret', '');
        if ($secret === '') {
            throw new \RuntimeException('app_secret is not configured.');
        }
        return hash_hmac('sha256', $rawToken, $secret);
    }

    public static function hashPassword(string $password): string
    {
        if (defined('PASSWORD_ARGON2ID')) {
            return password_hash($password, PASSWORD_ARGON2ID);
        }
        return password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
    }

    public static function needsOwnerSetup(PDO $pdo): bool
    {
        $count = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
        return $count === 0;
    }

    /**
     * Resolves current authentication context (Bearer token OR web session).
     *
     * @return array{authenticated: bool, authMode: string, user: array<string, mixed>|null, tokenId: int|null}
     */
    public static function context(PDO $pdo): array
    {
        if (self::$cachedContext !== null) {
            return self::$cachedContext;
        }

        // 1. Check Authorization: Bearer <token> (Android / API clients)
        $authHeader = Http::authorizationHeader();
        if (preg_match('/^Bearer\s+(.+)$/i', $authHeader, $m)) {
            $rawToken = trim($m[1]);
            if ($rawToken !== '') {
                $hash = self::hashToken($rawToken);
                $stmt = $pdo->prepare(
                    'SELECT t.id AS token_id, t.is_guest AS token_is_guest, t.last_used_at, t.expires_at, u.*
                     FROM user_api_tokens t
                     INNER JOIN users u ON u.id = t.user_id
                     WHERE t.token_hash = :hash
                       AND t.revoked_at IS NULL
                       AND (t.expires_at IS NULL OR t.expires_at > UTC_TIMESTAMP())
                     LIMIT 1'
                );
                $stmt->execute([':hash' => $hash]);
                $row = $stmt->fetch();
                if (is_array($row)) {
                    if ($row['status'] !== 'active') {
                        Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
                    }
                    // Throttled update of last_used_at (at most once per 60s)
                    $lastUsed = !empty($row['last_used_at']) ? strtotime((string)$row['last_used_at'] . ' UTC') : 0;
                    if (time() - $lastUsed >= 60) {
                        $upd = $pdo->prepare('UPDATE user_api_tokens SET last_used_at = UTC_TIMESTAMP() WHERE id = :id');
                        $upd->execute([':id' => (int)$row['token_id']]);
                    }
                    $tokenId = (int)$row['token_id'];
                    $pub = self::publicUser($row, $pdo);
                    $isGuestToken = !empty($row['token_is_guest']);
                    if ($isGuestToken) {
                        $pub['isGuest'] = true;
                        $pub['canSellCards'] = false;
                        $pub['entitlements']['canSellDigitalCards'] = false;
                    }
                    self::$cachedContext = [
                        'authenticated' => true,
                        'authMode' => 'bearer',
                        'user' => $pub,
                        'tokenId' => $tokenId,
                        'isGuest' => $isGuestToken,
                    ];
                    return self::$cachedContext;
                }
            }
            // Explicit Bearer header was invalid
            Http::json(401, ['ok' => false, 'error' => 'Invalid or revoked API token. Please sign in again.']);
        }

        // 2. Fallback to Web Session Cookie
        self::startSession();
        $sessionUserId = isset($_SESSION['user_id']) ? (int)$_SESSION['user_id'] : 0;
        if ($sessionUserId > 0) {
            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
            $stmt->execute([':id' => $sessionUserId]);
            $row = $stmt->fetch();
            if (is_array($row) && $row['status'] === 'active') {
                self::$cachedContext = [
                    'authenticated' => true,
                    'authMode' => 'session',
                    'user' => self::publicUser($row, $pdo),
                    'tokenId' => null,
                ];
                return self::$cachedContext;
            }
            // User was deleted or suspended -> immediately invalidate web session
            self::destroySession();
        }

        self::$cachedContext = [
            'authenticated' => false,
            'authMode' => 'none',
            'user' => null,
            'tokenId' => null,
        ];
        return self::$cachedContext;
    }

    /**
     * Requires an authenticated active user. Enforces CSRF on cookie-authenticated mutations.
     *
     * @return array<string, mixed> Public user array
     */
    public static function requireUser(PDO $pdo, bool $requireCsrf = false): array
    {
        $ctx = self::context($pdo);
        if (!$ctx['authenticated'] || $ctx['user'] === null) {
            Http::json(401, ['ok' => false, 'error' => 'Authentication required. Please sign in.']);
        }
        if ($requireCsrf && $ctx['authMode'] === 'session') {
            $expected = self::ensureCsrfToken();
            $provided = Http::header('X-CSRF-Token');
            if ($provided === '' || !hash_equals($expected, $provided)) {
                Http::json(403, ['ok' => false, 'error' => 'Invalid or missing CSRF token. Refresh the page and try again.']);
            }
        }
        return $ctx['user'];
    }

    /**
     * Returns true when the current API context is a guest session token.
     */
    public static function isGuestContext(PDO $pdo): bool
    {
        $ctx = self::context($pdo);
        return !empty($ctx['isGuest']);
    }

    /**
     * Returns the current guest token ID (if authenticated as a guest), or null for normal hosts.
     */
    public static function currentGuestTokenId(PDO $pdo): ?int
    {
        $ctx = self::context($pdo);
        if (!empty($ctx['isGuest']) && !empty($ctx['tokenId'])) {
            return (int)$ctx['tokenId'];
        }
        return null;
    }

    /**
     * Requires a regular (non-guest) authenticated user.
     *
     * @return array<string, mixed>
     */
    public static function requireNonGuestUser(PDO $pdo, bool $requireCsrf = false): array
    {
        $user = self::requireUser($pdo, $requireCsrf);
        if (self::isGuestContext($pdo)) {
            Http::json(403, ['ok' => false, 'error' => 'This action is not available in Guest Mode. Create a free account to unlock it.']);
        }
        return $user;
    }

    /**
     * Returns true if the user has role='owner' or role='admin'.
     *
     * @param array<string, mixed>|null $user
     */
    public static function isAdmin(?array $user): bool
    {
        return is_array($user) && in_array((string)($user['role'] ?? ''), ['owner', 'admin'], true);
    }

    /**
     * Requires an authenticated user with role='owner' or role='admin' AND TOTP 2FA enabled.
     *
     * @return array<string, mixed>
     */
    public static function requireAdmin(PDO $pdo, bool $requireCsrf = false): array
    {
        $user = self::requireUser($pdo, $requireCsrf);
        if (!self::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Administrator access required.']);
        }
        if (empty($user['totpEnabled'])) {
            Http::json(403, [
                'ok' => false,
                'requires2faSetup' => true,
                'error' => 'Two-factor authentication setup is required for admin accounts.',
            ]);
        }
        return $user;
    }

    /**
     * Encrypts a TOTP secret using AES-256-GCM when app_encryption_key is configured,
     * otherwise returns the raw Base32 secret so self-hosted installs without a key keep working.
     */
    public static function encryptSecretIfPossible(string $plain): string
    {
        if (Crypto::hasEncryptionKey()) {
            return Crypto::encrypt($plain);
        }
        if ((string)Config::get('app_env', 'production') === 'production') {
            Http::json(500, [
                'ok' => false,
                'error' => 'Server encryption key (app_encryption_key) must be configured before enabling 2FA.',
            ]);
        }
        return $plain;
    }

    /**
     * Transparently decrypts enc:v1:... TOTP secrets or returns raw Base32 values.
     */
    public static function decryptSecretIfNeeded(?string $stored): ?string
    {
        if ($stored === null || $stored === '') {
            return null;
        }
        if (str_starts_with($stored, 'enc:v1:')) {
            return Crypto::decrypt($stored);
        }
        return $stored;
    }

    /**
     * Creates a 10-minute single-use 2FA challenge token and returns the raw token.
     */
    public static function createTwoFactorChallenge(
        PDO $pdo,
        int $userId,
        string $channel = 'web',
        ?string $deviceName = null
    ): string {
        $pdo->exec('DELETE FROM auth_2fa_challenges WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = '2fa_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $cleanChannel = ($channel === 'api') ? 'api' : 'web';
        $cleanDevice = ($deviceName !== null && trim($deviceName) !== '')
            ? mb_substr(trim($deviceName), 0, 120)
            : null;
        $stmt = $pdo->prepare(
            'INSERT INTO auth_2fa_challenges (token_hash, user_id, channel, device_name, expires_at)
             VALUES (:hash, :uid, :channel, :dev, UTC_TIMESTAMP() + INTERVAL 10 MINUTE)'
        );
        $stmt->execute([
            ':hash' => $hash,
            ':uid' => $userId,
            ':channel' => $cleanChannel,
            ':dev' => $cleanDevice,
        ]);
        return $raw;
    }

    /**
     * Validates a 2FA challenge token + TOTP or recovery code, deletes the challenge on success,
     * and returns the verified channel, deviceName, and raw user row.
     *
     * @return array{channel: string, deviceName: string|null, user: array<string, mixed>, usedRecoveryCode: bool}
     */
    public static function verifyAndConsumeTwoFactorChallenge(
        PDO $pdo,
        string $challengeToken,
        string $code
    ): array {
        self::checkRateLimit($pdo);

        $challengeToken = trim($challengeToken);
        $code = trim($code);
        if ($challengeToken === '' || $code === '') {
            Http::json(400, ['ok' => false, 'error' => 'Verification challenge and code are required.']);
        }

        $pdo->exec('DELETE FROM auth_2fa_challenges WHERE expires_at <= UTC_TIMESTAMP()');

        $hash = hash('sha256', $challengeToken);
        $stmt = $pdo->prepare(
            'SELECT c.token_hash, c.channel, c.device_name, u.*
             FROM auth_2fa_challenges c
             INNER JOIN users u ON u.id = c.user_id
             WHERE c.token_hash = :hash AND c.expires_at > UTC_TIMESTAMP()
             LIMIT 1'
        );
        $stmt->execute([':hash' => $hash]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            Http::json(401, ['ok' => false, 'error' => 'Verification session expired. Please sign in again.']);
        }
        if (($row['status'] ?? '') !== 'active') {
            $del = $pdo->prepare('DELETE FROM auth_2fa_challenges WHERE token_hash = :hash');
            $del->execute([':hash' => $hash]);
            Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
        }

        $secret = self::decryptSecretIfNeeded(isset($row['totp_secret']) ? (string)$row['totp_secret'] : null);
        $verified = false;
        $usedRecoveryCode = false;

        if ($secret !== null && $secret !== '' && Totp::verifyCode($secret, $code, 1)) {
            $verified = true;
        } else {
            // Try one-time recovery codes
            $hashesJson = isset($row['totp_recovery_hashes_json']) ? (string)$row['totp_recovery_hashes_json'] : '';
            $hashes = $hashesJson !== '' ? json_decode($hashesJson, true) : null;
            if (is_array($hashes) && count($hashes) > 0) {
                $candidate = Totp::hashRecoveryCode($code);
                $remaining = [];
                foreach ($hashes as $h) {
                    if (!$verified && is_string($h) && hash_equals($h, $candidate)) {
                        $verified = true;
                        $usedRecoveryCode = true;
                        continue;
                    }
                    $remaining[] = $h;
                }
                if ($usedRecoveryCode) {
                    $updRec = $pdo->prepare('UPDATE users SET totp_recovery_hashes_json = :json WHERE id = :id');
                    $updRec->execute([
                        ':json' => json_encode(array_values($remaining)),
                        ':id' => (int)$row['id'],
                    ]);
                    $row['totp_recovery_hashes_json'] = json_encode(array_values($remaining));
                }
            }
        }

        if (!$verified) {
            self::recordFailedAttempt($pdo);
            Http::json(401, ['ok' => false, 'error' => 'Invalid authentication or recovery code.']);
        }

        self::clearFailedAttempts($pdo);
        $del = $pdo->prepare('DELETE FROM auth_2fa_challenges WHERE token_hash = :hash');
        $del->execute([':hash' => $hash]);

        $updLogin = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
        $updLogin->execute([':id' => (int)$row['id']]);
        $row['last_login_at'] = gmdate('Y-m-d H:i:s');

        return [
            'channel' => (string)$row['channel'],
            'deviceName' => $row['device_name'] !== null ? (string)$row['device_name'] : null,
            'user' => $row,
            'usedRecoveryCode' => $usedRecoveryCode,
        ];
    }

    /**
     * Requires an authenticated user with role='owner'.
     *
     * @return array<string, mixed>
     */
    public static function requireOwner(PDO $pdo, bool $requireCsrf = false): array
    {
        $user = self::requireUser($pdo, $requireCsrf);
        if (($user['role'] ?? 'user') !== 'owner') {
            Http::json(403, ['ok' => false, 'error' => 'Owner administrator access required.']);
        }
        $ctx = self::context($pdo);
        if (($ctx['authMode'] ?? '') !== 'session') {
            Http::json(403, [
                'ok' => false,
                'error' => 'Admin console access requires signing in on the web portal with 2-Factor Authentication.',
            ]);
        }
        if (empty($user['totpEnabled'])) {
            Http::json(403, [
                'ok' => false,
                'requires2faSetup' => true,
                'error' => 'Two-factor authentication setup is required for admin accounts.',
            ]);
        }
        return $user;
    }

    /**
     * Returns the absolute path to the private bingo-studio-pro plugin bootstrap file
     * when installed, or null otherwise.
     * In production, backend/src deploys to src/, so dirname(__DIR__) resolves to
     * public_html/website_ac9e75bb/ (and bingo-studio/backend/ locally).
     */
    public static function proPluginBootstrapPath(): ?string
    {
        $path = dirname(__DIR__) . '/plugins/pro/bootstrap.php';
        return is_file($path) ? $path : null;
    }

    /**
     * Returns true when the private bingo-studio-pro plugin is installed.
     */
    public static function proTiersEnabled(): bool
    {
        return self::proPluginBootstrapPath() !== null;
    }

    /**
     * Returns true if the user has Pro entitlements (always true when Pro plugin is absent;
     * Owner accounts are always Pro).
     *
     * @param array<string, mixed> $user
     */
    public static function isProUser(array $user, ?PDO $pdo = null): bool
    {
        if (!self::proTiersEnabled()) {
            return true;
        }
        if (($user['role'] ?? 'user') === 'owner') {
            return true;
        }
        if (($user['plan'] ?? 'free') === 'pro') {
            return true;
        }
        if (!empty($user['has_active_subscription'])) {
            return true;
        }
        $uid = isset($user['id']) ? (int)$user['id'] : 0;
        if ($pdo instanceof PDO && $uid > 0) {
            return self::hasActiveSubscription($pdo, $uid);
        }
        return false;
    }

    private static function hasActiveSubscription(PDO $pdo, int $userId): bool
    {
        try {
            $stmt = $pdo->prepare(
                "SELECT 1 FROM pro_subscriptions
                 WHERE user_id = :uid
                   AND status = 'active'
                   AND (current_period_end IS NULL OR current_period_end > UTC_TIMESTAMP())
                 LIMIT 1"
            );
            $stmt->execute([':uid' => $userId]);
            return $stmt->fetchColumn() !== false;
        } catch (\Throwable $e) {
            return false;
        }
    }

    /**
     * Returns true if the user is authorized to charge for digital bingo cards
     * (controlled per-user via users.can_sell_cards = 1, including owner/admin accounts).
     * Independent of Free/Pro tiers.
     *
     * @param array<string, mixed>|null $user
     */
    public static function canSellCards(?array $user): bool
    {
        if (!is_array($user)) {
            return false;
        }
        return !empty($user['can_sell_cards']) || !empty($user['canSellCards']);
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function publicUser(array $row, ?PDO $pdo = null): array
    {
        $proTiersEnabled = self::proTiersEnabled();
        $role = (string)($row['role'] ?? 'user');
        $rawPlan = (string)($row['plan'] ?? 'free');
        $uid = isset($row['id']) ? (int)$row['id'] : 0;
        $hasActiveSub = ($role !== 'owner' && $rawPlan !== 'pro' && (
            !empty($row['has_active_subscription']) ||
            ($proTiersEnabled && $pdo instanceof PDO && $uid > 0 && self::hasActiveSubscription($pdo, $uid))
        ));
        $plan = ($role === 'owner' || $rawPlan === 'pro' || $hasActiveSub) ? 'pro' : 'free';
        $isPro = !$proTiersEnabled || ($plan === 'pro');
        $canSellCards = self::canSellCards($row);

        $disp = null;
        if (!empty($row['display_settings_json']) && is_string($row['display_settings_json'])) {
            $parsed = json_decode($row['display_settings_json'], true);
            if (is_array($parsed)) {
                $disp = $parsed;
            }
        }
        return [
            'id' => (int)$row['id'],
            'email' => (string)$row['email'],
            'username' => (string)$row['username'],
            'role' => $role,
            'isAdmin' => self::isAdmin($row),
            'canSellCards' => $canSellCards,
            'totpEnabled' => !empty($row['totp_enabled']),
            'requires2faSetup' => self::isAdmin($row) && empty($row['totp_enabled']),
            'plan' => $plan,
            'planPurchasedAt' => $row['plan_purchased_at'] ?? null,
            'proTiersEnabled' => $proTiersEnabled,
            'isPro' => $isPro,
            'entitlements' => [
                'isPro' => $isPro,
                'showStudioAds' => $proTiersEnabled && !$isPro,
                'canPrintPaperCards' => $isPro,
                'canSellDigitalCards' => $canSellCards,
            ],
            'status' => (string)$row['status'],
            'maxLibraries' => (int)$row['max_libraries'],
            'displaySettings' => self::normalizeDisplaySettings($disp, $canSellCards),
            'stripeOnboardingComplete' => !empty($row['stripe_onboarding_complete']),
            'emailVerifiedAt' => $row['email_verified_at'] ?? null,
            'marketingOptIn' => !empty($row['marketing_opt_in']),
            'marketingOptInAt' => $row['marketing_opt_in_at'] ?? null,
            'lastLoginAt' => $row['last_login_at'] ?? null,
            'createdAt' => $row['created_at'] ?? null,
            'isGuest' => !empty($row['token_is_guest']),
        ];
    }

    /**
     * Whitelists & normalizes global Audience Display preferences.
     * Note: Audience Display title always comes from the active library name (never stored here).
     *
     * @param array<string, mixed>|null $raw
     * @return array<string, mixed>
     */
    public static function normalizeDisplaySettings(?array $raw, bool $canSellDigitalCards = true): array
    {
        $in = is_array($raw) ? $raw : [];
        $rawTheme = $in['theme'] ?? 'dark';
        $theme = in_array($rawTheme, ['dark', 'light', 'hall'], true) ? (string)$rawTheme : 'dark';
        $rawImageFit = $in['imageFit'] ?? 'contain';
        $imageFit = in_array($rawImageFit, ['cover', 'contain'], true) ? (string)$rawImageFit : 'contain';
        $bfs = isset($in['boardFontScale']) ? (float)$in['boardFontScale'] : 1.0;
        $bfs = max(0.5, min(2.0, round($bfs, 2)));
        $speed = isset($in['bingoFlashSpeed']) ? (float)$in['bingoFlashSpeed'] : 0.65;
        $speed = max(0.15, min(3.0, round($speed, 2)));

        $hexColor = static function (mixed $val, string $fallback): string {
            $s = is_string($val) ? trim($val) : '';
            return preg_match('/^#[0-9a-fA-F]{6}$/', $s) ? strtolower($s) : $fallback;
        };

        $bingoMsg = isset($in['bingoMessage']) ? trim((string)$in['bingoMessage']) : 'BINGO';
        if ($bingoMsg === '') {
            $bingoMsg = 'BINGO';
        }
        $bingoMsg = mb_substr($bingoMsg, 0, 40);

        $noBingoMsg = isset($in['noBingoMessage']) ? trim((string)$in['noBingoMessage']) : 'No Bingo';
        if ($noBingoMsg === '') {
            $noBingoMsg = 'No Bingo';
        }
        $noBingoMsg = mb_substr($noBingoMsg, 0, 40);

        $priceCents = isset($in['cardPriceCents']) ? (int)$in['cardPriceCents'] : 0;
        if (!$canSellDigitalCards || $priceCents <= 0) {
            $priceCents = 0;
        } elseif ($priceCents < SessionRepo::MIN_PAID_CARD_PRICE_CENTS) {
            $priceCents = SessionRepo::MIN_PAID_CARD_PRICE_CENTS; // Minimum $1.00 for paid cards
        } elseif ($priceCents > 50000) {
            $priceCents = 50000;
        }

        $maxCards = isset($in['maxCardsPerPlayer']) ? (int)$in['maxCardsPerPlayer'] : 1;
        $maxCards = max(1, min(20, $maxCards));

        $rawCastId = isset($in['castAppId']) ? strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)$in['castAppId']) ?? '') : '';
        $castAppId = (strlen($rawCastId) >= 6 && strlen($rawCastId) <= 16) ? $rawCastId : '';

        return [
            'theme' => $theme,
            'imageFit' => $imageFit,
            'boardFontScale' => $bfs,
            'showNumberOnOverlay' => array_key_exists('showNumberOnOverlay', $in) ? (bool)$in['showNumberOnOverlay'] : false,
            'includeCurrentInHistory' => array_key_exists('includeCurrentInHistory', $in) ? (bool)$in['includeCurrentInHistory'] : true,
            'enableBingoFlash' => array_key_exists('enableBingoFlash', $in) ? (bool)$in['enableBingoFlash'] : true,
            'showVerifiedCardOnDisplay' => array_key_exists('showVerifiedCardOnDisplay', $in) ? (bool)$in['showVerifiedCardOnDisplay'] : false,
            'disqualifyOnFalseBingo' => array_key_exists('disqualifyOnFalseBingo', $in) ? (bool)$in['disqualifyOnFalseBingo'] : false,
            'bingoMessage' => $bingoMsg,
            'bingoColor' => $hexColor($in['bingoColor'] ?? null, '#fbbf24'),
            'bingoFlashSpeed' => $speed,
            'noBingoMessage' => $noBingoMsg,
            'noBingoColor' => $hexColor($in['noBingoColor'] ?? null, '#f87171'),
            'cardPriceCents' => $priceCents,
            'maxCardsPerPlayer' => $maxCards,
            'castAppId' => $castAppId,
        ];
    }

    public static function checkRateLimit(PDO $pdo): void
    {
        $ipHash = Http::clientIpHash();
        // Periodically prune old attempts
        $pdo->exec('DELETE FROM login_attempts WHERE attempted_at < (UTC_TIMESTAMP() - INTERVAL 1 HOUR)');

        $stmt = $pdo->prepare(
            'SELECT COUNT(*) AS cnt, MIN(attempted_at) AS oldest
             FROM login_attempts
             WHERE ip_hash = :ip AND attempted_at >= (UTC_TIMESTAMP() - INTERVAL 15 MINUTE)'
        );
        $stmt->execute([':ip' => $ipHash]);
        $row = $stmt->fetch();
        $cnt = (int)($row['cnt'] ?? 0);
        if ($cnt >= self::RATE_MAX_ATTEMPTS) {
            $oldestTs = !empty($row['oldest']) ? strtotime((string)$row['oldest'] . ' UTC') : time();
            $retryAfter = max(30, ($oldestTs + self::RATE_WINDOW_SECONDS) - time());
            header('Retry-After: ' . $retryAfter);
            Http::json(429, [
                'ok' => false,
                'error' => 'Too many failed login attempts. Please wait ' . ceil($retryAfter / 60) . ' minute(s) and try again.',
                'retryAfter' => $retryAfter,
            ]);
        }
    }

    public static function recordFailedAttempt(PDO $pdo): void
    {
        $stmt = $pdo->prepare('INSERT INTO login_attempts (ip_hash, attempted_at) VALUES (:ip, UTC_TIMESTAMP())');
        $stmt->execute([':ip' => Http::clientIpHash()]);
    }

    public static function clearFailedAttempts(PDO $pdo): void
    {
        $stmt = $pdo->prepare('DELETE FROM login_attempts WHERE ip_hash = :ip');
        $stmt->execute([':ip' => Http::clientIpHash()]);
    }

    public static function shouldRequireEmailConfirmation(PDO $pdo): bool
    {
        $branding = SettingsRepo::getPublicBranding($pdo);
        return !empty($branding['requireEmailConfirmation']) && Mailer::isConfigured($pdo);
    }

    public static function createPasswordResetToken(PDO $pdo, int $userId): string
    {
        $pdo->exec('DELETE FROM password_reset_tokens WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = 'pw_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $stmt = $pdo->prepare(
            'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
             VALUES (:hash, :uid, UTC_TIMESTAMP() + INTERVAL 30 MINUTE)'
        );
        $stmt->execute([':hash' => $hash, ':uid' => $userId]);
        return $raw;
    }

    public static function resetPasswordWithToken(PDO $pdo, string $rawToken, string $newPassword): void
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '') {
            Http::json(400, ['ok' => false, 'error' => 'Reset token is required.']);
        }
        if (strlen($newPassword) < 8 || strlen($newPassword) > 128) {
            Http::json(400, ['ok' => false, 'error' => 'New password must be at least 8 characters long.']);
        }
        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT token_hash, user_id FROM password_reset_tokens
                 WHERE token_hash = :hash AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(400, ['ok' => false, 'error' => 'This password reset link is invalid or has expired.']);
            }
            $uid = (int)$row['user_id'];
            $updPw = $pdo->prepare('UPDATE users SET password_hash = :pw WHERE id = :uid');
            $updPw->execute([':pw' => self::hashPassword($newPassword), ':uid' => $uid]);

            $mark = $pdo->prepare('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            $rev = $pdo->prepare('DELETE FROM user_api_tokens WHERE user_id = :uid');
            $rev->execute([':uid' => $uid]);

            $pdo->commit();

            // Destroy current web session if it belongs to this user
            self::startSession();
            if (isset($_SESSION['user_id']) && (int)$_SESSION['user_id'] === $uid) {
                self::destroySession();
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function createEmailVerificationToken(PDO $pdo, int $userId): string
    {
        $pdo->exec('DELETE FROM email_verification_tokens WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = 'ev_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $stmt = $pdo->prepare(
            'INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
             VALUES (:hash, :uid, UTC_TIMESTAMP() + INTERVAL 24 HOUR)'
        );
        $stmt->execute([':hash' => $hash, ':uid' => $userId]);
        return $raw;
    }

    public static function verifyEmailWithToken(PDO $pdo, string $rawToken): void
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '') {
            Http::json(400, ['ok' => false, 'error' => 'Verification token is required.']);
        }
        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT token_hash, user_id FROM email_verification_tokens
                 WHERE token_hash = :hash AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(400, ['ok' => false, 'error' => 'This email confirmation link is invalid or has expired.']);
            }
            $uid = (int)$row['user_id'];
            $upd = $pdo->prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = :uid');
            $upd->execute([':uid' => $uid]);

            $mark = $pdo->prepare('UPDATE email_verification_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Creates a new user account. The very first user in an empty database is promoted to role='owner'.
     *
     * @return array<string, mixed> Raw DB row of created user
     */
    public static function registerUser(PDO $pdo, string $email, string $username, string $password, bool $markUnverified = false, bool $marketingOptIn = false): array
    {
        $email = strtolower(trim($email));
        $username = trim($username);

        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 250) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid email address.']);
        }
        if (!preg_match('/^[a-zA-Z0-9._-]{3,40}$/', $username)) {
            Http::json(400, ['ok' => false, 'error' => 'Username must be 3–40 characters (letters, numbers, ., _, -).']);
        }
        if (strlen($password) < 8 || strlen($password) > 128) {
            Http::json(400, ['ok' => false, 'error' => 'Password must be at least 8 characters long.']);
        }

        $hash = self::hashPassword($password);
        $defaultDisplay = json_encode(self::normalizeDisplaySettings(null), JSON_UNESCAPED_SLASHES);

        $pdo->beginTransaction();
        try {
            // Check existing email/username inside transaction
            $dup = $pdo->prepare('SELECT email, username, email_verified_at FROM users WHERE email = :email OR LOWER(username) = LOWER(:uname) LIMIT 1 FOR UPDATE');
            $dup->execute([':email' => $email, ':uname' => $username]);
            $existing = $dup->fetch();
            if (is_array($existing)) {
                $pdo->rollBack();
                $isEmailMatch = (strtolower((string)$existing['email']) === $email);
                $field = $isEmailMatch ? 'Email address' : 'Username';
                $unverified = $isEmailMatch && empty($existing['email_verified_at']) && self::shouldRequireEmailConfirmation($pdo);
                $payload = ['ok' => false, 'error' => $field . ' is already registered.'];
                if ($unverified) {
                    $payload['error'] = 'That email address is already registered but not yet verified.';
                    $payload['needsEmailVerification'] = true;
                    $payload['email'] = (string)$existing['email'];
                }
                Http::json(409, $payload);
            }

            $userCount = (int)$pdo->query('SELECT COUNT(*) FROM users FOR UPDATE')->fetchColumn();
            $role = ($userCount === 0) ? 'owner' : 'user';
            $plan = ($role === 'owner') ? 'pro' : 'free';
            $maxLibs = ($role === 'owner') ? 500 : 25;

            $isUnverified = ($markUnverified && $role !== 'owner');
            $emailVerifiedSql = $isUnverified ? 'NULL' : 'UTC_TIMESTAMP()';
            $lastLoginSql = $isUnverified ? 'NULL' : 'UTC_TIMESTAMP()';
            $optInFlag = $marketingOptIn ? 1 : 0;
            $optInAtSql = $marketingOptIn ? 'UTC_TIMESTAMP()' : 'NULL';
            $ins = $pdo->prepare(
                "INSERT INTO users (email, username, password_hash, role, plan, status, max_libraries, display_settings_json, email_verified_at, marketing_opt_in, marketing_opt_in_at, last_login_at)
                 VALUES (:email, :username, :hash, :role, :plan, 'active', :max_libs, :disp, {$emailVerifiedSql}, :opt_in, {$optInAtSql}, {$lastLoginSql})"
            );
            $ins->execute([
                ':email' => $email,
                ':username' => $username,
                ':hash' => $hash,
                ':role' => $role,
                ':plan' => $plan,
                ':max_libs' => $maxLibs,
                ':disp' => $defaultDisplay,
                ':opt_in' => $optInFlag,
            ]);
            $newId = (int)$pdo->lastInsertId();
            $pdo->commit();

            $sel = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
            $sel->execute([':id' => $newId]);
            $row = $sel->fetch();
            if (!is_array($row)) {
                throw new \RuntimeException('Failed to load newly created user.');
            }
            return $row;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Finds or creates a user account from verified Google OAuth ID token claims.
     * Links google_sub to an existing verified email account if found.
     *
     * @param array{sub: string, email: string, emailVerified: bool, name: string, picture: string} $claims
     * @return array{user: array<string, mixed>, created: bool}
     */
    public static function findOrCreateGoogleUser(PDO $pdo, array $claims, bool $marketingOptIn = false): array
    {
        $sub = trim((string)($claims['sub'] ?? ''));
        $email = strtolower(trim((string)($claims['email'] ?? '')));
        if ($sub === '' || $email === '' || empty($claims['emailVerified'])) {
            Http::json(401, ['ok' => false, 'error' => 'Google account did not return a verified email address.']);
        }

        // 1. Existing link by google_sub
        $stmt = $pdo->prepare('SELECT * FROM users WHERE google_sub = :sub LIMIT 1');
        $stmt->execute([':sub' => $sub]);
        $row = $stmt->fetch();
        if (is_array($row)) {
            if (($row['status'] ?? '') !== 'active') {
                Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
            }
            $upd = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
            $upd->execute([':id' => (int)$row['id']]);
            $row['last_login_at'] = gmdate('Y-m-d H:i:s');
            return ['user' => $row, 'created' => false];
        }

        // 2. Existing account with matching email -> link google_sub (Google verified email ownership)
        $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(:email) LIMIT 1');
        $stmt->execute([':email' => $email]);
        $row = $stmt->fetch();
        if (is_array($row)) {
            if (($row['status'] ?? '') !== 'active') {
                Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
            }
            $upd = $pdo->prepare(
                'UPDATE users
                 SET google_sub = :sub,
                     email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()),
                     last_login_at = UTC_TIMESTAMP()
                 WHERE id = :id'
            );
            $upd->execute([':sub' => $sub, ':id' => (int)$row['id']]);
            $row['google_sub'] = $sub;
            if (empty($row['email_verified_at'])) {
                $row['email_verified_at'] = gmdate('Y-m-d H:i:s');
            }
            $row['last_login_at'] = gmdate('Y-m-d H:i:s');
            return ['user' => $row, 'created' => false];
        }

        // 3. New account via Google -> respect public signup setting (unless DB has zero users)
        if (!self::needsOwnerSetup($pdo)) {
            $branding = SettingsRepo::getPublicBranding($pdo);
            if (empty($branding['allowPublicSignups'])) {
                Http::json(403, ['ok' => false, 'error' => 'Public account registration is currently disabled.']);
            }
        }

        // Derive a clean unique username from email prefix
        $local = strtolower((string)preg_replace('/[^a-zA-Z0-9._-]/', '', (string)strstr($email, '@', true)));
        $baseUsername = substr($local !== '' ? $local : 'host', 0, 28);
        if (strlen($baseUsername) < 3) {
            $baseUsername = 'host_' . bin2hex(random_bytes(3));
        }

        $username = $baseUsername;
        $chk = $pdo->prepare('SELECT 1 FROM users WHERE LOWER(username) = LOWER(:u) LIMIT 1');
        $chk->execute([':u' => $username]);
        if ($chk->fetchColumn() !== false) {
            for ($attempt = 0; $attempt < 6; $attempt++) {
                $candidate = substr($baseUsername, 0, 22) . '_' . bin2hex(random_bytes(3));
                $chk->execute([':u' => $candidate]);
                if ($chk->fetchColumn() === false) {
                    $username = $candidate;
                    break;
                }
            }
        }

        // Store an unguessable random password hash (Google-only users can set a password via reset flow)
        $randomPassword = bin2hex(random_bytes(32));
        $hash = self::hashPassword($randomPassword);
        $defaultDisplay = json_encode(self::normalizeDisplaySettings(null), JSON_UNESCAPED_SLASHES);

        $pdo->beginTransaction();
        try {
            $userCount = (int)$pdo->query('SELECT COUNT(*) FROM users FOR UPDATE')->fetchColumn();
            $role = ($userCount === 0) ? 'owner' : 'user';
            $plan = ($role === 'owner') ? 'pro' : 'free';
            $maxLibs = ($role === 'owner') ? 500 : 25;

            $optInFlag = $marketingOptIn ? 1 : 0;
            $optInAtSql = $marketingOptIn ? 'UTC_TIMESTAMP()' : 'NULL';

            $ins = $pdo->prepare(
                "INSERT INTO users (email, username, password_hash, google_sub, role, plan, status, max_libraries, display_settings_json, email_verified_at, marketing_opt_in, marketing_opt_in_at, last_login_at)
                 VALUES (:email, :username, :hash, :sub, :role, :plan, 'active', :max_libs, :disp, UTC_TIMESTAMP(), :opt_in, {$optInAtSql}, UTC_TIMESTAMP())"
            );
            $ins->execute([
                ':email' => $email,
                ':username' => $username,
                ':hash' => $hash,
                ':sub' => $sub,
                ':role' => $role,
                ':plan' => $plan,
                ':max_libs' => $maxLibs,
                ':disp' => $defaultDisplay,
                ':opt_in' => $optInFlag,
            ]);
            $newId = (int)$pdo->lastInsertId();
            $pdo->commit();

            $sel = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
            $sel->execute([':id' => $newId]);
            $createdRow = $sel->fetch();
            if (!is_array($createdRow)) {
                throw new \RuntimeException('Failed to load newly created Google user.');
            }
            return ['user' => $createdRow, 'created' => true];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Verifies username/email + password with rate limiting and status checks.
     *
     * @return array<string, mixed> Raw DB row
     */
    public static function verifyCredentials(PDO $pdo, string $login, string $password): array
    {
        self::checkRateLimit($pdo);

        $login = trim($login);
        if ($login === '' || $password === '') {
            Http::json(400, ['ok' => false, 'error' => 'Username/email and password are required.']);
        }

        $stmt = $pdo->prepare(
            'SELECT * FROM users WHERE LOWER(email) = LOWER(:l1) OR LOWER(username) = LOWER(:l2) LIMIT 1'
        );
        $stmt->execute([':l1' => $login, ':l2' => $login]);
        $row = $stmt->fetch();

        if (!is_array($row) || !password_verify($password, (string)$row['password_hash'])) {
            self::recordFailedAttempt($pdo);
            Http::json(401, ['ok' => false, 'error' => 'Invalid username/email or password.']);
        }

        if ($row['status'] !== 'active') {
            Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
        }

        if (($row['role'] ?? 'user') !== 'owner' && empty($row['email_verified_at']) && empty($row['last_login_at']) && self::shouldRequireEmailConfirmation($pdo)) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Please confirm your email address using the link we sent before signing in.',
                'needsEmailVerification' => true,
                'email' => (string)$row['email'],
            ]);
        }

        self::clearFailedAttempts($pdo);
        $upd = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
        $upd->execute([':id' => (int)$row['id']]);
        $row['last_login_at'] = gmdate('Y-m-d H:i:s');

        return $row;
    }

    public static function establishWebSession(int $userId): string
    {
        self::startSession();
        @session_regenerate_id(true);
        $_SESSION['user_id'] = $userId;
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        self::$cachedContext = null;
        return $_SESSION['csrf_token'];
    }

    public static function destroySession(): void
    {
        self::startSession();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(
                session_name(),
                '',
                time() - 42000,
                $params['path'] ?? '/',
                $params['domain'] ?? '',
                (bool)($params['secure'] ?? false),
                (bool)($params['httponly'] ?? true)
            );
        }
        @session_destroy();
        self::$cachedContext = null;
    }

    /**
     * Issues a new revocable Bearer token for the native Android app (shown once).
     *
     * @return array{token: string, tokenId: int, deviceName: string}
     */
    public static function issueApiToken(PDO $pdo, int $userId, string $deviceName = 'Android Caller'): array
    {
        $cleanDevice = trim($deviceName);
        if ($cleanDevice === '') {
            $cleanDevice = 'Android Caller';
        }
        $cleanDevice = mb_substr($cleanDevice, 0, 120);

        $revokeStmt = $pdo->prepare(
            'UPDATE user_api_tokens
             SET revoked_at = UTC_TIMESTAMP()
             WHERE user_id = :uid AND device_name = :dev AND revoked_at IS NULL'
        );
        $revokeStmt->execute([
            ':uid' => $userId,
            ':dev' => $cleanDevice,
        ]);

        $rawToken = 'bs_' . bin2hex(random_bytes(32));
        $hash = self::hashToken($rawToken);

        $stmt = $pdo->prepare(
            'INSERT INTO user_api_tokens (user_id, token_hash, device_name, last_used_at, expires_at)
             VALUES (:uid, :hash, :dev, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 180 DAY)'
        );
        $stmt->execute([
            ':uid' => $userId,
            ':hash' => $hash,
            ':dev' => $cleanDevice,
        ]);

        return [
            'token' => $rawToken,
            'tokenId' => (int)$pdo->lastInsertId(),
            'deviceName' => $cleanDevice,
        ];
    }

    /**
     * Issues a 60-second, single-use, SHA-256-hashed handoff token for seamless
     * Android -> Web Studio sign-in. Raw Bearer API tokens are NEVER placed in URLs.
     */
    public static function createWebHandoffToken(PDO $pdo, int $userId, ?int $libraryId = null): string
    {
        $pdo->exec('DELETE FROM auth_handoff_tokens WHERE expires_at <= UTC_TIMESTAMP() OR used_at IS NOT NULL');

        $raw = 'ho_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $cleanLibId = ($libraryId !== null && $libraryId > 0) ? $libraryId : null;

        $stmt = $pdo->prepare(
            'INSERT INTO auth_handoff_tokens (token_hash, user_id, library_id, expires_at)
             VALUES (:hash, :uid, :lib_id, UTC_TIMESTAMP() + INTERVAL 60 SECOND)'
        );
        $stmt->execute([
            ':hash' => $hash,
            ':uid' => $userId,
            ':lib_id' => $cleanLibId,
        ]);

        return $raw;
    }

    /**
     * Atomically verifies and consumes a single-use web handoff token, establishing
     * an HttpOnly web session for the owning user.
     *
     * @return array{user: array<string, mixed>, csrfToken: string, libraryId: int|null}
     */
    public static function redeemWebHandoffToken(PDO $pdo, string $rawToken): array
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '' || !str_starts_with($rawToken, 'ho_')) {
            Http::json(401, ['ok' => false, 'error' => 'Sign-in link expired or invalid. Please sign in.']);
        }

        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT h.token_hash, h.library_id, u.*
                 FROM auth_handoff_tokens h
                 INNER JOIN users u ON u.id = h.user_id
                 WHERE h.token_hash = :hash
                   AND h.used_at IS NULL
                   AND h.expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();

            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(401, ['ok' => false, 'error' => 'Sign-in link expired or already used. Please sign in.']);
            }

            $mark = $pdo->prepare('UPDATE auth_handoff_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            if (($row['status'] ?? '') !== 'active') {
                $pdo->commit();
                Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
            }

            $userId = (int)$row['id'];
            $libraryId = isset($row['library_id']) && $row['library_id'] !== null && (int)$row['library_id'] > 0
                ? (int)$row['library_id']
                : null;

            if (self::isAdmin($row) && !empty($row['totp_enabled'])) {
                $pdo->commit();
                $challengeToken = self::createTwoFactorChallenge($pdo, $userId, 'web', null);
                return [
                    'requires2fa' => true,
                    'challengeToken' => $challengeToken,
                    'libraryId' => $libraryId,
                ];
            }

            $updLogin = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
            $updLogin->execute([':id' => $userId]);
            $row['last_login_at'] = gmdate('Y-m-d H:i:s');

            $pdo->commit();

            $csrf = self::establishWebSession($userId);

            return [
                'user' => self::publicUser($row, $pdo),
                'csrfToken' => $csrf,
                'libraryId' => $libraryId,
            ];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Atomically verifies and consumes a single-use handoff token, issuing
     * a revocable API Bearer token for the native Android Caller app.
     *
     * @return array{token: string, tokenId: int, deviceName: string, user: array<string, mixed>, libraryId: int|null}
     */
    public static function redeemAppHandoffToken(PDO $pdo, string $rawToken, string $deviceName = 'Android Caller'): array
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '' || !str_starts_with($rawToken, 'ho_')) {
            Http::json(401, ['ok' => false, 'error' => 'Sign-in link expired or invalid. Please sign in.']);
        }

        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT h.token_hash, h.library_id, u.*
                 FROM auth_handoff_tokens h
                 INNER JOIN users u ON u.id = h.user_id
                 WHERE h.token_hash = :hash
                   AND h.used_at IS NULL
                   AND h.expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();

            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(401, ['ok' => false, 'error' => 'Sign-in link expired or already used. Please sign in.']);
            }

            $mark = $pdo->prepare('UPDATE auth_handoff_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            if (($row['status'] ?? '') !== 'active') {
                $pdo->commit();
                Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
            }

            $userId = (int)$row['id'];
            $updLogin = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
            $updLogin->execute([':id' => $userId]);
            $row['last_login_at'] = gmdate('Y-m-d H:i:s');

            $pdo->commit();

            $issued = self::issueApiToken($pdo, $userId, $deviceName);

            return [
                'token' => $issued['token'],
                'tokenId' => $issued['tokenId'],
                'deviceName' => $issued['deviceName'],
                'user' => self::publicUser($row, $pdo),
                'libraryId' => $row['library_id'] !== null ? (int)$row['library_id'] : null,
            ];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public const GUEST_USERNAME = 'guest';
    public const GUEST_EMAIL = 'guest@ultimatebingo.party';

    /**
     * Ensures the canonical `guest` profile account exists and, on first creation
     * (when it has 0 libraries), seeds starter libraries from matching catalog packs:
     * Classic 75-Ball Bingo, US State Flags, and US Presidents.
     *
     * @return array<string, mixed> Raw users row
     */
    public static function ensureGuestProfile(PDO $pdo): array
    {
        $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(username) = :u LIMIT 1');
        $stmt->execute([':u' => self::GUEST_USERNAME]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            $randomPw = bin2hex(random_bytes(24));
            $ins = $pdo->prepare(
                "INSERT INTO users (email, username, password_hash, role, plan, status, max_libraries, display_settings_json)
                 VALUES (:email, :username, :hash, 'user', 'free', 'active', 25, :disp)"
            );
            $ins->execute([
                ':email' => self::GUEST_EMAIL,
                ':username' => self::GUEST_USERNAME,
                ':hash' => self::hashPassword($randomPw),
                ':disp' => json_encode(self::normalizeDisplaySettings(['cardPriceCents' => 0, 'maxCardsPerPlayer' => 1], false)),
            ]);
            $stmt->execute([':u' => self::GUEST_USERNAME]);
            $row = $stmt->fetch();
        }

        if (!is_array($row)) {
            throw new \RuntimeException('Could not initialize guest profile.');
        }

        $guestId = (int)$row['id'];
        $libCountStmt = $pdo->prepare('SELECT COUNT(*) FROM libraries WHERE owner_user_id = :uid');
        $libCountStmt->execute([':uid' => $guestId]);
        $libCount = (int)$libCountStmt->fetchColumn();

        if ($libCount === 0) {
            try {
                $pubGuest = self::publicUser($row, $pdo);
                $packStmt = $pdo->query(
                    "SELECT id, slug, name FROM catalog_packs
                     WHERE slug = 'classic-75-ball-bingo'
                        OR slug = 'us-state-flags'
                        OR slug = 'us-presidents'
                     ORDER BY id ASC"
                );
                if ($packStmt !== false) {
                    foreach ($packStmt->fetchAll() as $p) {
                        try {
                            CatalogRepo::importToUserLibrary($pdo, $pubGuest, (int)$p['id'], true, (string)$p['name'], null);
                        } catch (\Throwable $e) {
                            error_log('[bingo-studio guest] seed pack import failed: ' . $e->getMessage());
                        }
                    }
                }
            } catch (\Throwable $e) {
                error_log('[bingo-studio guest] seed libraries error: ' . $e->getMessage());
            }
        }

        return $row;
    }

    /**
     * Issues a standalone Bearer API token scoped to a single guest run.
     * Unlike issueApiToken(), it never revokes other active guest tokens.
     *
     * @return array{token: string, tokenId: int, deviceName: string}
     */
    public static function issueGuestApiToken(PDO $pdo, int $guestUserId, string $deviceName = 'Android Guest'): array
    {
        $cleanDevice = trim($deviceName);
        if ($cleanDevice === '') {
            $cleanDevice = 'Android Guest';
        }
        $cleanDevice = mb_substr($cleanDevice, 0, 120);

        $rawToken = 'bsg_' . bin2hex(random_bytes(32));
        $hash = self::hashToken($rawToken);

        $stmt = $pdo->prepare(
            'INSERT INTO user_api_tokens (user_id, token_hash, device_name, is_guest, last_used_at, expires_at)
             VALUES (:uid, :hash, :dev, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 24 HOUR)'
        );
        $stmt->execute([
            ':uid' => $guestUserId,
            ':hash' => $hash,
            ':dev' => $cleanDevice,
        ]);

        return [
            'token' => $rawToken,
            'tokenId' => (int)$pdo->lastInsertId(),
            'deviceName' => $cleanDevice,
        ];
    }
}
