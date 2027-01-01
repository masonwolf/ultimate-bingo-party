<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Auth;
use BingoStudio\Config;
use BingoStudio\Crypto;
use BingoStudio\GoogleAuth;
use BingoStudio\Http;
use BingoStudio\SettingsRepo;
use BingoStudio\StripeClient;
use BingoStudio\Totp;
use PHPUnit\Framework\TestCase;
use ReflectionClass;

final class AuthAndStripeTest extends TestCase
{
    /** @var array<string, mixed>|null */
    private ?array $originalConfigCache = null;
    private string $jwksCachePath = '';
    private ?string $originalJwksContent = null;

    protected function setUp(): void
    {
        TestHelper::resetDatabase();
        $this->originalConfigCache = $this->getConfigCache();
        $this->resetAuthContext();
        $_SESSION = [];
        $_SERVER['REMOTE_ADDR'] = '127.0.0.1';
        unset(
            $_SERVER['HTTP_AUTHORIZATION'],
            $_SERVER['REDIRECT_HTTP_AUTHORIZATION'],
            $_SERVER['HTTP_X_CSRF_TOKEN']
        );
        $this->jwksCachePath = rtrim(sys_get_temp_dir(), "/\\") . DIRECTORY_SEPARATOR . 'bingo_studio_google_jwks.json';
        $this->originalJwksContent = @is_file($this->jwksCachePath) ? (@file_get_contents($this->jwksCachePath) ?: null) : null;
    }

    protected function tearDown(): void
    {
        if ($this->originalConfigCache !== null) {
            $this->setConfigCache($this->originalConfigCache);
        }
        $this->resetAuthContext();
        $_SESSION = [];
        unset(
            $_SERVER['HTTP_AUTHORIZATION'],
            $_SERVER['REDIRECT_HTTP_AUTHORIZATION'],
            $_SERVER['HTTP_X_CSRF_TOKEN']
        );
        if ($this->originalJwksContent !== null) {
            @file_put_contents($this->jwksCachePath, $this->originalJwksContent, LOCK_EX);
        } elseif (@is_file($this->jwksCachePath)) {
            @unlink($this->jwksCachePath);
        }
        Http::$throwOnJson = true;
        Http::$rawBodyOverride = null;
    }

    /**
     * @return array<string, mixed>
     */
    private function getConfigCache(): array
    {
        $cfg = Config::load();
        $ref = new ReflectionClass(Config::class);
        $prop = $ref->getProperty('cache');
        $prop->setAccessible(true);
        $val = $prop->getValue();
        return is_array($val) ? $val : $cfg;
    }

    /**
     * @param array<string, mixed> $cfg
     */
    private function setConfigCache(array $cfg): void
    {
        $ref = new ReflectionClass(Config::class);
        $prop = $ref->getProperty('cache');
        $prop->setAccessible(true);
        $prop->setValue(null, $cfg);
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function overrideConfig(array $overrides): void
    {
        $cfg = $this->getConfigCache();
        $this->setConfigCache(array_merge($cfg, $overrides));
    }

    private function resetAuthContext(): void
    {
        $ref = new ReflectionClass(Auth::class);
        $prop = $ref->getProperty('cachedContext');
        $prop->setAccessible(true);
        $prop->setValue(null, null);
    }

    private function base64UrlEncode(string $bin): string
    {
        return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
    }

    /**
     * @return array{privateKey: \OpenSSLAsymmetricKey, jwk: array<string, string>, kid: string}
     */
    private function generateTestRsaKeyAndJwk(string $kid = 'test-kid-1'): array
    {
        $key = openssl_pkey_new([
            'private_key_bits' => 2048,
            'private_key_type' => OPENSSL_KEYTYPE_RSA,
        ]);
        $this->assertNotFalse($key, 'Failed to generate RSA keypair for JWT test');
        $details = openssl_pkey_get_details($key);
        $this->assertIsArray($details);
        $n = $details['rsa']['n'];
        $e = $details['rsa']['e'];

        return [
            'privateKey' => $key,
            'kid' => $kid,
            'jwk' => [
                'kty' => 'RSA',
                'alg' => 'RS256',
                'use' => 'sig',
                'kid' => $kid,
                'n' => $this->base64UrlEncode($n),
                'e' => $this->base64UrlEncode($e),
            ],
        ];
    }

    /**
     * @param array<string, mixed> $payload
     * @param array<string, mixed>|null $headerOverride
     */
    private function signTestJwt(\OpenSSLAsymmetricKey $privateKey, array $payload, string $kid = 'test-kid-1', ?array $headerOverride = null): string
    {
        $header = $headerOverride ?? ['alg' => 'RS256', 'typ' => 'JWT', 'kid' => $kid];
        $headerB64 = $this->base64UrlEncode((string)json_encode($header));
        $payloadB64 = $this->base64UrlEncode((string)json_encode($payload));
        $sig = '';
        $ok = openssl_sign($headerB64 . '.' . $payloadB64, $sig, $privateKey, OPENSSL_ALGO_SHA256);
        $this->assertTrue($ok);
        return $headerB64 . '.' . $payloadB64 . '.' . $this->base64UrlEncode($sig);
    }

    /**
     * @param array<int, array<string, mixed>> $keys
     */
    private function writeMockJwksCache(array $keys): void
    {
        file_put_contents($this->jwksCachePath, json_encode(['keys' => $keys]), LOCK_EX);
        touch($this->jwksCachePath, time());
    }

    private function configureDummyStripe(string $sk = 'sk_test_1234567890', string $pk = 'pk_test_1234567890'): void
    {
        $this->overrideConfig(['app_encryption_key' => Crypto::generateKeyHex()]);
        $pdo = TestHelper::pdo();
        SettingsRepo::saveAdminSettings($pdo, [
            'stripeMode' => 'test',
            'stripeTestSecretKey' => $sk,
            'stripeTestPublishableKey' => $pk,
            'stripeTestWebhookSecret' => 'whsec_test_secret',
        ]);
    }

    // =========================================================================
    // Crypto Tests
    // =========================================================================

    public function testCryptoKeyGenerationAndValidation(): void
    {
        $key1 = Crypto::generateKeyHex();
        $key2 = Crypto::generateKeyHex();
        $this->assertSame(64, strlen($key1));
        $this->assertTrue(ctype_xdigit($key1));
        $this->assertNotSame($key1, $key2);

        $this->overrideConfig(['app_encryption_key' => '']);
        $this->assertFalse(Crypto::hasEncryptionKey());

        $this->overrideConfig(['app_encryption_key' => 'short']);
        $this->assertFalse(Crypto::hasEncryptionKey());

        $this->overrideConfig(['app_encryption_key' => str_repeat('z', 64)]);
        $this->assertFalse(Crypto::hasEncryptionKey());

        $this->overrideConfig(['app_encryption_key' => $key1]);
        $this->assertTrue(Crypto::hasEncryptionKey());
    }

    public function testCryptoEncryptThrowsWithoutKey(): void
    {
        $this->overrideConfig(['app_encryption_key' => '']);
        $this->expectException(\RuntimeException::class);
        Crypto::encrypt('secret-value');
    }

    public function testCryptoEncryptDecryptRoundTrip(): void
    {
        $this->overrideConfig(['app_encryption_key' => Crypto::generateKeyHex()]);

        $cases = [
            'simple secret',
            '',
            'unicode: 日本語 🎲🎉',
            str_repeat('A1b2C3d4', 200),
        ];

        foreach ($cases as $plain) {
            $enc1 = Crypto::encrypt($plain);
            $enc2 = Crypto::encrypt($plain);
            $this->assertStringStartsWith('enc:v1:', $enc1);
            $this->assertNotSame($enc1, $enc2, 'Encryption must use random IV');
            $this->assertSame($plain, Crypto::decrypt($enc1));
            $this->assertSame($plain, Crypto::decrypt($enc2));
        }
    }

    public function testCryptoTamperDetectionAndInvalidInputs(): void
    {
        $key1 = Crypto::generateKeyHex();
        $key2 = Crypto::generateKeyHex();
        $this->overrideConfig(['app_encryption_key' => $key1]);

        $encrypted = Crypto::encrypt('top-secret-token');
        $raw = base64_decode(substr($encrypted, strlen('enc:v1:')), true);
        $this->assertIsString($raw);

        // Flip a byte in IV, tag, and ciphertext
        foreach ([0, 15, strlen($raw) - 1] as $idx) {
            $tampered = $raw;
            $tampered[$idx] = chr(ord($tampered[$idx]) ^ 0xFF);
            $this->assertNull(Crypto::decrypt('enc:v1:' . base64_encode($tampered)));
        }

        // Wrong key
        $this->overrideConfig(['app_encryption_key' => $key2]);
        $this->assertNull(Crypto::decrypt($encrypted));

        // Empty / null / malformed / missing prefix / truncated
        $this->overrideConfig(['app_encryption_key' => $key1]);
        $this->assertNull(Crypto::decrypt(null));
        $this->assertNull(Crypto::decrypt(''));
        $this->assertNull(Crypto::decrypt('plaintext-without-prefix'));
        $this->assertNull(Crypto::decrypt('enc:v1:!!!not-base64!!!'));
        $this->assertNull(Crypto::decrypt('enc:v1:' . base64_encode('too-short')));

        // Missing key on decrypt returns null
        $this->overrideConfig(['app_encryption_key' => '']);
        $this->assertNull(Crypto::decrypt($encrypted));
    }

    // =========================================================================
    // Totp Tests
    // =========================================================================

    public function testTotpSecretGenerationAndBase32(): void
    {
        $secret = Totp::generateSecret();
        $this->assertSame(32, strlen($secret));
        $this->assertMatchesRegularExpression('/^[A-Z2-7]+$/', $secret);

        // Values < 10 fall back to 20 bytes (32 Base32 chars)
        $fallback = Totp::generateSecret(5);
        $this->assertSame(32, strlen($fallback));

        $this->assertSame('', Totp::base32Encode(''));
        $this->assertSame('', Totp::base32Decode(''));
        $this->assertSame('', Totp::base32Decode('INVALID!@#$'));

        // RFC 4648 vectors (unpadded)
        $this->assertSame('MY', Totp::base32Encode('f'));
        $this->assertSame('MZXQ', Totp::base32Encode('fo'));
        $this->assertSame('MZXW6', Totp::base32Encode('foo'));
        $this->assertSame('MZXW6YQ', Totp::base32Encode('foob'));
        $this->assertSame('MZXW6YTB', Totp::base32Encode('fooba'));
        $this->assertSame('MZXW6YTBOI', Totp::base32Encode('foobar'));

        // Decode ignores case, spaces, dashes, and padding
        $this->assertSame('foobar', Totp::base32Decode('mzxw-6ytb oi=='));

        // Random binary round-trip
        $bin = random_bytes(20);
        $this->assertSame($bin, Totp::base32Decode(Totp::base32Encode($bin)));
    }

    public function testTotpGetCodeMatchesRfc6238Vectors(): void
    {
        // RFC 6238 SHA-1 secret "12345678901234567890"
        $secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
        $this->assertSame('287082', Totp::getCode($secret, 59));
        $this->assertSame('081804', Totp::getCode($secret, 1111111109));
        $this->assertSame('050471', Totp::getCode($secret, 1111111111));
        $this->assertSame('005924', Totp::getCode($secret, 1234567890));
        $this->assertSame('279037', Totp::getCode($secret, 2000000000));
        $this->assertSame('', Totp::getCode('!!!INVALID!!!', 59));
    }

    public function testTotpVerifyCodeWindowAndValidation(): void
    {
        $secret = Totp::generateSecret();
        $now = time();

        $current = Totp::getCode($secret, $now);
        $prev = Totp::getCode($secret, $now - 30);
        $next = Totp::getCode($secret, $now + 30);
        $expired = Totp::getCode($secret, $now - 120);
        $farFuture = Totp::getCode($secret, $now + 120);

        $this->assertTrue(Totp::verifyCode($secret, $current, 1));
        $this->assertTrue(Totp::verifyCode($secret, substr($current, 0, 3) . ' ' . substr($current, 3), 1));
        $this->assertTrue(Totp::verifyCode($secret, substr($current, 0, 3) . '-' . substr($current, 3), 1));
        $this->assertTrue(Totp::verifyCode($secret, $prev, 1));
        $this->assertTrue(Totp::verifyCode($secret, $next, 1));

        // Guard against extremely rare hash collision across steps
        if ($expired !== $current && $expired !== $prev && $expired !== $next) {
            $this->assertFalse(Totp::verifyCode($secret, $expired, 1));
        }
        if ($farFuture !== $current && $farFuture !== $prev && $farFuture !== $next) {
            $this->assertFalse(Totp::verifyCode($secret, $farFuture, 1));
        }

        $this->assertFalse(Totp::verifyCode($secret, '12345', 1));
        $this->assertFalse(Totp::verifyCode($secret, 'abcdef', 1));
        $this->assertFalse(Totp::verifyCode('!!!INVALID!!!', $current, 1));
    }

    public function testTotpOtpAuthUriAndRecoveryCodes(): void
    {
        $uri = Totp::buildOtpAuthUri('Bingo Party', 'admin@example.com', 'jbsw y3dp-ehpk===');
        $this->assertStringStartsWith('otpauth://totp/Bingo%20Party:admin%40example.com?', $uri);
        $this->assertStringContainsString('secret=JBSWY3DPEHPK', $uri);
        $this->assertStringContainsString('issuer=Bingo%20Party', $uri);
        $this->assertStringContainsString('algorithm=SHA1', $uri);
        $this->assertStringContainsString('digits=6', $uri);
        $this->assertStringContainsString('period=30', $uri);

        $defaultUri = Totp::buildOtpAuthUri('   ', '', 'JBSWY3DPEHPK');
        $this->assertStringStartsWith('otpauth://totp/Ultimate%20Bingo%20Party:admin?', $defaultUri);

        $codes = Totp::generateRecoveryCodes(8);
        $this->assertCount(8, $codes);
        $this->assertCount(8, array_unique($codes));
        foreach ($codes as $code) {
            $this->assertMatchesRegularExpression('/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/', $code);
        }

        $h1 = Totp::hashRecoveryCode('abcd-efgh');
        $h2 = Totp::hashRecoveryCode(' ABCD EFGH ');
        $this->assertSame($h1, $h2);
        $this->assertSame(hash('sha256', 'ABCDEFGH'), $h1);
    }

    // =========================================================================
    // Auth Tests
    // =========================================================================

    public function testAuthPasswordAndTokenHashingAndCsrf(): void
    {
        $pwHash = Auth::hashPassword('StrongPassword!99');
        $this->assertTrue(password_verify('StrongPassword!99', $pwHash));
        $this->assertFalse(password_verify('WrongPassword', $pwHash));

        $t1 = Auth::hashToken('bs_abc123');
        $t2 = Auth::hashToken('bs_abc123');
        $this->assertSame($t1, $t2);
        $this->assertSame(64, strlen($t1));

        $csrf1 = Auth::ensureCsrfToken();
        $csrf2 = Auth::ensureCsrfToken();
        $this->assertSame(64, strlen($csrf1));
        $this->assertSame($csrf1, $csrf2);

        $this->overrideConfig(['app_secret' => '']);
        $this->expectException(\RuntimeException::class);
        Auth::hashToken('bs_abc123');
    }

    public function testAuthRegisterOwnerBootstrapValidationAndDuplicates(): void
    {
        $pdo = TestHelper::pdo();
        $this->assertTrue(Auth::needsOwnerSetup($pdo));

        // Validation errors
        $badEmail = TestHelper::captureHttp(fn () => Auth::registerUser($pdo, 'not-an-email', 'validuser', 'ValidPass123!'));
        $this->assertSame(400, $badEmail['status']);

        $badUser = TestHelper::captureHttp(fn () => Auth::registerUser($pdo, 'a@example.com', 'ab', 'ValidPass123!'));
        $this->assertSame(400, $badUser['status']);

        $badPw = TestHelper::captureHttp(fn () => Auth::registerUser($pdo, 'a@example.com', 'validuser', 'short'));
        $this->assertSame(400, $badPw['status']);

        // First user becomes owner/pro
        $owner = Auth::registerUser($pdo, 'Owner@Example.com', 'OwnerOne', 'OwnerPass123!', true, true);
        $this->assertSame('owner@example.com', $owner['email']);
        $this->assertSame('owner', $owner['role']);
        $this->assertSame('pro', $owner['plan']);
        $this->assertSame(500, (int)$owner['max_libraries']);
        $this->assertNotEmpty($owner['email_verified_at'], 'Owner is never marked unverified');
        $this->assertSame(1, (int)$owner['marketing_opt_in']);
        $this->assertNotEmpty($owner['marketing_opt_in_at']);
        $this->assertFalse(Auth::needsOwnerSetup($pdo));

        // Second user becomes regular user/free
        $user = Auth::registerUser($pdo, 'user@example.com', 'RegularUser', 'UserPass123!', true, false);
        $this->assertSame('user', $user['role']);
        $this->assertSame('free', $user['plan']);
        $this->assertSame(25, (int)$user['max_libraries']);
        $this->assertNull($user['email_verified_at']);
        $this->assertNull($user['last_login_at']);
        $this->assertSame(0, (int)$user['marketing_opt_in']);

        // Duplicate email / username -> 409
        $dupEmail = TestHelper::captureHttp(fn () => Auth::registerUser($pdo, 'OWNER@example.com', 'OtherName', 'ValidPass123!'));
        $this->assertSame(409, $dupEmail['status']);

        $dupUser = TestHelper::captureHttp(fn () => Auth::registerUser($pdo, 'new@example.com', 'regularuser', 'ValidPass123!'));
        $this->assertSame(409, $dupUser['status']);
    }

    public function testAuthVerifyCredentialsAndRateLimiting(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('alice@example.com', 'alicehost', 'user', 'free', 'AlicePass123!');

        // Missing inputs -> 400
        $missing = TestHelper::captureHttp(fn () => Auth::verifyCredentials($pdo, '', ''));
        $this->assertSame(400, $missing['status']);

        // Login by email and username (case-insensitive)
        $byEmail = Auth::verifyCredentials($pdo, 'ALICE@example.com', 'AlicePass123!');
        $this->assertSame((int)$user['id'], (int)$byEmail['id']);

        $byUser = Auth::verifyCredentials($pdo, 'AliceHost', 'AlicePass123!');
        $this->assertSame((int)$user['id'], (int)$byUser['id']);

        // Suspended account -> 403
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => $user['id']]);
        $susp = TestHelper::captureHttp(fn () => Auth::verifyCredentials($pdo, 'alicehost', 'AlicePass123!'));
        $this->assertSame(403, $susp['status']);

        // Wrong password triggers failed attempt counter up to 429 rate limit
        for ($i = 0; $i < Auth::RATE_MAX_ATTEMPTS; $i++) {
            $fail = TestHelper::captureHttp(fn () => Auth::verifyCredentials($pdo, 'alicehost', 'WrongPass'));
            $this->assertSame(401, $fail['status']);
        }
        $rateLimited = TestHelper::captureHttp(fn () => Auth::verifyCredentials($pdo, 'alicehost', 'WrongPass'));
        $this->assertSame(429, $rateLimited['status']);
        $this->assertArrayHasKey('retryAfter', $rateLimited['payload']);

        // Clearing attempts lifts the rate limit
        Auth::clearFailedAttempts($pdo);
        $pdo->prepare("UPDATE users SET status = 'active' WHERE id = :id")->execute([':id' => $user['id']]);
        $recovered = Auth::verifyCredentials($pdo, 'alicehost', 'AlicePass123!');
        $this->assertSame((int)$user['id'], (int)$recovered['id']);
    }

    public function testAuthSessionCsrfAndRequireUser(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('sess@example.com', 'sessuser', 'user', 'free');

        // Unauthenticated
        $ctx = Auth::context($pdo);
        $this->assertFalse($ctx['authenticated']);
        $this->assertSame('none', $ctx['authMode']);

        $unauth = TestHelper::captureHttp(fn () => Auth::requireUser($pdo));
        $this->assertSame(401, $unauth['status']);

        // Establish session
        $csrf = Auth::establishWebSession((int)$user['id']);
        $this->assertSame(64, strlen($csrf));

        $ctx = Auth::context($pdo);
        $this->assertTrue($ctx['authenticated']);
        $this->assertSame('session', $ctx['authMode']);
        $this->assertSame((int)$user['id'], $ctx['user']['id']);

        // CSRF enforcement
        $noCsrf = TestHelper::captureHttp(fn () => Auth::requireUser($pdo, true));
        $this->assertSame(403, $noCsrf['status']);

        $_SERVER['HTTP_X_CSRF_TOKEN'] = 'wrong-token';
        $badCsrf = TestHelper::captureHttp(fn () => Auth::requireUser($pdo, true));
        $this->assertSame(403, $badCsrf['status']);

        $_SERVER['HTTP_X_CSRF_TOKEN'] = $csrf;
        $authed = Auth::requireUser($pdo, true);
        $this->assertSame((int)$user['id'], $authed['id']);

        // Suspending user invalidates session immediately
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => $user['id']]);
        $this->resetAuthContext();
        $afterSuspend = Auth::context($pdo);
        $this->assertFalse($afterSuspend['authenticated']);

        Auth::destroySession();
        $this->assertSame([], $_SESSION);
    }

    public function testAuthBearerTokensIssueValidateRevokeAndExpire(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('api@example.com', 'apiuser', 'user', 'free');

        $tok1 = Auth::issueApiToken($pdo, (int)$user['id'], 'Pixel 9');
        $this->assertStringStartsWith('bs_', $tok1['token']);

        // Issuing again for same device name revokes the first token
        $tok2 = Auth::issueApiToken($pdo, (int)$user['id'], 'Pixel 9');
        $tokOther = Auth::issueApiToken($pdo, (int)$user['id'], 'iPad Pro');

        // Old token revoked -> 401
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $tok1['token'];
        $this->resetAuthContext();
        $revoked = TestHelper::captureHttp(fn () => Auth::context($pdo));
        $this->assertSame(401, $revoked['status']);

        // Valid token succeeds
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $tok2['token'];
        $this->resetAuthContext();
        $ctx = Auth::context($pdo);
        $this->assertTrue($ctx['authenticated']);
        $this->assertSame('bearer', $ctx['authMode']);
        $this->assertSame($tok2['tokenId'], $ctx['tokenId']);
        $this->assertFalse(Auth::isGuestContext($pdo));
        $this->assertNull(Auth::currentGuestTokenId($pdo));

        // Force last_used_at older than 60s so throttled update runs
        $pdo->prepare('UPDATE user_api_tokens SET last_used_at = UTC_TIMESTAMP() - INTERVAL 120 SECOND WHERE id = :id')
            ->execute([':id' => $tok2['tokenId']]);
        $this->resetAuthContext();
        Auth::context($pdo);

        // Expire other token -> 401
        $pdo->prepare('UPDATE user_api_tokens SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = :id')
            ->execute([':id' => $tokOther['tokenId']]);
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $tokOther['token'];
        $this->resetAuthContext();
        $expired = TestHelper::captureHttp(fn () => Auth::context($pdo));
        $this->assertSame(401, $expired['status']);

        // Suspended user with valid token -> 403
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => $user['id']]);
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $tok2['token'];
        $this->resetAuthContext();
        $susp = TestHelper::captureHttp(fn () => Auth::context($pdo));
        $this->assertSame(403, $susp['status']);

        // Invalid token format -> 401
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer totally-bogus';
        $this->resetAuthContext();
        $bogus = TestHelper::captureHttp(fn () => Auth::context($pdo));
        $this->assertSame(401, $bogus['status']);
    }

    public function testAuthGuestProfileAndRequireNonGuestUser(): void
    {
        $pdo = TestHelper::pdo();
        $guest1 = Auth::ensureGuestProfile($pdo);
        $guest2 = Auth::ensureGuestProfile($pdo);
        $this->assertSame((int)$guest1['id'], (int)$guest2['id']);
        $this->assertSame(Auth::GUEST_USERNAME, $guest1['username']);

        // Two guest tokens coexist without revoking each other
        $gt1 = Auth::issueGuestApiToken($pdo, (int)$guest1['id'], 'Guest Phone');
        $gt2 = Auth::issueGuestApiToken($pdo, (int)$guest1['id'], 'Guest Phone');
        $this->assertStringStartsWith('bsg_', $gt1['token']);

        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $gt1['token'];
        $this->resetAuthContext();
        $ctx1 = Auth::context($pdo);
        $this->assertTrue($ctx1['authenticated']);
        $this->assertTrue(Auth::isGuestContext($pdo));
        $this->assertSame($gt1['tokenId'], Auth::currentGuestTokenId($pdo));
        $this->assertTrue($ctx1['user']['isGuest']);
        $this->assertFalse($ctx1['user']['canSellCards']);
        $this->assertFalse($ctx1['user']['entitlements']['canSellDigitalCards']);

        $blocked = TestHelper::captureHttp(fn () => Auth::requireNonGuestUser($pdo));
        $this->assertSame(403, $blocked['status']);

        // Second guest token is still valid
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $gt2['token'];
        $this->resetAuthContext();
        $this->assertTrue(Auth::context($pdo)['authenticated']);

        // Regular user passes requireNonGuestUser
        $host = TestHelper::createUser('realhost@example.com', 'realhost');
        $hostTok = Auth::issueApiToken($pdo, (int)$host['id'], 'Real Device');
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $hostTok['token'];
        $this->resetAuthContext();
        $this->assertSame((int)$host['id'], Auth::requireNonGuestUser($pdo)['id']);
    }

    public function testAuthRequireAdminAndRequireOwner(): void
    {
        $pdo = TestHelper::pdo();
        $regular = TestHelper::createUser('reg@example.com', 'reguser', 'user');
        $admin = TestHelper::createUser('adm@example.com', 'admuser', 'admin');
        $owner = TestHelper::createUser('own@example.com', 'ownuser', 'owner');

        $this->assertFalse(Auth::isAdmin($regular));
        $this->assertTrue(Auth::isAdmin($admin));
        $this->assertTrue(Auth::isAdmin($owner));

        // Regular user rejected for admin & owner
        Auth::establishWebSession((int)$regular['id']);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::requireAdmin($pdo))['status']);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::requireOwner($pdo))['status']);

        // Admin without 2FA rejected with requires2faSetup
        Auth::establishWebSession((int)$admin['id']);
        $admNo2fa = TestHelper::captureHttp(fn () => Auth::requireAdmin($pdo));
        $this->assertSame(403, $admNo2fa['status']);
        $this->assertTrue($admNo2fa['payload']['requires2faSetup']);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::requireOwner($pdo))['status']);

        // Enable 2FA for admin -> passes requireAdmin, fails requireOwner
        $pdo->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => $admin['id']]);
        $this->resetAuthContext();
        $this->assertSame((int)$admin['id'], Auth::requireAdmin($pdo)['id']);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::requireOwner($pdo))['status']);

        // Owner via Bearer token -> rejected for requireOwner (requires web session)
        $pdo->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => $owner['id']]);
        $ownerTok = Auth::issueApiToken($pdo, (int)$owner['id'], 'Owner Phone');
        $_SERVER['HTTP_AUTHORIZATION'] = 'Bearer ' . $ownerTok['token'];
        $this->resetAuthContext();
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::requireOwner($pdo))['status']);

        // Owner via web session without 2FA -> requires2faSetup
        unset($_SERVER['HTTP_AUTHORIZATION']);
        $pdo->prepare('UPDATE users SET totp_enabled = 0 WHERE id = :id')->execute([':id' => $owner['id']]);
        Auth::establishWebSession((int)$owner['id']);
        $ownNo2fa = TestHelper::captureHttp(fn () => Auth::requireOwner($pdo));
        $this->assertSame(403, $ownNo2fa['status']);
        $this->assertTrue($ownNo2fa['payload']['requires2faSetup']);

        // Owner via web session with 2FA -> succeeds
        $pdo->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => $owner['id']]);
        $this->resetAuthContext();
        $this->assertSame((int)$owner['id'], Auth::requireOwner($pdo)['id']);
    }

    public function testAuthSecretEncryptionAndTwoFactorChallengeFlow(): void
    {
        $pdo = TestHelper::pdo();

        // Without key in non-production -> raw passthrough
        $this->overrideConfig(['app_encryption_key' => '', 'app_env' => 'testing']);
        $this->assertSame('JBSWY3DPEHPK3PXP', Auth::encryptSecretIfPossible('JBSWY3DPEHPK3PXP'));
        $this->assertSame('JBSWY3DPEHPK3PXP', Auth::decryptSecretIfNeeded('JBSWY3DPEHPK3PXP'));
        $this->assertNull(Auth::decryptSecretIfNeeded(null));
        $this->assertNull(Auth::decryptSecretIfNeeded(''));

        // Without key in production -> HTTP 500
        $this->overrideConfig(['app_encryption_key' => '', 'app_env' => 'production']);
        $prodErr = TestHelper::captureHttp(fn () => Auth::encryptSecretIfPossible('JBSWY3DPEHPK3PXP'));
        $this->assertSame(500, $prodErr['status']);

        // With key -> encrypted with enc:v1: and transparently decrypted
        $this->overrideConfig(['app_encryption_key' => Crypto::generateKeyHex(), 'app_env' => 'testing']);
        $secret = Totp::generateSecret();
        $enc = Auth::encryptSecretIfPossible($secret);
        $this->assertStringStartsWith('enc:v1:', $enc);
        $this->assertSame($secret, Auth::decryptSecretIfNeeded($enc));

        $recoveryCodes = Totp::generateRecoveryCodes(2);
        $hashes = array_map([Totp::class, 'hashRecoveryCode'], $recoveryCodes);
        $user = TestHelper::createUser('2fa@example.com', 'twofauser', 'admin');
        $pdo->prepare('UPDATE users SET totp_enabled = 1, totp_secret = :s, totp_recovery_hashes_json = :r WHERE id = :id')
            ->execute([':s' => $enc, ':r' => json_encode($hashes), ':id' => $user['id']]);

        // Missing args -> 400
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::verifyAndConsumeTwoFactorChallenge($pdo, '', ''))['status']);

        // Valid TOTP challenge
        $chal = Auth::createTwoFactorChallenge($pdo, (int)$user['id'], 'api', 'Test Device');
        $this->assertStringStartsWith('2fa_', $chal);
        $badCode = TestHelper::captureHttp(fn () => Auth::verifyAndConsumeTwoFactorChallenge($pdo, $chal, '000000'));
        $this->assertSame(401, $badCode['status']);

        $res = Auth::verifyAndConsumeTwoFactorChallenge($pdo, $chal, Totp::getCode($secret));
        $this->assertSame('api', $res['channel']);
        $this->assertSame('Test Device', $res['deviceName']);
        $this->assertFalse($res['usedRecoveryCode']);

        // Single-use: reusing challenge fails with 401
        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::verifyAndConsumeTwoFactorChallenge($pdo, $chal, Totp::getCode($secret)))['status']);

        // Recovery code consumes one hash and leaves the other
        $chal2 = Auth::createTwoFactorChallenge($pdo, (int)$user['id'], 'web', null);
        $res2 = Auth::verifyAndConsumeTwoFactorChallenge($pdo, $chal2, strtolower($recoveryCodes[0]));
        $this->assertTrue($res2['usedRecoveryCode']);
        $this->assertSame('web', $res2['channel']);
        $remaining = json_decode((string)$res2['user']['totp_recovery_hashes_json'], true);
        $this->assertCount(1, $remaining);
        $this->assertSame($hashes[1], $remaining[0]);

        // Suspended user challenge -> 403
        $chal3 = Auth::createTwoFactorChallenge($pdo, (int)$user['id'], 'web', null);
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => $user['id']]);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::verifyAndConsumeTwoFactorChallenge($pdo, $chal3, Totp::getCode($secret)))['status']);
    }

    public function testAuthProEntitlementsAndPublicUser(): void
    {
        $pdo = TestHelper::pdo();
        $tiersEnabled = Auth::proTiersEnabled();
        $this->assertIsBool($tiersEnabled);

        $owner = TestHelper::createUser('po@example.com', 'po_user', 'owner', 'free');
        $pro = TestHelper::createUser('pp@example.com', 'pp_user', 'user', 'pro');
        $free = TestHelper::createUser('pf@example.com', 'pf_user', 'user', 'free');
        $pdo->prepare('UPDATE users SET can_sell_cards = 1 WHERE id = :id')->execute([':id' => $pro['id']]);
        $pro['can_sell_cards'] = 1;

        $this->assertTrue(Auth::isProUser($owner, $pdo));
        $this->assertTrue(Auth::isProUser($pro, $pdo));
        $this->assertSame(!$tiersEnabled, Auth::isProUser($free, $pdo));
        $this->assertTrue(Auth::isProUser(array_merge($free, ['has_active_subscription' => 1]), $pdo));

        $this->assertFalse(Auth::canSellCards(null));
        $this->assertFalse(Auth::canSellCards($free));
        $this->assertTrue(Auth::canSellCards($pro));
        $this->assertTrue(Auth::canSellCards(['canSellCards' => true]));

        $pub = Auth::publicUser($pro, $pdo);
        $this->assertSame('pro', $pub['plan']);
        $this->assertTrue($pub['isPro']);
        $this->assertTrue($pub['canSellCards']);
        $this->assertTrue($pub['entitlements']['canSellDigitalCards']);
        $this->assertArrayHasKey('displaySettings', $pub);
        $this->assertArrayNotHasKey('password_hash', $pub);
    }

    public function testAuthNormalizeDisplaySettings(): void
    {
        $defaults = Auth::normalizeDisplaySettings(null);
        $this->assertSame('dark', $defaults['theme']);
        $this->assertSame('contain', $defaults['imageFit']);
        $this->assertSame(1.0, $defaults['boardFontScale']);
        $this->assertFalse($defaults['showNumberOnOverlay']);
        $this->assertTrue($defaults['includeCurrentInHistory']);
        $this->assertTrue($defaults['enableBingoFlash']);
        $this->assertFalse($defaults['showVerifiedCardOnDisplay']);
        $this->assertFalse($defaults['disqualifyOnFalseBingo']);
        $this->assertSame('BINGO', $defaults['bingoMessage']);
        $this->assertSame('#fbbf24', $defaults['bingoColor']);
        $this->assertSame(0.65, $defaults['bingoFlashSpeed']);
        $this->assertSame('No Bingo', $defaults['noBingoMessage']);
        $this->assertSame('#f87171', $defaults['noBingoColor']);
        $this->assertSame(0, $defaults['cardPriceCents']);
        $this->assertSame(1, $defaults['maxCardsPerPlayer']);
        $this->assertSame('', $defaults['castAppId']);

        // Clamping, hex validation, booleans, truncation, castAppId
        $custom = Auth::normalizeDisplaySettings([
            'theme' => 'hall',
            'imageFit' => 'cover',
            'boardFontScale' => 5.0,
            'bingoFlashSpeed' => 0.01,
            'showNumberOnOverlay' => true,
            'includeCurrentInHistory' => false,
            'enableBingoFlash' => false,
            'showVerifiedCardOnDisplay' => true,
            'disqualifyOnFalseBingo' => true,
            'bingoMessage' => str_repeat('X', 60),
            'bingoColor' => '#AABBCC',
            'noBingoMessage' => '   ',
            'noBingoColor' => 'not-hex',
            'cardPriceCents' => 50,
            'maxCardsPerPlayer' => 99,
            'castAppId' => 'ab-12 cd34',
        ], true);
        $this->assertSame('hall', $custom['theme']);
        $this->assertSame('cover', $custom['imageFit']);
        $this->assertSame(2.0, $custom['boardFontScale']);
        $this->assertSame(0.15, $custom['bingoFlashSpeed']);
        $this->assertTrue($custom['showNumberOnOverlay']);
        $this->assertFalse($custom['includeCurrentInHistory']);
        $this->assertFalse($custom['enableBingoFlash']);
        $this->assertTrue($custom['showVerifiedCardOnDisplay']);
        $this->assertTrue($custom['disqualifyOnFalseBingo']);
        $this->assertSame(40, strlen($custom['bingoMessage']));
        $this->assertSame('#aabbcc', $custom['bingoColor']);
        $this->assertSame('No Bingo', $custom['noBingoMessage']);
        $this->assertSame('#f87171', $custom['noBingoColor']);
        $this->assertSame(100, $custom['cardPriceCents'], 'Paid card price clamped to $1.00 min');
        $this->assertSame(20, $custom['maxCardsPerPlayer']);
        $this->assertSame('AB12CD34', $custom['castAppId']);

        // Upper bound & lower bound & invalid theme/imageFit/castAppId
        $bounds = Auth::normalizeDisplaySettings([
            'theme' => 'neon',
            'imageFit' => 'stretch',
            'boardFontScale' => 0.1,
            'bingoFlashSpeed' => 10.0,
            'cardPriceCents' => 999999,
            'maxCardsPerPlayer' => 0,
            'castAppId' => 'AB',
        ], true);
        $this->assertSame('dark', $bounds['theme']);
        $this->assertSame('contain', $bounds['imageFit']);
        $this->assertSame(0.5, $bounds['boardFontScale']);
        $this->assertSame(3.0, $bounds['bingoFlashSpeed']);
        $this->assertSame(50000, $bounds['cardPriceCents']);
        $this->assertSame(1, $bounds['maxCardsPerPlayer']);
        $this->assertSame('', $bounds['castAppId']);

        // canSellDigitalCards = false forces cardPriceCents to 0
        $noSell = Auth::normalizeDisplaySettings(['cardPriceCents' => 500], false);
        $this->assertSame(0, $noSell['cardPriceCents']);
    }

    public function testAuthPasswordResetAndEmailVerificationTokens(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('reset@example.com', 'resetuser', 'user', 'free', 'OldPass123!');
        $pdo->prepare('UPDATE users SET email_verified_at = NULL WHERE id = :id')->execute([':id' => $user['id']]);
        $apiTok = Auth::issueApiToken($pdo, (int)$user['id'], 'Phone');
        Auth::establishWebSession((int)$user['id']);

        // Password reset validation errors
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::resetPasswordWithToken($pdo, '', 'NewPass123!'))['status']);
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::resetPasswordWithToken($pdo, 'pw_invalid', 'short'))['status']);
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::resetPasswordWithToken($pdo, 'pw_nonexistent', 'NewPass123!'))['status']);

        // Successful password reset revokes API tokens & clears session
        $pwToken = Auth::createPasswordResetToken($pdo, (int)$user['id']);
        $this->assertStringStartsWith('pw_', $pwToken);
        Auth::resetPasswordWithToken($pdo, $pwToken, 'NewPass456!');

        $newUser = Auth::verifyCredentials($pdo, 'resetuser', 'NewPass456!');
        $this->assertSame((int)$user['id'], (int)$newUser['id']);

        $tokCount = (int)$pdo->query('SELECT COUNT(*) FROM user_api_tokens WHERE user_id = ' . (int)$user['id'])->fetchColumn();
        $this->assertSame(0, $tokCount);

        // Reuse rejected
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::resetPasswordWithToken($pdo, $pwToken, 'AnotherPass789!'))['status']);

        // Email verification
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::verifyEmailWithToken($pdo, ''))['status']);
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::verifyEmailWithToken($pdo, 'ev_bogus'))['status']);

        $evToken = Auth::createEmailVerificationToken($pdo, (int)$user['id']);
        $this->assertStringStartsWith('ev_', $evToken);
        Auth::verifyEmailWithToken($pdo, $evToken);

        $verifiedAt = $pdo->query('SELECT email_verified_at FROM users WHERE id = ' . (int)$user['id'])->fetchColumn();
        $this->assertNotEmpty($verifiedAt);

        // Reuse rejected
        $this->assertSame(400, TestHelper::captureHttp(fn () => Auth::verifyEmailWithToken($pdo, $evToken))['status']);
    }

    public function testAuthHandoffTokensWebAndApp(): void
    {
        $pdo = TestHelper::pdo();
        $user = TestHelper::createUser('ho@example.com', 'houser', 'user');

        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::redeemWebHandoffToken($pdo, 'bad'))['status']);
        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::redeemAppHandoffToken($pdo, 'bad'))['status']);

        // Web handoff success + single-use
        $webTok = Auth::createWebHandoffToken($pdo, (int)$user['id'], 42);
        $this->assertStringStartsWith('ho_', $webTok);
        $webRes = Auth::redeemWebHandoffToken($pdo, $webTok);
        $this->assertSame(42, $webRes['libraryId']);
        $this->assertSame((int)$user['id'], $webRes['user']['id']);
        $this->assertNotEmpty($webRes['csrfToken']);
        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::redeemWebHandoffToken($pdo, $webTok))['status']);

        // App handoff success + single-use
        $appTok = Auth::createWebHandoffToken($pdo, (int)$user['id'], 99);
        $appRes = Auth::redeemAppHandoffToken($pdo, $appTok, 'Tablet');
        $this->assertStringStartsWith('bs_', $appRes['token']);
        $this->assertSame(99, $appRes['libraryId']);
        $this->assertSame('Tablet', $appRes['deviceName']);
        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::redeemAppHandoffToken($pdo, $appTok, 'Tablet'))['status']);

        // Admin with 2FA gets requires2fa challenge on web handoff
        $admin = TestHelper::createUser('hoadmin@example.com', 'hoadmin', 'admin');
        $pdo->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => $admin['id']]);
        $admTok = Auth::createWebHandoffToken($pdo, (int)$admin['id'], 7);
        $admRes = Auth::redeemWebHandoffToken($pdo, $admTok);
        $this->assertTrue($admRes['requires2fa']);
        $this->assertStringStartsWith('2fa_', $admRes['challengeToken']);
    }

    public function testAuthFindOrCreateGoogleUser(): void
    {
        $pdo = TestHelper::pdo();

        // Missing/unverified claims -> 401
        $this->assertSame(401, TestHelper::captureHttp(fn () => Auth::findOrCreateGoogleUser($pdo, [
            'sub' => '',
            'email' => 'g@example.com',
            'emailVerified' => false,
            'name' => 'G',
            'picture' => '',
        ]))['status']);

        // Creates first user as owner
        $created = Auth::findOrCreateGoogleUser($pdo, [
            'sub' => 'google-sub-1',
            'email' => 'g1@example.com',
            'emailVerified' => true,
            'name' => 'Google Owner',
            'picture' => '',
        ], true);
        $this->assertTrue($created['created']);
        $this->assertSame('owner', $created['user']['role']);

        // Subsequent sign-in by sub returns existing user
        $again = Auth::findOrCreateGoogleUser($pdo, [
            'sub' => 'google-sub-1',
            'email' => 'g1@example.com',
            'emailVerified' => true,
            'name' => 'Google Owner',
            'picture' => '',
        ]);
        $this->assertFalse($again['created']);
        $this->assertSame((int)$created['user']['id'], (int)$again['user']['id']);

        // Links existing email account by matching email
        $existing = TestHelper::createUser('linkme@example.com', 'linkuser', 'user');
        $linked = Auth::findOrCreateGoogleUser($pdo, [
            'sub' => 'google-sub-link',
            'email' => 'LINKME@example.com',
            'emailVerified' => true,
            'name' => 'Link Me',
            'picture' => '',
        ]);
        $this->assertFalse($linked['created']);
        $this->assertSame((int)$existing['id'], (int)$linked['user']['id']);
        $this->assertSame('google-sub-link', $linked['user']['google_sub']);

        // Suspended account rejected -> 403
        $pdo->prepare("UPDATE users SET status = 'suspended' WHERE id = :id")->execute([':id' => $existing['id']]);
        $this->assertSame(403, TestHelper::captureHttp(fn () => Auth::findOrCreateGoogleUser($pdo, [
            'sub' => 'google-sub-link',
            'email' => 'linkme@example.com',
            'emailVerified' => true,
            'name' => 'Link Me',
            'picture' => '',
        ]))['status']);
    }

    // =========================================================================
    // GoogleAuth Tests
    // =========================================================================

    public function testGoogleAuthClientId(): void
    {
        $this->overrideConfig(['google_client_id' => '  12345.apps.googleusercontent.com  ']);
        $this->assertSame('12345.apps.googleusercontent.com', GoogleAuth::clientId());
    }

    public function testGoogleAuthFormatAndConfigurationValidation(): void
    {
        $noClient = TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken('a.b.c', ''));
        $this->assertSame(503, $noClient['status']);

        $badFormat = TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken('not-a-jwt', 'client-id'));
        $this->assertSame(401, $badFormat['status']);

        $badJson = TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken('aaa.bbb.ccc', 'client-id'));
        $this->assertSame(401, $badJson['status']);

        // Unsupported alg / missing kid
        $hsHeader = $this->base64UrlEncode((string)json_encode(['alg' => 'HS256', 'kid' => 'k1']));
        $payload = $this->base64UrlEncode((string)json_encode(['sub' => '1']));
        $sig = $this->base64UrlEncode('sig');
        $badAlg = TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken("$hsHeader.$payload.$sig", 'client-id'));
        $this->assertSame(401, $badAlg['status']);

        $noKidHeader = $this->base64UrlEncode((string)json_encode(['alg' => 'RS256']));
        $noKid = TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken("$noKidHeader.$payload.$sig", 'client-id'));
        $this->assertSame(401, $noKid['status']);
    }

    public function testGoogleAuthRs256VerificationWithMockJwks(): void
    {
        $keyPair = $this->generateTestRsaKeyAndJwk('test-kid-1');
        $otherKey = $this->generateTestRsaKeyAndJwk('test-kid-1');
        $this->writeMockJwksCache([$keyPair['jwk']]);

        $clientId = 'my-client-id.apps.googleusercontent.com';
        $validPayload = [
            'iss' => 'https://accounts.google.com',
            'aud' => $clientId,
            'exp' => time() + 600,
            'nbf' => time() - 60,
            'sub' => '109876543210',
            'email' => ' Player@Example.com ',
            'email_verified' => true,
            'name' => 'Bingo Player',
            'picture' => 'https://example.com/pic.png',
        ];

        // Valid RS256 token succeeds
        $validJwt = $this->signTestJwt($keyPair['privateKey'], $validPayload, 'test-kid-1');
        $claims = GoogleAuth::verifyIdToken($validJwt, $clientId);
        $this->assertSame('109876543210', $claims['sub']);
        $this->assertSame('player@example.com', $claims['email']);
        $this->assertTrue($claims['emailVerified']);
        $this->assertSame('Bingo Player', $claims['name']);

        // Alternate valid issuer
        $altIssJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['iss' => 'accounts.google.com']));
        $this->assertSame('player@example.com', GoogleAuth::verifyIdToken($altIssJwt, $clientId)['email']);

        // Bad issuer -> 401
        $badIssJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['iss' => 'https://evil.example.com']));
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($badIssJwt, $clientId))['status']);

        // Bad audience -> 401
        $badAudJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['aud' => 'wrong-client']));
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($badAudJwt, $clientId))['status']);

        // Expired token -> 401
        $expJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['exp' => time() - 120]));
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($expJwt, $clientId))['status']);

        // Not-yet-valid token -> 401
        $nbfJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['nbf' => time() + 600]));
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($nbfJwt, $clientId))['status']);

        // Unverified email -> 403
        $unverJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['email_verified' => false]));
        $this->assertSame(403, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($unverJwt, $clientId))['status']);

        // Invalid email -> 401
        $badEmailJwt = $this->signTestJwt($keyPair['privateKey'], array_merge($validPayload, ['email' => 'not-an-email']));
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($badEmailJwt, $clientId))['status']);

        // Bad signature (signed with different RSA key) -> 401
        $badSigJwt = $this->signTestJwt($otherKey['privateKey'], $validPayload, 'test-kid-1');
        $this->assertSame(401, TestHelper::captureHttp(fn () => GoogleAuth::verifyIdToken($badSigJwt, $clientId))['status']);
    }

    // =========================================================================
    // StripeClient Tests
    // =========================================================================

    public function testStripeClientIsConfiguredAndUnconfiguredErrors(): void
    {
        $pdo = TestHelper::pdo();
        $this->assertFalse(StripeClient::isConfigured($pdo));

        $checkoutArgs = [
            'productName' => 'Bingo Card',
            'unitAmountCents' => 500,
            'quantity' => 1,
            'successUrl' => 'https://example.com/ok',
            'cancelUrl' => 'https://example.com/cancel',
        ];

        // Each API method throws when unconfigured
        foreach ([
            fn () => StripeClient::createCheckoutSession($pdo, $checkoutArgs),
            fn () => StripeClient::createBillingPortalSession($pdo, 'cus_123', 'https://example.com/return'),
            fn () => StripeClient::cancelSubscriptionAtPeriodEnd($pdo, 'sub_123'),
            fn () => StripeClient::cancelSubscriptionImmediately($pdo, 'sub_123'),
        ] as $call) {
            try {
                $call();
                $this->fail('Expected RuntimeException when Stripe is not configured');
            } catch (\RuntimeException $e) {
                $this->assertStringContainsString('not configured', $e->getMessage());
            }
        }

        // Configured with sk_ + pk_
        $this->configureDummyStripe('sk_test_abc', 'pk_test_xyz');
        $this->assertTrue(StripeClient::isConfigured($pdo));

        // Configured with restricted key rk_ + pk_
        $this->configureDummyStripe('rk_test_abc', 'pk_test_xyz');
        $this->assertTrue(StripeClient::isConfigured($pdo));

        // Empty lineItems array throws before making HTTP call
        try {
            StripeClient::createCheckoutSession($pdo, [
                'lineItems' => ['not-an-array'],
                'successUrl' => 'https://example.com/ok',
                'cancelUrl' => 'https://example.com/cancel',
            ]);
            $this->fail('Expected RuntimeException for empty line items');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('line item', $e->getMessage());
        }
    }

    public function testStripeWebhookSignatureVerification(): void
    {
        $secret = 'whsec_test_signing_secret_123';
        $payload = '{"id":"evt_123","type":"checkout.session.completed"}';
        $ts = time();
        $sig = hash_hmac('sha256', $ts . '.' . $payload, $secret);

        // Valid signature
        $header = "t={$ts},v1={$sig}";
        $this->assertTrue(StripeClient::verifyWebhookSignature($payload, $header, $secret));

        // Multiple v1 signatures (key rotation)
        $headerMulti = "t={$ts},v1=deadbeef,v1={$sig}";
        $this->assertTrue(StripeClient::verifyWebhookSignature($payload, $headerMulti, $secret));

        // Expired timestamp (>300s ago)
        $oldTs = $ts - 301;
        $oldSig = hash_hmac('sha256', $oldTs . '.' . $payload, $secret);
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, "t={$oldTs},v1={$oldSig}", $secret));

        // Future timestamp (>300s ahead)
        $futureTs = $ts + 600;
        $futureSig = hash_hmac('sha256', $futureTs . '.' . $payload, $secret);
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, "t={$futureTs},v1={$futureSig}", $secret));

        // Tampered payload
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload . ' ', $header, $secret));

        // Wrong secret
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, $header, 'whsec_wrong'));

        // Missing / empty / malformed header or secret
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, '', $secret));
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, $header, ''));
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, 'v1=' . $sig, $secret));
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, "t=notadigit,v1={$sig}", $secret));
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, "t={$ts},garbage", $secret));
        $this->assertFalse(StripeClient::verifyWebhookSignature($payload, "t={$ts},v1=", $secret));
    }
}
