<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Persistent site-wide settings & branding repository backed by `site_settings`.
 * Secret credentials (SMTP password, Stripe secret/webhook keys) are AES-256-GCM
 * encrypted via Crypto and are never returned to clients.
 */
final class SettingsRepo
{
    public const DEFAULT_COLORS = [
        'primary' => '#3b82f6',
        'bg' => '#0b1020',
        'card' => '#121a2f',
        'elev' => '#192440',
        'text' => '#f1f5f9',
        'muted' => '#94a3b8',
    ];

    public const THEME_PRESETS = [
        'midnight' => [
            'label' => 'Midnight Blue',
            'colors' => [
                'primary' => '#3b82f6',
                'bg' => '#0b1020',
                'card' => '#121a2f',
                'elev' => '#192440',
                'text' => '#f1f5f9',
                'muted' => '#94a3b8',
            ],
        ],
        'emerald' => [
            'label' => 'Emerald Hall',
            'colors' => [
                'primary' => '#10b981',
                'bg' => '#071612',
                'card' => '#0d231d',
                'elev' => '#14332b',
                'text' => '#ecfdf5',
                'muted' => '#86b8a8',
            ],
        ],
        'violet' => [
            'label' => 'Royal Violet',
            'colors' => [
                'primary' => '#8b5cf6',
                'bg' => '#0f0a1d',
                'card' => '#19112f',
                'elev' => '#251a44',
                'text' => '#f5f3ff',
                'muted' => '#a99dc9',
            ],
        ],
        'sunset' => [
            'label' => 'Sunset Gold',
            'colors' => [
                'primary' => '#f59e0b',
                'bg' => '#161108',
                'card' => '#231b0e',
                'elev' => '#322714',
                'text' => '#fffbeb',
                'muted' => '#c7b287',
            ],
        ],
        'bordeaux' => [
            'label' => 'Red Wine',
            'colors' => [
                'primary' => '#be123c',
                'bg' => '#14090e',
                'card' => '#1f0f17',
                'elev' => '#2d1622',
                'text' => '#fff1f2',
                'muted' => '#caa5b0',
            ],
        ],
    ];

    private const SECRET_KEYS = [
        'emailPassword',
        'stripeSecretKey',
        'stripeWebhookSecret',
        'stripeTestSecretKey',
        'stripeTestWebhookSecret',
        'stripeLiveSecretKey',
        'stripeLiveWebhookSecret',
    ];

    private const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
    private const ALLOWED_LOGO_MIME = [
        'image/png' => 'png',
        'image/jpeg' => 'jpg',
        'image/webp' => 'webp',
    ];

    private const MAX_FAVICON_BYTES = 512 * 1024; // 512 KB
    private const ALLOWED_FAVICON_MIME = [
        'image/x-icon' => 'ico',
        'image/vnd.microsoft.icon' => 'ico',
        'image/png' => 'png',
        'image/webp' => 'webp',
    ];

    private static function defaultPrimaryDomain(): string
    {
        $host = preg_replace('/:\d+$/', '', strtolower(trim((string)($_SERVER['HTTP_HOST'] ?? '')))) ?? '';
        return $host !== '' ? $host : 'ultimatebingo.party';
    }

    /**
     * @return array<string, mixed>
     */
    private static function defaults(): array
    {
        return [
            // Branding
            'siteName' => 'Ultimate Bingo Party',
            'tagline' => 'Custom Bingo Studio',
            'primaryDomain' => self::defaultPrimaryDomain(),
            'logoUrl' => '',
            'faviconUrl' => '',
            'themePreset' => 'midnight',
            'colors' => self::DEFAULT_COLORS,

            // Email Gateway
            'emailProvider' => 'smtp',
            'emailHost' => '',
            'emailPort' => 587,
            'emailEncryption' => 'tls',
            'emailFromName' => 'Ultimate Bingo Party',
            'emailFromAddress' => '',
            'emailUsername' => '',

            // Owner Stripe Gateway
            'stripeMode' => 'test',
            'stripePublishableKey' => '',
            'stripeTestPublishableKey' => '',
            'stripeLivePublishableKey' => '',
            'minCardPriceCents' => 100,
            'priceIncrementCents' => 25,

            // Platform Defaults & Companion Apps
            'allowPublicSignups' => true,
            'requireEmailConfirmation' => false,
            'maxLibrariesPerUser' => 10,
            'maxItemsPerLibrary' => 100,
            'maxPlayersPerGame' => 100,
            'catalogMaxImageResolution' => CuratedMedia::DEFAULT_MAX_RESOLUTION,
            'googlePlayUrl' => '',
            'appleAppStoreUrl' => '',
            'androidPackageName' => 'party.ultimatebingo.caller',
            'castAppId' => '',
        ];
    }

    /**
     * @return array<string, array{value: ?string, is_secret: bool}>
     */
    private static function loadRaw(PDO $pdo): array
    {
        $rows = $pdo->query('SELECT setting_key, setting_value, is_secret FROM site_settings')->fetchAll();
        $map = [];
        foreach ($rows as $r) {
            $k = (string)$r['setting_key'];
            $map[$k] = [
                'value' => $r['setting_value'] !== null ? (string)$r['setting_value'] : null,
                'is_secret' => !empty($r['is_secret']),
            ];
        }
        return $map;
    }

    private static function upsert(PDO $pdo, string $key, ?string $value, bool $isSecret = false): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES (:k, :v, :s)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), is_secret = VALUES(is_secret)'
        );
        $stmt->execute([
            ':k' => $key,
            ':v' => $value,
            ':s' => $isSecret ? 1 : 0,
        ]);
    }

    private static function sanitizeHex(mixed $val, string $fallback): string
    {
        $s = is_string($val) ? trim($val) : '';
        return preg_match('/^#[0-9a-fA-F]{6}$/', $s) ? strtolower($s) : $fallback;
    }

    private static function sanitizeUrl(mixed $val, int $maxLen = 300): string
    {
        $s = trim((string)($val ?? ''));
        if ($s === '') {
            return '';
        }
        if (strlen($s) > $maxLen) {
            $s = substr($s, 0, $maxLen);
        }
        if (!preg_match('/^https?:\/\//i', $s)) {
            return '';
        }
        return $s;
    }

    private static function sanitizeBool(mixed $raw, bool $fallback): bool
    {
        if ($raw === null) {
            return $fallback;
        }
        if (is_bool($raw)) {
            return $raw;
        }
        if (is_numeric($raw)) {
            return ((int)$raw) !== 0;
        }
        $s = strtolower(trim((string)$raw));
        if (in_array($s, ['1', 'true', 'yes', 'on'], true)) {
            return true;
        }
        if (in_array($s, ['0', 'false', 'no', 'off'], true)) {
            return false;
        }
        return $fallback;
    }

    /**
     * @param array<string, array{value: ?string, is_secret: bool}> $raw
     * @return array<string, mixed>
     */
    private static function hydrate(array $raw): array
    {
        $d = self::defaults();
        $str = static fn (string $k, string $fb): string => array_key_exists($k, $raw) && $raw[$k]['value'] !== null ? $raw[$k]['value'] : $fb;
        $int = static fn (string $k, int $fb): int => array_key_exists($k, $raw) && $raw[$k]['value'] !== null && is_numeric($raw[$k]['value']) ? (int)$raw[$k]['value'] : $fb;
        $bool = static fn (string $k, bool $fb): bool => array_key_exists($k, $raw) ? self::sanitizeBool($raw[$k]['value'], $fb) : $fb;

        $colors = self::DEFAULT_COLORS;
        if (isset($raw['colors']['value']) && is_string($raw['colors']['value'])) {
            $decoded = json_decode($raw['colors']['value'], true);
            if (is_array($decoded)) {
                foreach (self::DEFAULT_COLORS as $ck => $cv) {
                    $colors[$ck] = self::sanitizeHex($decoded[$ck] ?? null, $cv);
                }
            }
        }

        $themePreset = $str('themePreset', $d['themePreset']);
        if (!isset(self::THEME_PRESETS[$themePreset]) && $themePreset !== 'custom') {
            $themePreset = 'midnight';
        }

        return [
            'siteName' => $str('siteName', $d['siteName']),
            'tagline' => $str('tagline', $d['tagline']),
            'primaryDomain' => $str('primaryDomain', $d['primaryDomain']),
            'logoUrl' => $str('logoUrl', $d['logoUrl']),
            'faviconUrl' => $str('faviconUrl', $d['faviconUrl']),
            'themePreset' => $themePreset,
            'colors' => $colors,

            'emailProvider' => $str('emailProvider', $d['emailProvider']),
            'emailHost' => $str('emailHost', $d['emailHost']),
            'emailPort' => $int('emailPort', $d['emailPort']),
            'emailEncryption' => $str('emailEncryption', $d['emailEncryption']),
            'emailFromName' => $str('emailFromName', $d['emailFromName']),
            'emailFromAddress' => $str('emailFromAddress', $d['emailFromAddress']),
            'emailUsername' => $str('emailUsername', $d['emailUsername']),

            'stripeMode' => $str('stripeMode', $d['stripeMode']),
            'stripePublishableKey' => $str('stripePublishableKey', $d['stripePublishableKey']),
            'stripeTestPublishableKey' => $str('stripeTestPublishableKey', $d['stripeTestPublishableKey']),
            'stripeLivePublishableKey' => $str('stripeLivePublishableKey', $d['stripeLivePublishableKey']),
            'minCardPriceCents' => $int('minCardPriceCents', $d['minCardPriceCents']),
            'priceIncrementCents' => $int('priceIncrementCents', $d['priceIncrementCents']),

            'allowPublicSignups' => $bool('allowPublicSignups', $d['allowPublicSignups']),
            'requireEmailConfirmation' => $bool('requireEmailConfirmation', $d['requireEmailConfirmation']),
            'maxLibrariesPerUser' => max(1, $int('maxLibrariesPerUser', $d['maxLibrariesPerUser'])),
            'maxItemsPerLibrary' => max(1, $int('maxItemsPerLibrary', $d['maxItemsPerLibrary'])),
            'maxPlayersPerGame' => max(1, $int('maxPlayersPerGame', $d['maxPlayersPerGame'])),
            'catalogMaxImageResolution' => CuratedMedia::normalizeMaxResolution(
                array_key_exists('catalogMaxImageResolution', $raw) ? $raw['catalogMaxImageResolution']['value'] : null
            ),
            'googlePlayUrl' => $str('googlePlayUrl', $d['googlePlayUrl']),
            'appleAppStoreUrl' => $str('appleAppStoreUrl', $d['appleAppStoreUrl']),
            'androidPackageName' => $str('androidPackageName', $d['androidPackageName']),
            'castAppId' => $str('cast_app_id', $d['castAppId']),
        ];
    }

    /**
     * Returns base (tier-agnostic) library, item, and player limits configured by Admin.
     *
     * @return array{maxLibrariesPerUser: int, maxItemsPerLibrary: int, maxPlayersPerGame: int}
     */
    public static function getBaseLimits(PDO $pdo): array
    {
        try {
            $raw = self::loadRaw($pdo);
            $h = self::hydrate($raw);
            return [
                'maxLibrariesPerUser' => max(1, (int)($h['maxLibrariesPerUser'] ?? 10)),
                'maxItemsPerLibrary' => max(1, (int)($h['maxItemsPerLibrary'] ?? 100)),
                'maxPlayersPerGame' => max(1, (int)($h['maxPlayersPerGame'] ?? 100)),
            ];
        } catch (\Throwable $e) {
            return [
                'maxLibrariesPerUser' => 10,
                'maxItemsPerLibrary' => 100,
                'maxPlayersPerGame' => 100,
            ];
        }
    }

    /**
     * Returns the configured max longest-edge resolution (px) for uploaded catalog images.
     * 0 means no limit (keep original dimensions).
     */
    public static function getCatalogMaxImageResolution(PDO $pdo): int
    {
        try {
            $stmt = $pdo->prepare('SELECT setting_value FROM site_settings WHERE setting_key = :k LIMIT 1');
            $stmt->execute([':k' => 'catalogMaxImageResolution']);
            $row = $stmt->fetch();
            if ($row !== false && $row['setting_value'] !== null) {
                return CuratedMedia::normalizeMaxResolution($row['setting_value']);
            }
        } catch (\Throwable $e) {
            // Fall through to default
        }
        return CuratedMedia::DEFAULT_MAX_RESOLUTION;
    }

    /**
     * Returns the effective Google Cast Receiver App ID:
     * site_settings.cast_app_id if non-blank, otherwise config cast_app_id or built-in default.
     */
    public static function getEffectiveCastAppId(PDO $pdo): string
    {
        $stmt = $pdo->prepare('SELECT setting_value FROM site_settings WHERE setting_key = :k LIMIT 1');
        $stmt->execute([':k' => 'cast_app_id']);
        $row = $stmt->fetch();
        $val = ($row !== false && $row['setting_value'] !== null) ? trim((string)$row['setting_value']) : '';
        if ($val !== '') {
            return $val;
        }
        return trim((string)Config::get('cast_app_id', ''));
    }

    /**
     * Returns the effective Google OAuth 2.0 Web Client ID:
     * site_settings.google_client_id if non-blank, otherwise config google_client_id.
     */
    public static function getEffectiveGoogleClientId(PDO $pdo): string
    {
        try {
            $stmt = $pdo->prepare('SELECT setting_value FROM site_settings WHERE setting_key = :k LIMIT 1');
            $stmt->execute([':k' => 'google_client_id']);
            $row = $stmt->fetch();
            $val = ($row !== false && $row['setting_value'] !== null) ? trim((string)$row['setting_value']) : '';
            if ($val !== '') {
                return $val;
            }
        } catch (\Throwable $e) {
            // Fall through to config file
        }
        return trim((string)Config::get('google_client_id', ''));
    }

    /**
     * Public endpoint payload — NO secrets.
     *
     * @return array<string, mixed>
     */
    public static function getPublicBranding(PDO $pdo): array
    {
        $h = self::hydrate(self::loadRaw($pdo));
        return [
            'siteName' => $h['siteName'],
            'tagline' => $h['tagline'],
            'primaryDomain' => $h['primaryDomain'],
            'logoUrl' => $h['logoUrl'],
            'faviconUrl' => $h['faviconUrl'],
            'themePreset' => $h['themePreset'],
            'colors' => $h['colors'],
            'googlePlayUrl' => $h['googlePlayUrl'],
            'appleAppStoreUrl' => $h['appleAppStoreUrl'],
            'androidPackageName' => $h['androidPackageName'],
            'googleClientId' => self::getEffectiveGoogleClientId($pdo),
            'allowPublicSignups' => $h['allowPublicSignups'],
            'requireEmailConfirmation' => $h['requireEmailConfirmation'],
            'defaultMaxCards' => Constants::DEFAULT_MAX_CARDS_PER_PLAYER,
            'playerNameMaxLength' => Constants::PLAYER_NAME_MAX_LENGTH,
            'sessionExpiryHours' => Constants::SESSION_EXPIRY_HOURS,
            'minCardPriceCents' => $h['minCardPriceCents'],
            'priceIncrementCents' => $h['priceIncrementCents'],
            'proTiersEnabled' => Auth::proTiersEnabled(),
        ];
    }

    /**
     * Internal server-only helper returning decrypted email gateway config.
     * NEVER return this array directly in any HTTP response!
     *
     * @return array<string, mixed>
     */
    public static function getDecryptedEmailConfig(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $encPass = $raw['emailPassword']['value'] ?? '';
        $plainPass = ($encPass !== '' && $encPass !== null) ? (Crypto::decrypt($encPass) ?? '') : '';
        return [
            'emailProvider' => $h['emailProvider'],
            'emailHost' => $h['emailHost'],
            'emailPort' => $h['emailPort'],
            'emailEncryption' => $h['emailEncryption'],
            'emailFromName' => $h['emailFromName'],
            'emailFromAddress' => $h['emailFromAddress'],
            'emailUsername' => $h['emailUsername'],
            'emailPassword' => $plainPass,
            'primaryDomain' => $h['primaryDomain'],
            'siteName' => $h['siteName'],
        ];
    }

    /**
     * Resolves publishableKey, decrypted secretKey, and decrypted webhookSecret
     * for the given Stripe mode ('test' or 'live'), falling back to legacy single-set
     * keys only when they match that mode.
     *
     * @param array<string, array{value: ?string, is_secret: bool}> $raw
     * @param array<string, mixed> $hydrated
     * @return array{publishableKey: string, secretKey: string, webhookSecret: string}
     */
    private static function resolveStripeModeConfig(array $raw, array $hydrated, string $mode): array
    {
        $mode = ($mode === 'live') ? 'live' : 'test';
        $pkKey = $mode === 'live' ? 'stripeLivePublishableKey' : 'stripeTestPublishableKey';
        $skKey = $mode === 'live' ? 'stripeLiveSecretKey' : 'stripeTestSecretKey';
        $whKey = $mode === 'live' ? 'stripeLiveWebhookSecret' : 'stripeTestWebhookSecret';

        $decrypt = static function (string $k) use ($raw): string {
            $enc = $raw[$k]['value'] ?? '';
            return ($enc !== '' && $enc !== null) ? (Crypto::decrypt($enc) ?? '') : '';
        };

        $pk = trim((string)($hydrated[$pkKey] ?? ''));
        $sk = trim($decrypt($skKey));
        $wh = trim($decrypt($whKey));

        $legacyPk = trim((string)($hydrated['stripePublishableKey'] ?? ''));
        $legacySk = trim($decrypt('stripeSecretKey'));
        $legacyWh = trim($decrypt('stripeWebhookSecret'));

        if ($pk === '' && $legacyPk !== '') {
            $legacyPkMode = str_starts_with($legacyPk, 'pk_live_') ? 'live' : 'test';
            if ($legacyPkMode === $mode) {
                $pk = $legacyPk;
            }
        }

        if ($sk === '' && $legacySk !== '') {
            $legacySkMode = (str_starts_with($legacySk, 'sk_live_') || str_starts_with($legacySk, 'rk_live_')) ? 'live' : 'test';
            if ($legacySkMode === $mode) {
                $sk = $legacySk;
            }
        }

        if ($wh === '' && $legacyWh !== '') {
            if ($legacySk !== '') {
                $legacyWhMode = (str_starts_with($legacySk, 'sk_live_') || str_starts_with($legacySk, 'rk_live_')) ? 'live' : 'test';
            } elseif ($legacyPk !== '') {
                $legacyWhMode = str_starts_with($legacyPk, 'pk_live_') ? 'live' : 'test';
            } else {
                $legacyWhMode = (($hydrated['stripeMode'] ?? 'test') === 'live') ? 'live' : 'test';
            }
            if ($legacyWhMode === $mode) {
                $wh = $legacyWh;
            }
        }

        return [
            'publishableKey' => $pk,
            'secretKey' => $sk,
            'webhookSecret' => $wh,
        ];
    }

    /**
     * Internal server-only helper returning decrypted Stripe gateway config.
     * NEVER return this array directly in any HTTP response!
     *
     * @return array<string, mixed>
     */
    public static function getDecryptedStripeConfig(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $mode = ($h['stripeMode'] === 'live') ? 'live' : 'test';
        $resolved = self::resolveStripeModeConfig($raw, $h, $mode);
        return [
            'stripeMode' => $mode,
            'stripePublishableKey' => $resolved['publishableKey'],
            'stripeSecretKey' => $resolved['secretKey'],
            'stripeWebhookSecret' => $resolved['webhookSecret'],
            'minCardPriceCents' => $h['minCardPriceCents'],
            'priceIncrementCents' => $h['priceIncrementCents'],
            'primaryDomain' => $h['primaryDomain'],
            'siteName' => $h['siteName'],
        ];
    }

    /**
     * Admin endpoint payload — all non-secret settings + boolean secret flags.
     * Never returns plaintext secret values.
     *
     * @return array<string, mixed>
     */
    public static function getAdminSettings(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $mode = ($h['stripeMode'] === 'live') ? 'live' : 'test';
        $testCfg = self::resolveStripeModeConfig($raw, $h, 'test');
        $liveCfg = self::resolveStripeModeConfig($raw, $h, 'live');
        $activeCfg = $mode === 'live' ? $liveCfg : $testCfg;

        $h['stripeMode'] = $mode;
        $h['stripeTestPublishableKey'] = $testCfg['publishableKey'];
        $h['stripeLivePublishableKey'] = $liveCfg['publishableKey'];
        $h['stripeTestSecretKeyConfigured'] = $testCfg['secretKey'] !== '';
        $h['stripeTestWebhookSecretConfigured'] = $testCfg['webhookSecret'] !== '';
        $h['stripeLiveSecretKeyConfigured'] = $liveCfg['secretKey'] !== '';
        $h['stripeLiveWebhookSecretConfigured'] = $liveCfg['webhookSecret'] !== '';
        $h['stripePublishableKey'] = $activeCfg['publishableKey'];
        $h['stripeSecretKeyConfigured'] = $activeCfg['secretKey'] !== '';
        $h['stripeWebhookSecretConfigured'] = $activeCfg['webhookSecret'] !== '';
        $h['defaultMaxCards'] = Constants::DEFAULT_MAX_CARDS_PER_PLAYER;
        $h['playerNameMaxLength'] = Constants::PLAYER_NAME_MAX_LENGTH;
        $h['sessionExpiryHours'] = Constants::SESSION_EXPIRY_HOURS;
        $h['encryptionKeyConfigured'] = Crypto::hasEncryptionKey();
        $h['emailPasswordConfigured'] = !empty($raw['emailPassword']['value']);
        $h['emailConfigured'] = Mailer::isConfigured($pdo);
        $h['stripeConfigured'] = ($activeCfg['publishableKey'] !== '' && $activeCfg['secretKey'] !== '');
        $h['proTiersEnabled'] = Auth::proTiersEnabled();
        return $h;
    }

    /**
     * Validates and persists site settings. Secrets are encrypted with AES-256-GCM.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveAdminSettings(PDO $pdo, array $body): array
    {
        // Route legacy single-set Stripe fields to the target mode when mode-specific fields are omitted
        $hasLegacyStripe = array_key_exists('stripePublishableKey', $body)
            || array_key_exists('stripeSecretKey', $body)
            || array_key_exists('stripeWebhookSecret', $body);
        if ($hasLegacyStripe) {
            if (array_key_exists('stripeMode', $body)) {
                $targetMode = strtolower(trim((string)$body['stripeMode'])) === 'live' ? 'live' : 'test';
            } else {
                $curRaw = self::loadRaw($pdo);
                $curMode = strtolower(trim((string)($curRaw['stripeMode']['value'] ?? 'test')));
                $targetMode = $curMode === 'live' ? 'live' : 'test';
            }
            $pkField = $targetMode === 'live' ? 'stripeLivePublishableKey' : 'stripeTestPublishableKey';
            $skField = $targetMode === 'live' ? 'stripeLiveSecretKey' : 'stripeTestSecretKey';
            $whField = $targetMode === 'live' ? 'stripeLiveWebhookSecret' : 'stripeTestWebhookSecret';

            if (array_key_exists('stripePublishableKey', $body) && !array_key_exists($pkField, $body)) {
                $body[$pkField] = $body['stripePublishableKey'];
            }
            if (array_key_exists('stripeSecretKey', $body) && !array_key_exists($skField, $body)) {
                $body[$skField] = $body['stripeSecretKey'];
            }
            if (array_key_exists('stripeWebhookSecret', $body) && !array_key_exists($whField, $body)) {
                $body[$whField] = $body['stripeWebhookSecret'];
            }
            unset($body['stripePublishableKey'], $body['stripeSecretKey'], $body['stripeWebhookSecret']);
        }

        // Prefix mismatch guardrails for Test (Sandbox) vs Live (Production) Stripe keys
        $testPkCheck = array_key_exists('stripeTestPublishableKey', $body) ? trim((string)$body['stripeTestPublishableKey']) : '';
        $testSkCheck = isset($body['stripeTestSecretKey']) && is_string($body['stripeTestSecretKey']) ? trim($body['stripeTestSecretKey']) : '';
        if (
            ($testPkCheck !== '' && str_starts_with($testPkCheck, 'pk_live_'))
            || ($testSkCheck !== '' && (str_starts_with($testSkCheck, 'sk_live_') || str_starts_with($testSkCheck, 'rk_live_')))
        ) {
            throw new \InvalidArgumentException('Cannot save a Live Stripe key in Test (Sandbox) mode.');
        }

        $livePkCheck = array_key_exists('stripeLivePublishableKey', $body) ? trim((string)$body['stripeLivePublishableKey']) : '';
        $liveSkCheck = isset($body['stripeLiveSecretKey']) && is_string($body['stripeLiveSecretKey']) ? trim($body['stripeLiveSecretKey']) : '';
        if (
            ($livePkCheck !== '' && str_starts_with($livePkCheck, 'pk_test_'))
            || ($liveSkCheck !== '' && (str_starts_with($liveSkCheck, 'sk_test_') || str_starts_with($liveSkCheck, 'rk_test_')))
        ) {
            throw new \InvalidArgumentException('Cannot save a Test Stripe key in Live mode.');
        }

        // Check if any secret is being set before doing any DB writes
        foreach (self::SECRET_KEYS as $sk) {
            if (isset($body[$sk]) && is_string($body[$sk]) && trim($body[$sk]) !== '') {
                if (!Crypto::hasEncryptionKey()) {
                    Http::json(400, [
                        'ok' => false,
                        'error' => 'Set app_encryption_key in config.php before saving secret credentials.',
                    ]);
                }
            }
        }

        $pdo->beginTransaction();
        try {
            if (array_key_exists('siteName', $body)) {
                $v = mb_substr(trim((string)$body['siteName']), 0, 80);
                if ($v === '') {
                    $v = 'Ultimate Bingo Party';
                }
                self::upsert($pdo, 'siteName', $v, false);
            }
            if (array_key_exists('tagline', $body)) {
                self::upsert($pdo, 'tagline', mb_substr(trim((string)$body['tagline']), 0, 120), false);
            }
            if (array_key_exists('primaryDomain', $body)) {
                $dom = trim((string)$body['primaryDomain']);
                $dom = preg_replace('/^https?:\/\//i', '', $dom) ?? $dom;
                $dom = rtrim($dom, '/');
                self::upsert($pdo, 'primaryDomain', mb_substr($dom, 0, 160), false);
            }
            if (array_key_exists('logoUrl', $body)) {
                $lu = trim((string)$body['logoUrl']);
                if ($lu === '' || preg_match('/^(assets\/branding\/[A-Za-z0-9._-]+\??[A-Za-z0-9=&_-]*|https?:\/\/)/i', $lu)) {
                    self::upsert($pdo, 'logoUrl', mb_substr($lu, 0, 300), false);
                }
            }
            if (!empty($body['clearFavicon'])) {
                self::upsert($pdo, 'faviconUrl', '', false);
            } elseif (array_key_exists('faviconUrl', $body)) {
                $fu = trim((string)$body['faviconUrl']);
                if ($fu === '' || preg_match('/^(assets\/branding\/[A-Za-z0-9._-]+\??[A-Za-z0-9=&_-]*|https?:\/\/)/i', $fu)) {
                    self::upsert($pdo, 'faviconUrl', mb_substr($fu, 0, 300), false);
                }
            }
            if (array_key_exists('themePreset', $body)) {
                $tp = strtolower(trim((string)$body['themePreset']));
                if (!isset(self::THEME_PRESETS[$tp]) && $tp !== 'custom') {
                    $tp = 'midnight';
                }
                self::upsert($pdo, 'themePreset', $tp, false);
            }
            if (isset($body['colors']) && is_array($body['colors'])) {
                $cleanColors = [];
                foreach (self::DEFAULT_COLORS as $ck => $cv) {
                    $cleanColors[$ck] = self::sanitizeHex($body['colors'][$ck] ?? null, $cv);
                }
                self::upsert($pdo, 'colors', json_encode($cleanColors, JSON_UNESCAPED_SLASHES), false);
            }

            // Email Gateway
            if (array_key_exists('emailProvider', $body)) {
                $ep = strtolower(trim((string)$body['emailProvider']));
                if (!in_array($ep, ['smtp', 'sendgrid', 'mailgun', 'postmark'], true)) {
                    $ep = 'smtp';
                }
                self::upsert($pdo, 'emailProvider', $ep, false);
            }
            if (array_key_exists('emailHost', $body)) {
                self::upsert($pdo, 'emailHost', mb_substr(trim((string)$body['emailHost']), 0, 180), false);
            }
            if (array_key_exists('emailPort', $body)) {
                $port = max(1, min(65535, (int)$body['emailPort']));
                self::upsert($pdo, 'emailPort', (string)$port, false);
            }
            if (array_key_exists('emailEncryption', $body)) {
                $enc = strtolower(trim((string)$body['emailEncryption']));
                if (!in_array($enc, ['tls', 'ssl', 'none'], true)) {
                    $enc = 'tls';
                }
                self::upsert($pdo, 'emailEncryption', $enc, false);
            }
            if (array_key_exists('emailFromName', $body)) {
                self::upsert($pdo, 'emailFromName', mb_substr(trim((string)$body['emailFromName']), 0, 100), false);
            }
            if (array_key_exists('emailFromAddress', $body)) {
                $fa = trim((string)$body['emailFromAddress']);
                if ($fa !== '' && !filter_var($fa, FILTER_VALIDATE_EMAIL)) {
                    $pdo->rollBack();
                    Http::json(400, ['ok' => false, 'error' => 'Invalid From Email address.']);
                }
                self::upsert($pdo, 'emailFromAddress', mb_substr($fa, 0, 200), false);
            }
            if (array_key_exists('emailUsername', $body)) {
                self::upsert($pdo, 'emailUsername', mb_substr(trim((string)$body['emailUsername']), 0, 180), false);
            }

            // Owner Stripe Gateway
            if (array_key_exists('stripeMode', $body)) {
                $sm = strtolower(trim((string)$body['stripeMode']));
                if (!in_array($sm, ['test', 'live'], true)) {
                    $sm = 'test';
                }
                self::upsert($pdo, 'stripeMode', $sm, false);
            }
            if (array_key_exists('stripeTestPublishableKey', $body)) {
                self::upsert($pdo, 'stripeTestPublishableKey', mb_substr(trim((string)$body['stripeTestPublishableKey']), 0, 255), false);
            }
            if (array_key_exists('stripeLivePublishableKey', $body)) {
                self::upsert($pdo, 'stripeLivePublishableKey', mb_substr(trim((string)$body['stripeLivePublishableKey']), 0, 255), false);
            }
            if (array_key_exists('minCardPriceCents', $body)) {
                $mc = max(50, min(50000, (int)$body['minCardPriceCents']));
                self::upsert($pdo, 'minCardPriceCents', (string)$mc, false);
            }
            if (array_key_exists('priceIncrementCents', $body)) {
                $pi = max(1, min(1000, (int)$body['priceIncrementCents']));
                self::upsert($pdo, 'priceIncrementCents', (string)$pi, false);
            }

            // Platform Defaults & Companion App Links
            if (array_key_exists('allowPublicSignups', $body)) {
                self::upsert($pdo, 'allowPublicSignups', self::sanitizeBool($body['allowPublicSignups'], true) ? '1' : '0', false);
            }
            if (array_key_exists('requireEmailConfirmation', $body)) {
                self::upsert($pdo, 'requireEmailConfirmation', self::sanitizeBool($body['requireEmailConfirmation'], false) ? '1' : '0', false);
            }
            if (array_key_exists('maxLibrariesPerUser', $body)) {
                $ml = max(1, min(10000, (int)$body['maxLibrariesPerUser']));
                self::upsert($pdo, 'maxLibrariesPerUser', (string)$ml, false);
            }
            if (array_key_exists('maxItemsPerLibrary', $body)) {
                $mi = max(1, min(500, (int)$body['maxItemsPerLibrary']));
                self::upsert($pdo, 'maxItemsPerLibrary', (string)$mi, false);
            }
            if (array_key_exists('maxPlayersPerGame', $body)) {
                $mp = max(1, min(10000, (int)$body['maxPlayersPerGame']));
                self::upsert($pdo, 'maxPlayersPerGame', (string)$mp, false);
            }
            if (array_key_exists('catalogMaxImageResolution', $body)) {
                $maxRes = CuratedMedia::normalizeMaxResolution($body['catalogMaxImageResolution']);
                self::upsert($pdo, 'catalogMaxImageResolution', (string)$maxRes, false);
            }
            if (array_key_exists('googlePlayUrl', $body)) {
                self::upsert($pdo, 'googlePlayUrl', self::sanitizeUrl($body['googlePlayUrl']), false);
            }
            if (array_key_exists('appleAppStoreUrl', $body)) {
                self::upsert($pdo, 'appleAppStoreUrl', self::sanitizeUrl($body['appleAppStoreUrl']), false);
            }
            if (array_key_exists('androidPackageName', $body)) {
                $pkg = trim((string)$body['androidPackageName']);
                if ($pkg === '' || !preg_match('/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/', $pkg)) {
                    $pkg = 'party.ultimatebingo.caller';
                }
                self::upsert($pdo, 'androidPackageName', mb_substr($pkg, 0, 120), false);
            }
            if (array_key_exists('castAppId', $body)) {
                $cleanCastId = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)$body['castAppId']) ?? '');
                $cleanCastId = substr($cleanCastId, 0, 16);
                self::upsert($pdo, 'cast_app_id', $cleanCastId, false);
            }

            // Encrypted secrets (only overwrite when non-empty string provided, or explicitly cleared via clear<Key>)
            foreach (self::SECRET_KEYS as $sk) {
                $clearFlag = 'clear' . ucfirst($sk);
                if (!empty($body[$clearFlag])) {
                    self::upsert($pdo, $sk, '', true);
                    continue;
                }
                if (isset($body[$sk]) && is_string($body[$sk])) {
                    $trimmed = trim($body[$sk]);
                    if ($trimmed !== '') {
                        self::upsert($pdo, $sk, Crypto::encrypt($trimmed), true);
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

        return self::getAdminSettings($pdo);
    }

    private static function ensureBrandingHtaccess(string $dir): void
    {
        $hta = $dir . DIRECTORY_SEPARATOR . '.htaccess';
        if (!is_file($hta)) {
            $rules = implode("\n", [
                'Options -Indexes -ExecCGI',
                '<IfModule mod_php.c>',
                '  php_flag engine off',
                '</IfModule>',
                '<FilesMatch "\.(?i:php|phtml|phar|cgi|pl|py|sh|exe|html|htm|svg|js)$">',
                '  Require all denied',
                '</FilesMatch>',
                '',
            ]);
            @file_put_contents($hta, $rules);
        }
    }

    /**
     * Uploads and validates a branding logo (PNG/JPG/WEBP <= 2 MB).
     *
     * @param array<string, mixed> $file
     * @return array{ok: true, logoUrl: string}
     */
    public static function uploadBrandingLogo(PDO $pdo, array $file): array
    {
        if (empty($file) || !isset($file['tmp_name']) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Http::json(400, ['ok' => false, 'error' => 'Please select a valid image file to upload.']);
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > self::MAX_LOGO_BYTES) {
            Http::json(400, ['ok' => false, 'error' => 'Logo image must be 2 MB or smaller.']);
        }
        $tmp = (string)$file['tmp_name'];
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = (string)$finfo->file($tmp);
        if (!isset(self::ALLOWED_LOGO_MIME[$mime])) {
            Http::json(400, ['ok' => false, 'error' => 'Only PNG, JPG, and WEBP logo images are supported.']);
        }
        $ext = self::ALLOWED_LOGO_MIME[$mime];

        $dir = CuratedMedia::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'branding';
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create assets/branding directory.']);
        }
        self::ensureBrandingHtaccess($dir);

        // Remove older site-logo.* variants so only one logo file exists
        foreach (['png', 'jpg', 'webp'] as $oldExt) {
            $oldPath = $dir . DIRECTORY_SEPARATOR . 'site-logo.' . $oldExt;
            if (is_file($oldPath)) {
                @unlink($oldPath);
            }
        }

        $target = $dir . DIRECTORY_SEPARATOR . 'site-logo.' . $ext;
        if (!@move_uploaded_file($tmp, $target)) {
            if (!@copy($tmp, $target)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to store uploaded logo image.']);
            }
        }
        @chmod($target, 0644);

        $logoUrl = 'assets/branding/site-logo.' . $ext . '?t=' . time();
        self::upsert($pdo, 'logoUrl', $logoUrl, false);

        return ['ok' => true, 'logoUrl' => $logoUrl];
    }

    /**
     * Uploads and validates a site favicon (ICO/PNG/WEBP <= 512 KB).
     *
     * @param array<string, mixed> $file
     * @return array{ok: true, faviconUrl: string}
     */
    public static function uploadBrandingFavicon(PDO $pdo, array $file): array
    {
        if (empty($file) || !isset($file['tmp_name']) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Http::json(400, ['ok' => false, 'error' => 'Please select a valid favicon file to upload.']);
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > self::MAX_FAVICON_BYTES) {
            Http::json(400, ['ok' => false, 'error' => 'Favicon file must be 512 KB or smaller.']);
        }
        $tmp = (string)$file['tmp_name'];
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = (string)$finfo->file($tmp);
        $origExt = strtolower((string)pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
        $ext = self::ALLOWED_FAVICON_MIME[$mime] ?? '';
        if ($ext === '' && $origExt === 'ico' && $mime === 'application/octet-stream') {
            $ext = 'ico';
        }
        if ($ext === '') {
            Http::json(400, ['ok' => false, 'error' => 'Only ICO, PNG, and WEBP favicons are supported.']);
        }

        $dir = CuratedMedia::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'branding';
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create assets/branding directory.']);
        }
        self::ensureBrandingHtaccess($dir);

        // Remove older favicon.* variants so only one favicon file exists
        foreach (['ico', 'png', 'webp', 'svg'] as $oldExt) {
            $oldPath = $dir . DIRECTORY_SEPARATOR . 'favicon.' . $oldExt;
            if (is_file($oldPath)) {
                @unlink($oldPath);
            }
        }

        $target = $dir . DIRECTORY_SEPARATOR . 'favicon.' . $ext;
        if (!@move_uploaded_file($tmp, $target)) {
            if (!@copy($tmp, $target)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to store uploaded favicon file.']);
            }
        }
        @chmod($target, 0644);

        $faviconUrl = 'assets/branding/favicon.' . $ext . '?t=' . time();
        self::upsert($pdo, 'faviconUrl', $faviconUrl, false);

        return ['ok' => true, 'faviconUrl' => $faviconUrl];
    }
}
