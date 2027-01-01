<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\AdminRepo;
use BingoStudio\Config;
use BingoStudio\Constants;
use BingoStudio\Crypto;
use BingoStudio\Database;
use BingoStudio\Http;
use BingoStudio\LibraryRepo;
use BingoStudio\SettingsRepo;
use PDO;
use PHPUnit\Framework\TestCase;
use ReflectionClass;

final class AdminAndInfraTest extends TestCase
{
    /** @var array<string, mixed> */
    private array $savedServer = [];
    /** @var array<string, mixed> */
    private array $savedGet = [];
    private string|false $savedConfigEnv = false;
    private string|false $savedHomeEnv = false;
    /** @var array<string, mixed>|null */
    private ?array $savedConfigCache = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->savedServer = $_SERVER;
        $this->savedGet = $_GET;
        $this->savedConfigEnv = getenv('BINGO_CONFIG_PATH');
        $this->savedHomeEnv = getenv('HOME');
        $this->savedConfigCache = $this->getConfigCache();

        TestHelper::resetDatabase();
    }

    protected function tearDown(): void
    {
        $_SERVER = $this->savedServer;
        $_GET = $this->savedGet;
        if ($this->savedConfigEnv === false) {
            putenv('BINGO_CONFIG_PATH');
        } else {
            putenv('BINGO_CONFIG_PATH=' . $this->savedConfigEnv);
        }
        if ($this->savedHomeEnv === false) {
            putenv('HOME');
        } else {
            putenv('HOME=' . $this->savedHomeEnv);
        }
        $this->setConfigCache($this->savedConfigCache);
        Http::$rawBodyOverride = null;
        Http::$throwOnJson = true;
        parent::tearDown();
    }

    /**
     * @return array<string, mixed>|null
     */
    private function getConfigCache(): ?array
    {
        $ref = new ReflectionClass(Config::class);
        $prop = $ref->getProperty('cache');
        $prop->setAccessible(true);
        /** @var array<string, mixed>|null $val */
        $val = $prop->getValue();
        return $val;
    }

    /**
     * @param array<string, mixed>|null $value
     */
    private function setConfigCache(?array $value): void
    {
        $ref = new ReflectionClass(Config::class);
        $prop = $ref->getProperty('cache');
        $prop->setAccessible(true);
        $prop->setValue(null, $value);
    }

    private function enableTestEncryptionKey(): string
    {
        $key = Crypto::generateKeyHex();
        $cfg = Config::load();
        $cfg['app_encryption_key'] = $key;
        $this->setConfigCache($cfg);
        return $key;
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function createLibraryForUser(int $userId, string $name = 'Lib One', array $overrides = []): int
    {
        $pdo = TestHelper::pdo();
        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $stmt->execute([':id' => $userId]);
        $row = $stmt->fetch();
        $user = [
            'id' => (int)$row['id'],
            'email' => (string)$row['email'],
            'username' => (string)$row['username'],
            'role' => (string)$row['role'],
            'plan' => (string)$row['plan'],
            'maxLibraries' => (int)$row['max_libraries'],
            'canSellCards' => !empty($row['can_sell_cards']),
        ];
        $payload = array_merge(TestHelper::sampleLibraryPayload($name, 30), $overrides);
        $saved = LibraryRepo::saveForUser($pdo, $user, $payload);
        return (int)$saved['id'];
    }

    private function createSession(
        int $hostUserId,
        int $libraryId,
        string $code = 'ABC',
        string $status = 'active',
        int $started = 1,
        string $expiresOffset = '+12 HOUR',
        array $drawnKeys = ['1', '2'],
        int $roundNumber = 1
    ): int {
        $pdo = TestHelper::pdo();
        $stmt = $pdo->prepare(
            "INSERT INTO game_sessions (code, host_user_id, library_id, started, round_number, drawn_keys_json, status, expires_at)
             VALUES (:code, :uid, :lid, :started, :round, :drawn, :status, DATE_ADD(UTC_TIMESTAMP(), INTERVAL {$expiresOffset}))"
        );
        $stmt->execute([
            ':code' => $code,
            ':uid' => $hostUserId,
            ':lid' => $libraryId,
            ':started' => $started,
            ':round' => $roundNumber,
            ':drawn' => json_encode($drawnKeys),
            ':status' => $status,
        ]);
        return (int)$pdo->lastInsertId();
    }

    private function createApiToken(int $userId, string $seed = 'tok1', ?string $revokedAt = null): int
    {
        $pdo = TestHelper::pdo();
        $stmt = $pdo->prepare(
            'INSERT INTO user_api_tokens (user_id, token_hash, device_name, revoked_at, expires_at)
             VALUES (:uid, :hash, :dev, :rev, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))'
        );
        $stmt->execute([
            ':uid' => $userId,
            ':hash' => hash('sha256', $seed),
            ':dev' => 'Test Device',
            ':rev' => $revokedAt,
        ]);
        return (int)$pdo->lastInsertId();
    }

    // -------------------------------------------------------------------------
    // Constants & Config
    // -------------------------------------------------------------------------

    public function testConstantsValues(): void
    {
        self::assertSame(1, Constants::DEFAULT_MAX_CARDS_PER_PLAYER);
        self::assertSame(15, Constants::PLAYER_NAME_MAX_LENGTH);
        self::assertSame(24, Constants::SESSION_EXPIRY_HOURS);
    }

    public function testConfigLoadAndGetDefaultsAndOverrides(): void
    {
        $cfg = Config::load();
        self::assertIsArray($cfg);
        self::assertSame($cfg, Config::load(), 'Config::load() should return cached array');
        self::assertSame('utf8mb4', Config::get('db_charset', 'latin1'));
        self::assertSame('fallback-val', Config::get('nonexistent_key_xyz', 'fallback-val'));
        self::assertNull(Config::get('nonexistent_key_xyz'));

        // Explicit BINGO_CONFIG_PATH env override
        $tmpFile = sys_get_temp_dir() . '/bingo_cfg_test_' . bin2hex(random_bytes(4)) . '.php';
        file_put_contents($tmpFile, "<?php return ['custom_flag' => 'yes', 'num' => 42];");
        try {
            $this->setConfigCache(null);
            putenv('BINGO_CONFIG_PATH=' . $tmpFile);
            unset($_SERVER['BINGO_CONFIG_PATH'], $_SERVER['REDIRECT_BINGO_CONFIG_PATH']);

            self::assertSame('yes', Config::get('custom_flag'));
            self::assertSame(42, Config::get('num'));

            // Override via $_SERVER['BINGO_CONFIG_PATH']
            $this->setConfigCache(null);
            putenv('BINGO_CONFIG_PATH');
            $_SERVER['BINGO_CONFIG_PATH'] = $tmpFile;
            self::assertSame('yes', Config::get('custom_flag'));

            // Override via $_SERVER['REDIRECT_BINGO_CONFIG_PATH']
            $this->setConfigCache(null);
            unset($_SERVER['BINGO_CONFIG_PATH']);
            $_SERVER['REDIRECT_BINGO_CONFIG_PATH'] = $tmpFile;
            self::assertSame(42, Config::get('num'));
        } finally {
            @unlink($tmpFile);
        }
    }

    public function testConfigLoadThrowsOnInvalidExplicitPath(): void
    {
        $this->setConfigCache(null);
        putenv('BINGO_CONFIG_PATH=' . sys_get_temp_dir() . '/does_not_exist_' . bin2hex(random_bytes(6)) . '.php');
        unset($_SERVER['BINGO_CONFIG_PATH'], $_SERVER['REDIRECT_BINGO_CONFIG_PATH']);

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessage('Configured BINGO_CONFIG_PATH file not found or unreadable.');
        Config::load();
    }

    public function testConfigLoadDiscoversSiblingAndStageSecrets(): void
    {
        $baseDir = sys_get_temp_dir() . '/bingo_cfg_tree_' . bin2hex(random_bytes(4));
        $docRoot = $baseDir . '/site/public_html';
        $prodSecrets = $baseDir . '/site/bingo-secrets';
        $stageSecrets = $baseDir . '/site/bingo-secrets-stage';

        mkdir($docRoot, 0777, true);
        mkdir($prodSecrets, 0777, true);
        mkdir($stageSecrets, 0777, true);
        file_put_contents($prodSecrets . '/config.php', "<?php return ['env' => 'prod'];");
        file_put_contents($stageSecrets . '/config.php', "<?php return ['env' => 'stage'];");

        try {
            putenv('BINGO_CONFIG_PATH');
            putenv('HOME');
            unset($_SERVER['BINGO_CONFIG_PATH'], $_SERVER['REDIRECT_BINGO_CONFIG_PATH']);
            $_SERVER['DOCUMENT_ROOT'] = $docRoot;

            // Regular host -> bingo-secrets/config.php
            $this->setConfigCache(null);
            $_SERVER['HTTP_HOST'] = 'ultimatebingo.party';
            self::assertSame('prod', Config::get('env'));

            // Stage host -> bingo-secrets-stage/config.php
            $this->setConfigCache(null);
            $_SERVER['HTTP_HOST'] = 'stage.ultimatebingo.party';
            self::assertSame('stage', Config::get('env'));

            // HOME lookup when DOCUMENT_ROOT has no sibling secrets
            $homeBase = $baseDir . '/home_only';
            mkdir($homeBase . '/bingo-secrets', 0777, true);
            file_put_contents($homeBase . '/bingo-secrets/config.php', "<?php return ['env' => 'home'];");
            $this->setConfigCache(null);
            $_SERVER['DOCUMENT_ROOT'] = $baseDir . '/empty_doc_root';
            mkdir($_SERVER['DOCUMENT_ROOT'], 0777, true);
            $_SERVER['HTTP_HOST'] = 'example.com';
            putenv('HOME=' . $homeBase);
            self::assertSame('home', Config::get('env'));
        } finally {
            @unlink($prodSecrets . '/config.php');
            @unlink($stageSecrets . '/config.php');
            @unlink($baseDir . '/home_only/bingo-secrets/config.php');
            @rmdir($baseDir . '/home_only/bingo-secrets');
            @rmdir($baseDir . '/home_only');
            @rmdir($baseDir . '/empty_doc_root');
            @rmdir($docRoot);
            @rmdir($prodSecrets);
            @rmdir($stageSecrets);
            @rmdir($baseDir . '/site');
            @rmdir($baseDir);
        }
    }

    // -------------------------------------------------------------------------
    // Http
    // -------------------------------------------------------------------------

    public function testHttpReadJsonBody(): void
    {
        Http::$rawBodyOverride = '{"name":"Bingo","count":3}';
        self::assertSame(['name' => 'Bingo', 'count' => 3], Http::readJsonBody());

        Http::$rawBodyOverride = '';
        self::assertSame([], Http::readJsonBody());

        // Exact maxBytes passes
        $exact = '{"a":"123"}';
        Http::$rawBodyOverride = $exact;
        self::assertSame(['a' => '123'], Http::readJsonBody(strlen($exact)));

        // Over maxBytes -> 413
        Http::$rawBodyOverride = '{"a":"123456"}';
        $res413 = TestHelper::captureHttp(static fn() => Http::readJsonBody(5));
        self::assertSame(413, $res413['status']);
        self::assertFalse($res413['payload']['ok']);

        // Invalid JSON -> 400
        Http::$rawBodyOverride = '{bad json';
        $res400 = TestHelper::captureHttp(static fn() => Http::readJsonBody());
        self::assertSame(400, $res400['status']);
        self::assertFalse($res400['payload']['ok']);

        // Valid JSON scalar (non-array) -> 400
        Http::$rawBodyOverride = '"just a string"';
        $resScalar = TestHelper::captureHttp(static fn() => Http::readJsonBody());
        self::assertSame(400, $resScalar['status']);
    }

    public function testHttpMethodAndIsHttps(): void
    {
        unset($_SERVER['REQUEST_METHOD']);
        self::assertSame('GET', Http::method());

        $_SERVER['REQUEST_METHOD'] = 'post';
        self::assertSame('POST', Http::method());

        unset($_SERVER['HTTPS'], $_SERVER['SERVER_PORT'], $_SERVER['HTTP_X_FORWARDED_PROTO']);
        self::assertFalse(Http::isHttps());

        $_SERVER['HTTPS'] = 'off';
        self::assertFalse(Http::isHttps());

        $_SERVER['HTTPS'] = 'on';
        self::assertTrue(Http::isHttps());

        unset($_SERVER['HTTPS']);
        $_SERVER['SERVER_PORT'] = 443;
        self::assertTrue(Http::isHttps());

        $_SERVER['SERVER_PORT'] = 80;
        self::assertFalse(Http::isHttps());

        $_SERVER['HTTP_X_FORWARDED_PROTO'] = 'https';
        self::assertTrue(Http::isHttps());
    }

    public function testHttpCookiePath(): void
    {
        $_SERVER['SCRIPT_NAME'] = '/bingo/api/v1/index.php';
        self::assertSame('/bingo/', Http::cookiePath());

        $_SERVER['SCRIPT_NAME'] = '/api/v1/index.php';
        self::assertSame('/', Http::cookiePath());

        $_SERVER['SCRIPT_NAME'] = '/sub/app/index.php';
        self::assertSame('/sub/app/', Http::cookiePath());

        $_SERVER['SCRIPT_NAME'] = '/index.php';
        self::assertSame('/', Http::cookiePath());

        $_SERVER['SCRIPT_NAME'] = '\\bingo\\api\\v1\\index.php';
        self::assertSame('/bingo/', Http::cookiePath());
    }

    public function testHttpHeadersAndAuthorizationAndClientIpHash(): void
    {
        unset($_SERVER['HTTP_AUTHORIZATION'], $_SERVER['REDIRECT_HTTP_AUTHORIZATION']);
        self::assertSame('', Http::authorizationHeader());

        $_SERVER['HTTP_AUTHORIZATION'] = '  Bearer abc123  ';
        self::assertSame('Bearer abc123', Http::authorizationHeader());

        unset($_SERVER['HTTP_AUTHORIZATION']);
        $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] = 'Bearer redirect456';
        self::assertSame('Bearer redirect456', Http::authorizationHeader());

        $_SERVER['HTTP_X_TEST_HEADER'] = '  hello-world  ';
        self::assertSame('hello-world', Http::header('X-Test-Header'));
        self::assertSame('', Http::header('X-Missing-Header'));

        $_SERVER['REMOTE_ADDR'] = '192.0.2.10';
        $secret = (string)Config::get('app_secret', 'bingo-studio-fallback');
        $hash1 = Http::clientIpHash();
        self::assertSame(hash_hmac('sha256', '192.0.2.10', $secret), $hash1);
        self::assertSame(64, strlen($hash1));

        $_SERVER['REMOTE_ADDR'] = '192.0.2.20';
        self::assertNotSame($hash1, Http::clientIpHash());

        unset($_SERVER['REMOTE_ADDR']);
        self::assertSame(hash_hmac('sha256', 'unknown', $secret), Http::clientIpHash());
    }

    public function testHttpRoutePath(): void
    {
        $_GET = ['route' => 'auth/me/'];
        self::assertSame('/auth/me', Http::routePath());

        $_GET = [];
        $_SERVER['PATH_INFO'] = '/admin/users';
        self::assertSame('/admin/users', Http::routePath());

        unset($_SERVER['PATH_INFO']);
        $_SERVER['SCRIPT_NAME'] = '/bingo/api/v1/index.php';
        $_SERVER['REQUEST_URI'] = '/bingo/api/v1/libraries/42?foo=bar';
        self::assertSame('/libraries/42', Http::routePath());

        $_SERVER['REQUEST_URI'] = '/bingo/api/v1/index.php';
        self::assertSame('/', Http::routePath());

        $_SERVER['SCRIPT_NAME'] = '/index.php';
        $_SERVER['REQUEST_URI'] = '/health';
        self::assertSame('/health', Http::routePath());
    }

    // -------------------------------------------------------------------------
    // Database
    // -------------------------------------------------------------------------

    public function testDatabaseSchemasAndIdempotency(): void
    {
        $pdo = TestHelper::pdo();

        // Calling ensureAllSchemas repeatedly should stay idempotent
        self::assertTrue(Database::ensureAllSchemas($pdo));

        // Reset static $schemaEnsured flag to verify fast-path lookup of schema_version = '17'
        $ref = new ReflectionClass(Database::class);
        $prop = $ref->getProperty('schemaEnsured');
        $prop->setAccessible(true);
        $prop->setValue(null, false);

        self::assertTrue(Database::ensureAllSchemas($pdo));
        $ver = $pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'schema_version' LIMIT 1")->fetchColumn();
        self::assertSame('17', $ver);

        // Verify individual schema methods are idempotent
        self::assertTrue(Database::ensureBaseSchema($pdo));
        self::assertTrue(Database::ensurePlanSchema($pdo));
        self::assertTrue(Database::ensureMilestone8Schema($pdo));
        self::assertTrue(Database::ensureAdminAndSettingsSchema($pdo));
        self::assertTrue(Database::ensureCatalogTiersSchema($pdo));
        self::assertTrue(Database::ensureTotpSchema($pdo));
        self::assertTrue(Database::ensureFreeSpaceToggleSchema($pdo));
        self::assertTrue(Database::ensureEmailTokensAndStripeOrdersSchema($pdo));
        self::assertTrue(Database::ensureAuthorizedCardSellersSchema($pdo));
        self::assertTrue(Database::ensureSessionSyncSchema($pdo));
        self::assertTrue(Database::ensureWebHandoffSchema($pdo));
        self::assertTrue(Database::ensureCallRevealSchema($pdo));
        self::assertTrue(Database::ensureGuestModeSchema($pdo));
        self::assertTrue(Database::ensureMarketingOptInSchema($pdo));
        self::assertTrue(Database::ensureGoogleAuthSchema($pdo));
        self::assertTrue(Database::ensurePerformanceIndexesSchema($pdo));
        self::assertTrue(Database::ensureCatalogAllowShuffleSchema($pdo));

        // Ensure schema_version is back to 17
        $verAfter = $pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'schema_version' LIMIT 1")->fetchColumn();
        self::assertSame('17', $verAfter);
    }

    public function testDatabasePerformanceIndexesSchemaColumnsAndIndexes(): void
    {
        $pdo = TestHelper::pdo();
        Database::ensurePerformanceIndexesSchema($pdo);

        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM library_paper_seeds')->fetchAll() as $c) {
            $cols[(string)$c['Field']] = $c;
        }
        self::assertArrayHasKey('owner_user_id', $cols);
        self::assertSame('NO', strtoupper((string)$cols['owner_user_id']['Null']));
        self::assertArrayHasKey('expired_at', $cols);
        self::assertSame('YES', strtoupper((string)$cols['expired_at']['Null']));

        $indexNames = static function (string $table) use ($pdo): array {
            $out = [];
            foreach ($pdo->query("SHOW INDEX FROM `{$table}`")->fetchAll() as $ix) {
                $out[(string)$ix['Key_name']] = true;
            }
            return array_keys($out);
        };

        $seedIdx = $indexNames('library_paper_seeds');
        self::assertContains('idx_paper_seeds_lib_id', $seedIdx);
        self::assertContains('idx_paper_seeds_owner_expired', $seedIdx);

        $gsIdx = $indexNames('game_sessions');
        self::assertContains('idx_game_sessions_status_expires_upd', $gsIdx);
        self::assertContains('idx_game_sessions_host_status_exp', $gsIdx);
        self::assertContains('idx_game_sessions_lib_status_exp', $gsIdx);

        $issIdx = $indexNames('session_issued_seeds');
        self::assertContains('idx_session_seeds_sess_source_round', $issIdx);
        self::assertContains('idx_session_seeds_sess_round_source', $issIdx);

        $libIdx = $indexNames('libraries');
        self::assertContains('idx_libraries_source_pack_owner', $libIdx);
    }

    // -------------------------------------------------------------------------
    // SettingsRepo
    // -------------------------------------------------------------------------

    public function testSettingsRepoDefaultsAndPublicBranding(): void
    {
        $pdo = TestHelper::pdo();
        $_SERVER['HTTP_HOST'] = 'party.example.com:8443';

        $limits = SettingsRepo::getBaseLimits($pdo);
        self::assertSame([
            'maxLibrariesPerUser' => 10,
            'maxItemsPerLibrary' => 100,
            'maxPlayersPerGame' => 100,
        ], $limits);

        $pub = SettingsRepo::getPublicBranding($pdo);
        self::assertSame('Ultimate Bingo Party', $pub['siteName']);
        self::assertSame('Custom Bingo Studio', $pub['tagline']);
        self::assertSame('party.example.com', $pub['primaryDomain']);
        self::assertSame('midnight', $pub['themePreset']);
        self::assertSame(SettingsRepo::DEFAULT_COLORS, $pub['colors']);
        self::assertTrue($pub['allowPublicSignups']);
        self::assertFalse($pub['requireEmailConfirmation']);
        self::assertSame(Constants::DEFAULT_MAX_CARDS_PER_PLAYER, $pub['defaultMaxCards']);
        self::assertSame(Constants::PLAYER_NAME_MAX_LENGTH, $pub['playerNameMaxLength']);
        self::assertSame(Constants::SESSION_EXPIRY_HOURS, $pub['sessionExpiryHours']);
        self::assertArrayNotHasKey('emailPassword', $pub);
        self::assertArrayNotHasKey('stripeSecretKey', $pub);
    }

    public function testSettingsRepoSaveBrandingLimitsSmtpAndCastAppId(): void
    {
        $pdo = TestHelper::pdo();

        $saved = SettingsRepo::saveAdminSettings($pdo, [
            'siteName' => '  Night Bingo  ',
            'tagline' => 'Friday Hall',
            'primaryDomain' => 'https://bingo.example.org/',
            'logoUrl' => 'assets/branding/site-logo.png?t=123',
            'faviconUrl' => 'assets/branding/favicon.png?t=123',
            'themePreset' => 'invalid-preset',
            'colors' => [
                'primary' => '#ABCDEF',
                'bg' => 'not-a-color',
            ],
            'emailProvider' => 'sendgrid',
            'emailHost' => 'smtp.sendgrid.net',
            'emailPort' => 99999,
            'emailEncryption' => 'bogus',
            'emailFromName' => 'Bingo Bot',
            'emailFromAddress' => 'noreply@example.org',
            'emailUsername' => 'apikey',
            'allowPublicSignups' => 'false',
            'requireEmailConfirmation' => 1,
            'maxLibrariesPerUser' => 42,
            'maxItemsPerLibrary' => 150,
            'maxPlayersPerGame' => 250,
            'googlePlayUrl' => 'https://play.google.com/store/apps/details?id=party.bingo',
            'appleAppStoreUrl' => 'javascript:alert(1)',
            'androidPackageName' => 'bad package!',
            'castAppId' => 'ab-12 cd!34',
        ]);

        self::assertSame('Night Bingo', $saved['siteName']);
        self::assertSame('Friday Hall', $saved['tagline']);
        self::assertSame('bingo.example.org', $saved['primaryDomain']);
        self::assertSame('assets/branding/site-logo.png?t=123', $saved['logoUrl']);
        self::assertSame('assets/branding/favicon.png?t=123', $saved['faviconUrl']);
        self::assertSame('midnight', $saved['themePreset']);
        self::assertSame('#abcdef', $saved['colors']['primary']);
        self::assertSame(SettingsRepo::DEFAULT_COLORS['bg'], $saved['colors']['bg']);
        self::assertSame('sendgrid', $saved['emailProvider']);
        self::assertSame('smtp.sendgrid.net', $saved['emailHost']);
        self::assertSame(65535, $saved['emailPort']);
        self::assertSame('tls', $saved['emailEncryption']);
        self::assertSame('Bingo Bot', $saved['emailFromName']);
        self::assertSame('noreply@example.org', $saved['emailFromAddress']);
        self::assertSame('apikey', $saved['emailUsername']);
        self::assertFalse($saved['allowPublicSignups']);
        self::assertTrue($saved['requireEmailConfirmation']);
        self::assertSame(42, $saved['maxLibrariesPerUser']);
        self::assertSame(150, $saved['maxItemsPerLibrary']);
        self::assertSame(250, $saved['maxPlayersPerGame']);
        self::assertSame('https://play.google.com/store/apps/details?id=party.bingo', $saved['googlePlayUrl']);
        self::assertSame('', $saved['appleAppStoreUrl']);
        self::assertSame('party.ultimatebingo.caller', $saved['androidPackageName']);
        self::assertSame('AB12CD34', $saved['castAppId']);
        self::assertSame('AB12CD34', SettingsRepo::getEffectiveCastAppId($pdo));

        self::assertSame([
            'maxLibrariesPerUser' => 42,
            'maxItemsPerLibrary' => 150,
            'maxPlayersPerGame' => 250,
        ], SettingsRepo::getBaseLimits($pdo));

        // Blank siteName falls back; clearFavicon clears it
        $saved2 = SettingsRepo::saveAdminSettings($pdo, [
            'siteName' => '   ',
            'clearFavicon' => true,
        ]);
        self::assertSame('Ultimate Bingo Party', $saved2['siteName']);
        self::assertSame('', $saved2['faviconUrl']);

        // Invalid emailFromAddress -> 400
        $res = TestHelper::captureHttp(static fn() => SettingsRepo::saveAdminSettings($pdo, [
            'emailFromAddress' => 'not-an-email',
        ]));
        self::assertSame(400, $res['status']);
    }

    public function testSettingsRepoRequiresEncryptionKeyForSecrets(): void
    {
        $pdo = TestHelper::pdo();
        $cfg = Config::load();
        unset($cfg['app_encryption_key']);
        $this->setConfigCache($cfg);

        $res = TestHelper::captureHttp(static fn() => SettingsRepo::saveAdminSettings($pdo, [
            'emailPassword' => 'super-secret-smtp-pw',
        ]));
        self::assertSame(400, $res['status']);
        self::assertFalse($res['payload']['ok']);
    }

    public function testSettingsRepoEncryptedSecretsAndStripeKeys(): void
    {
        $pdo = TestHelper::pdo();
        $this->enableTestEncryptionKey();

        $saved = SettingsRepo::saveAdminSettings($pdo, [
            'emailPassword' => 'smtp-secret-123',
            'stripeMode' => 'test',
            'stripeTestPublishableKey' => 'pk_test_111',
            'stripeTestSecretKey' => 'sk_test_222',
            'stripeTestWebhookSecret' => 'whsec_test_333',
            'stripeLivePublishableKey' => 'pk_live_444',
            'stripeLiveSecretKey' => 'sk_live_555',
            'stripeLiveWebhookSecret' => 'whsec_live_666',
            'minCardPriceCents' => 200,
            'priceIncrementCents' => 50,
        ]);

        // Admin settings never contain plaintext secrets
        self::assertTrue($saved['encryptionKeyConfigured']);
        self::assertTrue($saved['emailPasswordConfigured']);
        self::assertTrue($saved['stripeTestSecretKeyConfigured']);
        self::assertTrue($saved['stripeTestWebhookSecretConfigured']);
        self::assertTrue($saved['stripeLiveSecretKeyConfigured']);
        self::assertTrue($saved['stripeLiveWebhookSecretConfigured']);
        self::assertTrue($saved['stripeSecretKeyConfigured']);
        self::assertTrue($saved['stripeWebhookSecretConfigured']);
        self::assertTrue($saved['stripeConfigured']);
        self::assertSame('pk_test_111', $saved['stripePublishableKey']);
        self::assertArrayNotHasKey('emailPassword', $saved);
        self::assertArrayNotHasKey('stripeSecretKey', $saved);
        self::assertArrayNotHasKey('stripeWebhookSecret', $saved);

        // Raw DB values are AES-256-GCM encrypted
        $rawPw = (string)$pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'emailPassword'")->fetchColumn();
        self::assertStringStartsWith('enc:v1:', $rawPw);
        self::assertStringNotContainsString('smtp-secret-123', $rawPw);

        // Decrypted helpers return exact plaintext values
        $emailCfg = SettingsRepo::getDecryptedEmailConfig($pdo);
        self::assertSame('smtp-secret-123', $emailCfg['emailPassword']);

        $stripeTest = SettingsRepo::getDecryptedStripeConfig($pdo);
        self::assertSame('test', $stripeTest['stripeMode']);
        self::assertSame('pk_test_111', $stripeTest['stripePublishableKey']);
        self::assertSame('sk_test_222', $stripeTest['stripeSecretKey']);
        self::assertSame('whsec_test_333', $stripeTest['stripeWebhookSecret']);
        self::assertSame(200, $stripeTest['minCardPriceCents']);
        self::assertSame(50, $stripeTest['priceIncrementCents']);

        // Switch mode to live
        SettingsRepo::saveAdminSettings($pdo, ['stripeMode' => 'live']);
        $stripeLive = SettingsRepo::getDecryptedStripeConfig($pdo);
        self::assertSame('live', $stripeLive['stripeMode']);
        self::assertSame('pk_live_444', $stripeLive['stripePublishableKey']);
        self::assertSame('sk_live_555', $stripeLive['stripeSecretKey']);
        self::assertSame('whsec_live_666', $stripeLive['stripeWebhookSecret']);

        // Blank secret does not overwrite; clear flag clears it
        SettingsRepo::saveAdminSettings($pdo, ['emailPassword' => '   ']);
        self::assertSame('smtp-secret-123', SettingsRepo::getDecryptedEmailConfig($pdo)['emailPassword']);

        SettingsRepo::saveAdminSettings($pdo, ['clearEmailPassword' => true]);
        self::assertSame('', SettingsRepo::getDecryptedEmailConfig($pdo)['emailPassword']);

        // Prefix mismatch guardrails
        $this->expectException(\InvalidArgumentException::class);
        SettingsRepo::saveAdminSettings($pdo, ['stripeTestPublishableKey' => 'pk_live_wrong']);
    }

    public function testSettingsRepoStripeLiveModeRejectsTestKeyAndRoutesLegacyKeys(): void
    {
        $pdo = TestHelper::pdo();
        $this->enableTestEncryptionKey();

        // Legacy fields route to active mode (test)
        SettingsRepo::saveAdminSettings($pdo, [
            'stripeMode' => 'test',
            'stripePublishableKey' => 'pk_test_legacy',
            'stripeSecretKey' => 'sk_test_legacy',
            'stripeWebhookSecret' => 'whsec_test_legacy',
        ]);
        $dec = SettingsRepo::getDecryptedStripeConfig($pdo);
        self::assertSame('pk_test_legacy', $dec['stripePublishableKey']);
        self::assertSame('sk_test_legacy', $dec['stripeSecretKey']);
        self::assertSame('whsec_test_legacy', $dec['stripeWebhookSecret']);

        $this->expectException(\InvalidArgumentException::class);
        SettingsRepo::saveAdminSettings($pdo, ['stripeLiveSecretKey' => 'sk_test_wrong']);
    }

    public function testSettingsRepoEffectiveGoogleClientIdFallbackAndOverride(): void
    {
        $pdo = TestHelper::pdo();
        $cfg = Config::load();
        $cfg['google_client_id'] = 'cfg-client-id.apps.googleusercontent.com';
        $this->setConfigCache($cfg);

        self::assertSame('cfg-client-id.apps.googleusercontent.com', SettingsRepo::getEffectiveGoogleClientId($pdo));

        $stmt = $pdo->prepare("INSERT INTO site_settings (setting_key, setting_value, is_secret) VALUES ('google_client_id', :v, 0)");
        $stmt->execute([':v' => 'db-client-id.apps.googleusercontent.com']);

        self::assertSame('db-client-id.apps.googleusercontent.com', SettingsRepo::getEffectiveGoogleClientId($pdo));
    }

    // -------------------------------------------------------------------------
    // AdminRepo
    // -------------------------------------------------------------------------

    public function testAdminRepoOverviewAndListUsersFilteringAndPagination(): void
    {
        $pdo = TestHelper::pdo();
        $owner = TestHelper::createUser('owner@example.com', 'owneruser', 'owner', 'pro');
        $admin = TestHelper::createUser('admin@example.com', 'adminuser', 'admin', 'free');
        $pro = TestHelper::createUser('pro@example.com', 'prouser', 'user', 'pro');
        $seller = TestHelper::createUser('seller@example.com', 'selleruser', 'user', 'free');
        $suspended = TestHelper::createUser('susp@example.com', 'suspuser', 'user', 'free');

        $pdo->prepare("UPDATE users SET can_sell_cards = 1 WHERE id = :id")->execute([':id' => (int)$seller['id']]);
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => (int)$suspended['id']]);

        $libId = $this->createLibraryForUser((int)$pro['id'], 'Pro Lib');
        $this->createSession((int)$pro['id'], $libId, 'XYZ', 'active', 1, '+6 HOUR', ['1', '5', '9'], 2);
        $this->createSession((int)$pro['id'], $libId, 'OLD', 'ended', 1, '+6 HOUR', ['1'], 1);
        $this->createApiToken((int)$pro['id'], 'active-tok');
        $this->createApiToken((int)$pro['id'], 'revoked-tok', gmdate('Y-m-d H:i:s'));

        $ov = AdminRepo::getOverview($pdo);
        self::assertSame(5, $ov['usersTotal']);
        self::assertSame(4, $ov['usersActive']);
        self::assertSame(1, $ov['usersSuspended']);
        self::assertSame(2, $ov['usersPro']); // owner + pro
        self::assertSame(1, $ov['librariesTotal']);
        self::assertSame(1, $ov['activeSessionsTotal']);
        self::assertSame(2, $ov['totalGamesPlayed']);
        self::assertSame(1, $ov['activeApiTokens']);

        // Filters
        self::assertCount(2, AdminRepo::listUsers($pdo, ['filter' => 'admin'])['users']);
        self::assertCount(2, AdminRepo::listUsers($pdo, ['filter' => 'pro'])['users']);
        self::assertCount(3, AdminRepo::listUsers($pdo, ['filter' => 'free'])['users']);
        self::assertCount(1, AdminRepo::listUsers($pdo, ['filter' => 'card-authorized'])['users']);
        self::assertCount(1, AdminRepo::listUsers($pdo, ['filter' => 'seller'])['users']);
        $live = AdminRepo::listUsers($pdo, ['filter' => 'live'])['users'];
        self::assertCount(1, $live);
        self::assertSame('prouser', $live[0]['username']);
        self::assertNotNull($live[0]['activeSession']);
        self::assertSame('XYZ', $live[0]['activeSession']['code']);
        self::assertSame(3, $live[0]['activeSession']['drawnCount']);
        self::assertSame(2, $live[0]['activeSession']['roundNumber']);

        // Pagination (pageSize clamped to min 5; asking for page 99 clamps to page 1)
        $paged = AdminRepo::listUsers($pdo, ['page' => 99, 'pageSize' => 2]);
        self::assertSame(1, $paged['pagination']['page']);
        self::assertSame(5, $paged['pagination']['pageSize']);
        self::assertSame(5, $paged['pagination']['total']);
        self::assertSame(1, $paged['pagination']['totalPages']);

        // Verify ordering: owner first, admin second
        self::assertSame('owner', $paged['users'][0]['role']);
        self::assertSame('admin', $paged['users'][1]['role']);
    }

    public function testAdminRepoListUsersSearch(): void
    {
        $pdo = TestHelper::pdo();
        TestHelper::createUser('seller@example.com', 'selleruser', 'user', 'free');
        TestHelper::createUser('other@example.com', 'otheruser', 'user', 'free');

        $searchRes = AdminRepo::listUsers($pdo, ['q' => 'seller']);
        self::assertCount(1, $searchRes['users']);
        self::assertSame('selleruser', $searchRes['users'][0]['username']);
    }

    public function testAdminRepoGetUserDetailAndLibraryEditing(): void
    {
        $pdo = TestHelper::pdo();
        $admin = TestHelper::createUser('admin2@example.com', 'admin2', 'admin', 'free');
        $user = TestHelper::createUser('member@example.com', 'memberuser', 'user', 'free');
        $libId = $this->createLibraryForUser((int)$user['id'], 'Member Lib');
        $this->createSession((int)$user['id'], $libId, 'MEM', 'active');

        $detail = AdminRepo::getUserDetail($pdo, (int)$user['id']);
        self::assertSame('memberuser', $detail['user']['username']);
        self::assertSame(1, $detail['stats']['gamesPlayed']);
        self::assertSame(1, $detail['stats']['libraryCount']);
        self::assertSame('MEM', $detail['activeSession']['code']);
        self::assertCount(1, $detail['libraries']);
        self::assertSame('Member Lib', $detail['libraries'][0]['name']);

        // Invalid / missing IDs
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::getUserDetail($pdo, 0))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::getUserDetail($pdo, 999999))['status']);

        // Get & update user library
        $lib = AdminRepo::getUserLibrary($pdo, (int)$user['id'], $libId);
        self::assertTrue($lib['hasActiveSession']);
        self::assertSame('MEM', $lib['activeSessionCode']);

        $updatedLib = AdminRepo::updateUserLibrary($pdo, (int)$admin['id'], (int)$user['id'], $libId, [
            'name' => 'Support Edited Lib',
        ]);
        self::assertSame('Support Edited Lib', $updatedLib['name']);

        $log = AdminRepo::listAuditLog($pdo, 10);
        self::assertSame('user_library_edit', $log[0]['action']);
        self::assertSame('admin2', $log[0]['adminUsername']);
        self::assertSame('memberuser', $log[0]['targetUsername']);

        // Missing library / user
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::getUserLibrary($pdo, (int)$user['id'], 999999))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::updateUserLibrary($pdo, (int)$admin['id'], 999999, $libId, ['name' => 'X']))['status']);
    }

    public function testAdminRepoUpdateUserMutationsAndGuardrails(): void
    {
        $pdo = TestHelper::pdo();
        $owner = TestHelper::createUser('own@example.com', 'theowner', 'owner', 'pro');
        $admin = TestHelper::createUser('adm@example.com', 'theadmin', 'admin', 'free');
        $user = TestHelper::createUser('usr@example.com', 'theuser', 'user', 'free');
        $this->createApiToken((int)$user['id'], 'user-tok-1');

        $actorAdmin = ['id' => (int)$admin['id'], 'role' => 'admin'];
        $actorOwner = ['id' => (int)$owner['id'], 'role' => 'owner'];

        // Update plan, role, status (suspended revokes tokens), seller, maxLibraries
        $updated = AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], [
            'plan' => 'pro',
            'role' => 'admin',
            'status' => 'suspended',
            'canSellCards' => true,
            'maxLibraries' => 50,
        ]);
        self::assertSame('pro', $updated['plan']);
        self::assertSame('admin', $updated['role']);
        self::assertSame('suspended', $updated['status']);
        self::assertTrue($updated['canSellCards']);
        self::assertSame(50, $updated['maxLibraries']);

        $activeToks = (int)$pdo->query("SELECT COUNT(*) FROM user_api_tokens WHERE user_id = " . (int)$user['id'] . " AND revoked_at IS NULL")->fetchColumn();
        self::assertSame(0, $activeToks);

        // Reactivate & reset password (also revokes tokens)
        $this->createApiToken((int)$user['id'], 'user-tok-2');
        $reset = AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], [
            'status' => 'active',
            'plan' => 'free',
            'resetPassword' => 'NewTempPass99!',
        ]);
        self::assertSame('active', $reset['status']);
        self::assertSame('free', $reset['plan']);

        $pwRow = $pdo->query("SELECT password_hash FROM users WHERE id = " . (int)$user['id'])->fetchColumn();
        self::assertTrue(password_verify('NewTempPass99!', (string)$pwRow));
        $activeToks2 = (int)$pdo->query("SELECT COUNT(*) FROM user_api_tokens WHERE user_id = " . (int)$user['id'] . " AND revoked_at IS NULL")->fetchColumn();
        self::assertSame(0, $activeToks2);

        // Guardrails
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, 0, ['status' => 'active']))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, 999999, ['status' => 'active']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$admin['id'], ['status' => 'suspended']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$owner['id'], ['status' => 'suspended']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$owner['id'], ['role' => 'user']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$admin['id'], ['role' => 'user']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$owner['id'], ['plan' => 'free']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], ['status' => 'bogus']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], ['role' => 'owner']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], ['plan' => 'enterprise']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], ['maxLibraries' => 0]))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$user['id'], ['resetPassword' => 'short']))['status']);
        self::assertSame(403, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorAdmin, (int)$owner['id'], ['resetPassword' => 'ValidPass123!']))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::updateUser($pdo, $actorOwner, (int)$user['id'], []))['status']);

        $log = AdminRepo::listAuditLog($pdo, 10);
        self::assertCount(2, $log);
        self::assertSame('user_update', $log[0]['action']);
        self::assertTrue($log[0]['detail']['passwordReset']);
    }

    public function testAdminRepoDeleteUserSessionsAndAuditLog(): void
    {
        $pdo = TestHelper::pdo();
        $owner = TestHelper::createUser('delowner@example.com', 'delowner', 'owner', 'pro');
        $user = TestHelper::createUser('deluser@example.com', 'deluser', 'user', 'free');
        $libId = $this->createLibraryForUser((int)$user['id'], 'Session Lib');

        $sessId1 = $this->createSession((int)$user['id'], $libId, 'AAA', 'active', 1, '+4 HOUR', ['1', '2', '3']);
        $this->createSession((int)$user['id'], $libId, 'BBB', 'active', 0, '+4 HOUR', []);
        $pdo->prepare("INSERT INTO session_issued_seeds (session_id, seed, source, round_number) VALUES (:sid, 1001, 'mobile', 1), (:sid2, 2001, 'paper', 1)")
            ->execute([':sid' => $sessId1, ':sid2' => $sessId1]);

        $activeSessions = AdminRepo::listActiveSessions($pdo);
        self::assertCount(2, $activeSessions);
        $byCode = [];
        foreach ($activeSessions as $s) {
            $byCode[$s['code']] = $s;
        }
        self::assertSame(3, $byCode['AAA']['drawnCount']);
        self::assertSame(1, $byCode['AAA']['mobileCards']);
        self::assertSame(1, $byCode['AAA']['paperCards']);

        // endUserSession marks ended (does not delete row)
        $ended = AdminRepo::endUserSession($pdo, (int)$owner['id'], 'aaa');
        self::assertSame(['ok' => true, 'code' => 'AAA'], $ended);
        self::assertSame('ended', $pdo->query("SELECT status FROM game_sessions WHERE code = 'AAA'")->fetchColumn());
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::endUserSession($pdo, (int)$owner['id'], 'a'))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::endUserSession($pdo, (int)$owner['id'], 'ZZZ'))['status']);

        // forceEndSession deletes row
        AdminRepo::forceEndSession($pdo, (int)$owner['id'], 'bbb');
        self::assertFalse($pdo->query("SELECT id FROM game_sessions WHERE code = 'BBB'")->fetchColumn());
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::forceEndSession($pdo, (int)$owner['id'], 'x'))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::forceEndSession($pdo, (int)$owner['id'], 'NOPE'))['status']);

        // deleteUser guardrails & success
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::deleteUser($pdo, (int)$owner['id'], 0))['status']);
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::deleteUser($pdo, (int)$owner['id'], (int)$owner['id']))['status']);
        self::assertSame(404, TestHelper::captureHttp(static fn() => AdminRepo::deleteUser($pdo, (int)$owner['id'], 999999))['status']);

        $otherOwner = TestHelper::createUser('own2@example.com', 'own2', 'owner', 'pro');
        self::assertSame(400, TestHelper::captureHttp(static fn() => AdminRepo::deleteUser($pdo, (int)$owner['id'], (int)$otherOwner['id']))['status']);

        AdminRepo::deleteUser($pdo, (int)$owner['id'], (int)$user['id']);
        self::assertFalse($pdo->query('SELECT id FROM users WHERE id = ' . (int)$user['id'])->fetchColumn());

        $log = AdminRepo::listAuditLog($pdo, 50);
        self::assertCount(3, $log);
        self::assertSame('user_delete', $log[0]['action']);
        self::assertSame('deluser', $log[0]['detail']['username']);
        self::assertSame('session_force_end', $log[1]['action']);
        self::assertSame('BBB', $log[1]['detail']['code']);
        self::assertSame('session_force_end', $log[2]['action']);
        self::assertSame('AAA', $log[2]['detail']['code']);
    }
}
