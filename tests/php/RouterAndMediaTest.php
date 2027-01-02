<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Auth;
use BingoStudio\Config;
use BingoStudio\Crypto;
use BingoStudio\CuratedMedia;
use BingoStudio\Http;
use BingoStudio\Mailer;
use PHPUnit\Framework\TestCase;

final class RouterAndMediaTest extends TestCase
{
    /** @var array<string, mixed>|null */
    private ?array $originalConfigCache = null;

    /** @var array<int, string> */
    private array $createdCuratedDirs = [];

    protected function setUp(): void
    {
        $this->resetAuthContext();
        $this->resetSuperglobals();
        if (session_status() === PHP_SESSION_ACTIVE) {
            $_SESSION = [];
        }
        $this->originalConfigCache = $this->getConfigCache();
        $this->createdCuratedDirs = [];
    }

    protected function tearDown(): void
    {
        $this->resetAuthContext();
        $this->resetSuperglobals();
        if (session_status() === PHP_SESSION_ACTIVE) {
            $_SESSION = [];
        }
        if ($this->originalConfigCache !== null) {
            $this->setConfigCache($this->originalConfigCache);
        }
        foreach ($this->createdCuratedDirs as $dir) {
            $this->removeDirectoryRecursive($dir);
        }
        Http::$rawBodyOverride = null;
        Http::$throwOnJson = true;
    }

    // ==================== HELPERS ====================

    private function resetAuthContext(): void
    {
        $ref = new \ReflectionProperty(Auth::class, 'cachedContext');
        $ref->setAccessible(true);
        $ref->setValue(null, null);
    }

    /** @return array<string, mixed>|null */
    private function getConfigCache(): ?array
    {
        $ref = new \ReflectionProperty(Config::class, 'cache');
        $ref->setAccessible(true);
        $val = $ref->getValue(null);
        return is_array($val) ? $val : null;
    }

    /** @param array<string, mixed> $cfg */
    private function setConfigCache(array $cfg): void
    {
        $ref = new \ReflectionProperty(Config::class, 'cache');
        $ref->setAccessible(true);
        $ref->setValue(null, $cfg);
    }

    private function injectEncryptionKey(): string
    {
        $key = Crypto::generateKeyHex();
        $cfg = $this->getConfigCache() ?? Config::load();
        $cfg['app_encryption_key'] = $key;
        $this->setConfigCache($cfg);
        return $key;
    }

    private function resetSuperglobals(): void
    {
        $_GET = [];
        $_POST = [];
        $_COOKIE = [];
        $_FILES = [];
        unset(
            $_SERVER['REQUEST_METHOD'],
            $_SERVER['PATH_INFO'],
            $_SERVER['REQUEST_URI'],
            $_SERVER['SCRIPT_NAME'],
            $_SERVER['HTTP_AUTHORIZATION'],
            $_SERVER['REDIRECT_HTTP_AUTHORIZATION'],
            $_SERVER['HTTP_X_CSRF_TOKEN'],
            $_SERVER['HTTP_HOST'],
            $_SERVER['HTTP_STRIPE_SIGNATURE']
        );
    }

    private function removeDirectoryRecursive(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $items = @scandir($dir) ?: [];
        foreach ($items as $item) {
            if ($item === '.' || $item === '..') {
                continue;
            }
            $full = $dir . DIRECTORY_SEPARATOR . $item;
            if (is_dir($full)) {
                $this->removeDirectoryRecursive($full);
            } else {
                @unlink($full);
            }
        }
        @rmdir($dir);
    }

    private function setSetting(string $key, string $value, bool $isSecret = false): void
    {
        $pdo = TestHelper::pdo();
        $stmt = $pdo->prepare(
            'INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES (:k, :v, :s)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), is_secret = VALUES(is_secret)'
        );
        $stmt->execute([':k' => $key, ':v' => $value, ':s' => $isSecret ? 1 : 0]);
    }

    /**
     * Dispatches an HTTP request against the real backend/public/api/v1/index.php
     * in an isolated PHP CLI subprocess.
     *
     * Note: index.php wraps all routes in `catch (\Throwable $e)` which intercepts
     * HttpResponseException when Http::$throwOnJson = true and converts every response
     * into HTTP 500. Running the unmodified router in a subprocess with
     * Http::$rawBodyOverride preserves real HTTP status codes and JSON payloads.
     *
     * @param array<string, mixed>|null $body
     * @param array<string, mixed> $query
     * @param array<string, string> $headers
     * @return array{status: int, payload: array<string, mixed>}
     */
    private function dispatch(
        string $method,
        string $route,
        ?array $body = null,
        array $query = [],
        array $headers = []
    ): array {
        $repoRoot = dirname(__DIR__, 2);
        $bootstrapFile = $repoRoot . '/backend/public/api/v1/bootstrap.php';
        $routerFile = $repoRoot . '/backend/public/api/v1/index.php';
        $statusFile = tempnam(sys_get_temp_dir(), 'bingo_status_');
        $rawBody = $body !== null
            ? (string)json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
            : '';

        $server = [
            'REQUEST_METHOD' => strtoupper($method),
            'SCRIPT_NAME' => '/api/v1/index.php',
            'REQUEST_URI' => '/api/v1' . $route,
            'BINGO_CONFIG_PATH' => (string)(getenv('BINGO_CONFIG_PATH') ?: ($_SERVER['BINGO_CONFIG_PATH'] ?? '')),
        ];
        foreach ($headers as $name => $value) {
            $serverKey = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
            $server[$serverKey] = $value;
        }
        $get = array_merge($query, ['route' => $route]);

        $pcovOutFile = getenv('BINGO_CAPTURE_ROUTER_PCOV') === '1'
            ? ($repoRoot . '/coverage/router-pcov.json')
            : '';
        $runnerScript = sprintf(
            '<?php
            declare(strict_types=1);
            $__pcovOut = %s;
            if ($__pcovOut !== "" && extension_loaded("pcov")) {
                \\pcov\\start();
            }
            $_SERVER = array_merge($_SERVER, %s);
            $_GET = %s;
            $_POST = [];
            $_COOKIE = [];
            $_FILES = [];
            register_shutdown_function(static function () use ($__pcovOut): void {
                $code = http_response_code();
                file_put_contents(%s, (string)(is_int($code) && $code > 0 ? $code : 200));
                if ($__pcovOut !== "" && extension_loaded("pcov")) {
                    \\pcov\\stop();
                    $data = \\pcov\\collect(\\pcov\\all);
                    $existing = [];
                    if (is_file($__pcovOut)) {
                        $dec = json_decode((string)@file_get_contents($__pcovOut), true);
                        if (is_array($dec)) { $existing = $dec; }
                    }
                    foreach ($data as $file => $lines) {
                        $norm = str_replace("\\\\", "/", (string)$file);
                        if (!str_ends_with($norm, "/backend/public/api/v1/index.php") && !str_ends_with($norm, "/backend/public/api/v1/bootstrap.php")) {
                            continue;
                        }
                        if (!isset($existing[$norm]) || !is_array($existing[$norm])) {
                            $existing[$norm] = [];
                        }
                        foreach ($lines as $ln => $hit) {
                            if ($hit > 0) {
                                $k = (string)$ln;
                                $existing[$norm][$k] = (int)($existing[$norm][$k] ?? 0) + 1;
                            }
                        }
                    }
                    @file_put_contents($__pcovOut, json_encode($existing));
                }
            });
            require_once %s;
            \\BingoStudio\\Http::$throwOnJson = false;
            \\BingoStudio\\Http::$rawBodyOverride = %s;
            require %s;
            ',
            var_export($pcovOutFile, true),
            var_export($server, true),
            var_export($get, true),
            var_export((string)$statusFile, true),
            var_export($bootstrapFile, true),
            var_export($rawBody, true),
            var_export($routerFile, true)
        );

        $scriptFile = tempnam(sys_get_temp_dir(), 'bingo_route_');
        file_put_contents((string)$scriptFile, $runnerScript);

        $descriptors = [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ];
        $cmd = [PHP_BINARY];
        if ($pcovOutFile !== '') {
            $cmd[] = '-d';
            $cmd[] = 'pcov.enabled=1';
            $cmd[] = '-d';
            $cmd[] = 'pcov.directory=' . $repoRoot . '/backend/public/api/v1';
        }
        $cmd[] = (string)$scriptFile;
        $proc = proc_open($cmd, $descriptors, $pipes);
        if (!is_resource($proc)) {
            @unlink((string)$scriptFile);
            @unlink((string)$statusFile);
            throw new \RuntimeException('Failed to spawn PHP router subprocess.');
        }
        fclose($pipes[0]);
        $stdout = (string)stream_get_contents($pipes[1]);
        $stderr = (string)stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $exitCode = proc_close($proc);

        $status = (int)trim((string)@file_get_contents((string)$statusFile));
        @unlink((string)$scriptFile);
        @unlink((string)$statusFile);

        $decoded = json_decode($stdout, true);
        if (!is_array($decoded)) {
            throw new \RuntimeException(
                "Router subprocess returned non-JSON (exit={$exitCode}, status={$status}) for {$method} {$route}.\nSTDOUT: {$stdout}\nSTDERR: {$stderr}"
            );
        }

        return ['status' => $status, 'payload' => $decoded];
    }

    private function loginBearer(string $login, string $password): string
    {
        $res = $this->dispatch('POST', '/auth/token-login', [
            'login' => $login,
            'password' => $password,
            'deviceName' => 'PHPUnit Runner',
        ]);
        $this->assertSame(200, $res['status']);
        return (string)$res['payload']['token'];
    }

    // ==================== CURATED MEDIA TESTS ====================

    public function testCuratedMediaWebRootAndBaseDir(): void
    {
        $webRoot = CuratedMedia::webRoot();
        $this->assertStringEndsWith('web', str_replace('\\', '/', $webRoot));
        $this->assertSame(
            $webRoot . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'curated',
            CuratedMedia::curatedBaseDir()
        );
    }

    public function testCuratedMediaEnsureDirSanitizesTraversalAndWritesHtaccess(): void
    {
        $slug = '../../etc/phpunit-media-' . bin2hex(random_bytes(4));
        $target = CuratedMedia::ensureCuratedDir($slug);
        $this->createdCuratedDirs[] = $target;

        $this->assertDirectoryExists($target);
        $base = CuratedMedia::curatedBaseDir();
        $this->assertStringStartsWith(realpath($base) . DIRECTORY_SEPARATOR, (string)realpath($target));
        $this->assertStringNotContainsString('..', basename($target));

        $hta = $base . DIRECTORY_SEPARATOR . '.htaccess';
        $this->assertFileExists($hta);
        $rules = (string)file_get_contents($hta);
        $this->assertStringContainsString('Options -Indexes -ExecCGI', $rules);
        $this->assertStringContainsString('php_flag engine off', $rules);
        $this->assertStringContainsString('svg', $rules);
    }

    public function testCuratedMediaEnsureDirEmptySlugFallsBackToCurated(): void
    {
        $base = CuratedMedia::curatedBaseDir();
        $existedBefore = is_dir($base . DIRECTORY_SEPARATOR . 'curated');
        $target = CuratedMedia::ensureCuratedDir('!!!@@@###');
        if (!$existedBefore) {
            $this->createdCuratedDirs[] = $target;
        }
        $this->assertSame('curated', basename($target));
        $this->assertDirectoryExists($target);
    }

    public function testCuratedMediaListImagesFiltersAllowedExtensionsAndFolder(): void
    {
        $folder = 'phpunit-list-' . bin2hex(random_bytes(4));
        $dir = CuratedMedia::ensureCuratedDir($folder);
        $this->createdCuratedDirs[] = $dir;

        file_put_contents($dir . DIRECTORY_SEPARATOR . 'one.png', 'pngdata');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'two.JPG', 'jpgdata');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'three.webp', 'webpdata');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'four.gif', 'gifdata');
        // Disallowed extensions should be ignored
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'bad.php', '<?php echo 1;');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'bad.svg', '<svg></svg>');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'notes.txt', 'hello');
        file_put_contents($dir . DIRECTORY_SEPARATOR . 'page.html', '<html></html>');

        $listed = CuratedMedia::listImages($folder);
        $filenames = array_column($listed, 'filename');
        sort($filenames);

        $this->assertSame(['four.gif', 'one.png', 'three.webp', 'two.JPG'], $filenames);
        foreach ($listed as $item) {
            $this->assertSame($folder, $item['folder']);
            $this->assertSame('assets/curated/' . $folder . '/' . $item['filename'], $item['imageRef']);
            $this->assertGreaterThan(0, $item['size']);
        }

        // Listing all folders also includes our test images
        $all = CuratedMedia::listImages('');
        $allRefs = array_column($all, 'imageRef');
        $this->assertContains('assets/curated/' . $folder . '/one.png', $allRefs);

        // Nonexistent folder returns empty list
        $this->assertSame([], CuratedMedia::listImages('does-not-exist-' . bin2hex(random_bytes(4))));

        // Path traversal input is slugified safely
        $this->assertSame([], CuratedMedia::listImages('../../../etc/passwd'));
    }

    public function testCuratedMediaSanitizeFilename(): void
    {
        $method = new \ReflectionMethod(CuratedMedia::class, 'sanitizeFilename');
        $method->setAccessible(true);

        $this->assertSame('Summer-Party-1.png', $method->invoke(null, 'Summer Party! #1.jpg', 'png'));
        $this->assertMatchesRegularExpression('/^img-[a-f0-9]{8}\.webp$/', (string)$method->invoke(null, '...___---.webp', 'webp'));

        $long = str_repeat('a', 120) . '.gif';
        $sanitized = (string)$method->invoke(null, $long, 'gif');
        $this->assertSame(80 + 4, strlen($sanitized));
        $this->assertStringEndsWith('.gif', $sanitized);
    }

    public function testCuratedMediaHandleUploadErrors(): void
    {
        $folder = 'phpunit-upload-' . bin2hex(random_bytes(4));
        $this->createdCuratedDirs[] = CuratedMedia::curatedBaseDir() . DIRECTORY_SEPARATOR . $folder;

        // 1. No files
        $_FILES = [];
        $res = TestHelper::captureHttp(static fn () => CuratedMedia::handleUpload($folder));
        $this->assertSame(400, $res['status']);
        $this->assertStringContainsString('No image files', (string)$res['payload']['error']);

        // 2. Too many files (>60)
        $_FILES = [
            'files' => [
                'name' => array_fill(0, 61, 'img.png'),
                'tmp_name' => array_fill(0, 61, '/tmp/nonexistent'),
                'error' => array_fill(0, 61, UPLOAD_ERR_NO_FILE),
                'size' => array_fill(0, 61, 0),
            ],
        ];
        $res = TestHelper::captureHttp(static fn () => CuratedMedia::handleUpload($folder));
        $this->assertSame(400, $res['status']);
        $this->assertStringContainsString('60', (string)$res['payload']['error']);

        // 3. Single file with upload error
        $_FILES = [
            'file' => [
                'name' => 'bad.png',
                'tmp_name' => '/tmp/nonexistent',
                'error' => UPLOAD_ERR_PARTIAL,
                'size' => 123,
            ],
        ];
        $res = TestHelper::captureHttp(static fn () => CuratedMedia::handleUpload($folder));
        $this->assertSame(400, $res['status']);
        $this->assertStringContainsString('No valid image files', (string)$res['payload']['error']);

        // 4. Multi file where tmp_name is not an uploaded file
        $tmp = tempnam(sys_get_temp_dir(), 'bingo_curated_');
        file_put_contents((string)$tmp, 'fake');
        try {
            $_FILES = [
                'files' => [
                    'name' => ['fake.png'],
                    'tmp_name' => [(string)$tmp],
                    'error' => [UPLOAD_ERR_OK],
                    'size' => [4],
                ],
            ];
            $res = TestHelper::captureHttp(static fn () => CuratedMedia::handleUpload($folder));
            $this->assertSame(400, $res['status']);
            $this->assertStringContainsString('No valid image files', (string)$res['payload']['error']);
        } finally {
            @unlink((string)$tmp);
        }
    }

    public function testCuratedMediaNormalizeMaxResolutionAndProcessStore(): void
    {
        foreach ([0, 480, 720, 1080, 1440, 2160] as $allowed) {
            $this->assertSame($allowed, CuratedMedia::normalizeMaxResolution($allowed));
            $this->assertSame($allowed, CuratedMedia::normalizeMaxResolution((string)$allowed));
        }
        $this->assertSame(CuratedMedia::DEFAULT_MAX_RESOLUTION, CuratedMedia::normalizeMaxResolution(null));
        $this->assertSame(CuratedMedia::DEFAULT_MAX_RESOLUTION, CuratedMedia::normalizeMaxResolution(''));
        $this->assertSame(CuratedMedia::DEFAULT_MAX_RESOLUTION, CuratedMedia::normalizeMaxResolution(9999));

        $folder = 'phpunit-res-' . bin2hex(random_bytes(4));
        $dir = CuratedMedia::ensureCuratedDir($folder);
        $this->createdCuratedDirs[] = $dir;

        // 1x1 PNG (below any cap) — should store directly without creating originals/
        $tinyPng = base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            true
        );
        $srcTiny = tempnam(sys_get_temp_dir(), 'bingo_tiny_');
        file_put_contents((string)$srcTiny, (string)$tinyPng);
        try {
            $stored = CuratedMedia::processAndStoreImage((string)$srcTiny, $dir, 'tiny.png', 'image/png', 480, false);
            $this->assertFalse($stored['downsampled']);
            $this->assertNull($stored['originalPath']);
            $this->assertFileExists($dir . DIRECTORY_SEPARATOR . 'tiny.png');
            $this->assertDirectoryDoesNotExist($dir . DIRECTORY_SEPARATOR . 'originals');
        } finally {
            @unlink((string)$srcTiny);
        }

        // If GD is available, verify high-res image is preserved in originals/ and downsampled in main dir
        if (function_exists('imagecreatetruecolor') && function_exists('imagepng')) {
            $srcLarge = tempnam(sys_get_temp_dir(), 'bingo_large_');
            $im = imagecreatetruecolor(2000, 1000);
            imagepng($im, (string)$srcLarge);
            imagedestroy($im);
            try {
                $stored = CuratedMedia::processAndStoreImage((string)$srcLarge, $dir, 'banner.png', 'image/png', 720, false);
                $this->assertTrue($stored['downsampled']);
                $this->assertSame(720, $stored['width']);
                $this->assertSame(360, $stored['height']);
                $this->assertSame(2000, $stored['originalWidth']);
                $this->assertSame(1000, $stored['originalHeight']);
                $this->assertFileExists($dir . DIRECTORY_SEPARATOR . 'originals' . DIRECTORY_SEPARATOR . 'banner.png');
                $this->assertFileExists($dir . DIRECTORY_SEPARATOR . 'banner.png');

                $origInfo = getimagesize($dir . DIRECTORY_SEPARATOR . 'originals' . DIRECTORY_SEPARATOR . 'banner.png');
                $downInfo = getimagesize($dir . DIRECTORY_SEPARATOR . 'banner.png');
                $this->assertSame(2000, $origInfo[0]);
                $this->assertSame(1000, $origInfo[1]);
                $this->assertSame(720, $downInfo[0]);
                $this->assertSame(360, $downInfo[1]);
            } finally {
                @unlink((string)$srcLarge);
            }
        }
    }

    // ==================== MAILER TESTS ====================

    public function testMailerIsConfiguredAcrossProviders(): void
    {
        TestHelper::resetDatabase();
        $pdo = TestHelper::pdo();
        $this->injectEncryptionKey();

        // Empty config
        $this->assertFalse(Mailer::isConfigured($pdo));

        // Invalid from address
        $this->setSetting('emailFromAddress', 'not-an-email');
        $this->setSetting('emailProvider', 'smtp');
        $this->setSetting('emailHost', 'smtp.example.com');
        $this->assertFalse(Mailer::isConfigured($pdo));

        // Valid SMTP
        $this->setSetting('emailFromAddress', 'noreply@example.com');
        $this->assertTrue(Mailer::isConfigured($pdo));

        // SMTP missing host
        $this->setSetting('emailHost', '');
        $this->assertFalse(Mailer::isConfigured($pdo));

        // SendGrid requires encrypted password (API key)
        $this->setSetting('emailProvider', 'sendgrid');
        $this->assertFalse(Mailer::isConfigured($pdo));
        $this->setSetting('emailPassword', Crypto::encrypt('SG.fake-key'), true);
        $this->assertTrue(Mailer::isConfigured($pdo));

        // Postmark requires password (server token)
        $this->setSetting('emailProvider', 'postmark');
        $this->assertTrue(Mailer::isConfigured($pdo));
        $this->setSetting('emailPassword', '', true);
        $this->assertFalse(Mailer::isConfigured($pdo));

        // Mailgun requires both host and password
        $this->setSetting('emailProvider', 'mailgun');
        $this->setSetting('emailPassword', Crypto::encrypt('key-fake'), true);
        $this->setSetting('emailHost', '');
        $this->assertFalse(Mailer::isConfigured($pdo));
        $this->setSetting('emailHost', 'mg.example.com');
        $this->assertTrue(Mailer::isConfigured($pdo));

        // Unsupported provider
        $this->setSetting('emailProvider', 'carrier-pigeon');
        $this->assertFalse(Mailer::isConfigured($pdo));
    }

    public function testMailerSendValidationAndUnreachableSmtp(): void
    {
        TestHelper::resetDatabase();
        $pdo = TestHelper::pdo();

        // Invalid recipient
        try {
            Mailer::send($pdo, 'bad-email', 'Subj', '<p>Hi</p>', 'Hi');
            $this->fail('Expected RuntimeException for invalid recipient email.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('Invalid recipient', $e->getMessage());
        }

        // Unconfigured gateway
        try {
            Mailer::send($pdo, 'user@example.com', 'Subj', '<p>Hi</p>', 'Hi');
            $this->fail('Expected RuntimeException for unconfigured mailer.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('not configured', $e->getMessage());
        }

        // Unreachable local SMTP port fails cleanly without sending real mail
        $this->setSetting('emailProvider', 'smtp');
        $this->setSetting('emailFromAddress', 'noreply@example.com');
        $this->setSetting('emailFromName', '');
        $this->setSetting('emailHost', '127.0.0.1');
        $this->setSetting('emailPort', '1');
        $this->setSetting('emailEncryption', 'none');

        try {
            Mailer::send($pdo, 'user@example.com', 'Test', '<p>Body</p>', 'Body');
            $this->fail('Expected RuntimeException for unreachable SMTP.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('SMTP connection failed', $e->getMessage());
        }
    }

    public function testMailerMailgunUrlValidation(): void
    {
        TestHelper::resetDatabase();
        $pdo = TestHelper::pdo();
        $this->injectEncryptionKey();

        $this->setSetting('emailProvider', 'mailgun');
        $this->setSetting('emailFromAddress', 'noreply@example.com');
        $this->setSetting('emailPassword', Crypto::encrypt('key-fake'), true);

        // Non-Mailgun URL rejected
        $this->setSetting('emailHost', 'https://evil.example.com/v3/domain');
        try {
            Mailer::send($pdo, 'user@example.com', 'Test', '<p>Body</p>', 'Body');
            $this->fail('Expected RuntimeException for untrusted Mailgun URL.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('https://api.mailgun.net', $e->getMessage());
        }

        // Path traversal rejected
        $this->setSetting('emailHost', 'https://api.mailgun.net/v3/../evil');
        try {
            Mailer::send($pdo, 'user@example.com', 'Test', '<p>Body</p>', 'Body');
            $this->fail('Expected RuntimeException for Mailgun path traversal.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('Invalid Mailgun endpoint path', $e->getMessage());
        }

        // Empty path rejected
        $this->setSetting('emailHost', 'https://api.eu.mailgun.net/');
        try {
            Mailer::send($pdo, 'user@example.com', 'Test', '<p>Body</p>', 'Body');
            $this->fail('Expected RuntimeException for empty Mailgun path.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('Invalid Mailgun endpoint path', $e->getMessage());
        }
    }

    public function testMailerEncodeHeader(): void
    {
        $method = new \ReflectionMethod(Mailer::class, 'encodeHeader');
        $method->setAccessible(true);

        $this->assertSame('Simple  ASCII Subject', $method->invoke(null, "Simple\r\nASCII Subject"));
        $encoded = (string)$method->invoke(null, 'Bingo Night 🎉');
        $this->assertStringStartsWith('=?UTF-8?B?', $encoded);
        $this->assertStringEndsWith('?=', $encoded);
        $this->assertSame('Bingo Night 🎉', base64_decode(substr($encoded, 10, -2), true));
    }

    // ==================== API ROUTER TESTS ====================

    public function testRouterHealthBrandingAndUnknown404(): void
    {
        TestHelper::resetDatabase();
        $health = $this->dispatch('GET', '/health');
        $this->assertSame(200, $health['status']);
        $this->assertTrue($health['payload']['ok']);
        $this->assertSame('bingo-studio-api', $health['payload']['service']);
        $this->assertSame('v1', $health['payload']['apiVersion']);
        $this->assertSame('connected', $health['payload']['database']);

        $branding = $this->dispatch('GET', '/branding');
        $this->assertSame(200, $branding['status']);
        $this->assertTrue($branding['payload']['ok']);
        $this->assertArrayHasKey('siteName', $branding['payload']);

        $notFound = $this->dispatch('GET', '/does-not-exist');
        $this->assertSame(404, $notFound['status']);
        $this->assertFalse($notFound['payload']['ok']);
        $this->assertSame('/does-not-exist', $notFound['payload']['route']);
    }

    public function testRouterAuthRegisterLoginMeTokensAndLogout(): void
    {
        TestHelper::resetDatabase();
        // Unauthenticated /auth/me shows needsOwnerSetup=true
        $me0 = $this->dispatch('GET', '/auth/me');
        $this->assertSame(200, $me0['status']);
        $this->assertFalse($me0['payload']['authenticated']);
        $this->assertTrue($me0['payload']['needsOwnerSetup']);

        // First registered user becomes owner
        $reg = $this->dispatch('POST', '/auth/register', [
            'email' => 'owner@example.com',
            'username' => 'owner1',
            'password' => 'OwnerPass123!',
        ]);
        $this->assertSame(201, $reg['status']);
        $this->assertTrue($reg['payload']['ok']);
        $this->assertSame('owner', $reg['payload']['user']['role']);
        $this->assertNotEmpty($reg['payload']['csrfToken']);

        // Bearer token login
        $token = $this->loginBearer('owner1', 'OwnerPass123!');
        $authHeader = ['Authorization' => 'Bearer ' . $token];

        // Authenticated /auth/me
        $me1 = $this->dispatch('GET', '/auth/me', null, [], $authHeader);
        $this->assertSame(200, $me1['status']);
        $this->assertTrue($me1['payload']['authenticated']);
        $this->assertSame('bearer', $me1['payload']['authMode']);
        $this->assertSame('owner1', $me1['payload']['user']['username']);

        // List & revoke tokens
        $tokens = $this->dispatch('GET', '/auth/tokens', null, [], $authHeader);
        $this->assertSame(200, $tokens['status']);
        $this->assertNotEmpty($tokens['payload']['tokens']);
        $tokenId = (int)$tokens['payload']['tokens'][0]['id'];

        $revoked = $this->dispatch('POST', '/auth/token-revoke', ['tokenId' => $tokenId], [], $authHeader);
        $this->assertSame(200, $revoked['status']);
        $this->assertTrue($revoked['payload']['revoked']);

        // Web login with valid credentials
        $login = $this->dispatch('POST', '/auth/login', [
            'login' => 'owner@example.com',
            'password' => 'OwnerPass123!',
        ]);
        $this->assertSame(200, $login['status']);
        $this->assertTrue($login['payload']['ok']);

        // Guest token
        $guest = $this->dispatch('POST', '/auth/guest', ['playerName' => 'Guest One']);
        $this->assertSame(200, $guest['status']);
        $this->assertNotEmpty($guest['payload']['token']);

        // Second user registration when signups disabled -> 403
        $this->setSetting('allowPublicSignups', '0');
        $blocked = $this->dispatch('POST', '/auth/register', [
            'email' => 'late@example.com',
            'username' => 'lateuser',
            'password' => 'LatePass123!',
        ]);
        $this->assertSame(403, $blocked['status']);

        // Logout
        $logout = $this->dispatch('POST', '/auth/logout', [], [], $authHeader);
        $this->assertSame(401, $logout['status']); // revoked token rejected
    }

    public function testRouterLibrariesAndCatalogRoutes(): void
    {
        TestHelper::resetDatabase();
        $owner = TestHelper::createUser('owner@example.com', 'owner1', 'owner', 'pro');
        TestHelper::pdo()->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => (int)$owner['id']]);
        $user = TestHelper::createUser('user@example.com', 'user1', 'user', 'free');
        $ownerAuth = ['Authorization' => 'Bearer ' . $this->loginBearer('owner1', 'SecretPass123!')];
        $userAuth = ['Authorization' => 'Bearer ' . $this->loginBearer('user1', 'SecretPass123!')];

        // Unauthenticated libraries -> 401
        $unauth = $this->dispatch('GET', '/libraries');
        $this->assertSame(401, $unauth['status']);

        // Empty list
        $libs0 = $this->dispatch('GET', '/libraries', null, [], $userAuth);
        $this->assertSame(200, $libs0['status']);
        $this->assertSame([], $libs0['payload']['libraries']);

        // Save library
        $saved = $this->dispatch('POST', '/libraries/save', TestHelper::sampleLibraryPayload('Party Pack'), [], $userAuth);
        $this->assertSame(200, $saved['status']);
        $libId = (int)$saved['payload']['library']['id'];
        $this->assertGreaterThan(0, $libId);

        // List & get
        $libs1 = $this->dispatch('GET', '/libraries', null, [], $userAuth);
        $this->assertCount(1, $libs1['payload']['libraries']);

        $got = $this->dispatch('GET', "/libraries/{$libId}", null, [], $userAuth);
        $this->assertSame(200, $got['status']);
        $this->assertSame('Party Pack', $got['payload']['library']['name']);

        $missing = $this->dispatch('GET', '/libraries/99999', null, [], $userAuth);
        $this->assertSame(404, $missing['status']);

        // Quota & call-reveal & duplicate
        $quota = $this->dispatch('GET', '/libraries/quota', null, [], $userAuth);
        $this->assertSame(200, $quota['status']);

        $reveal = $this->dispatch('POST', '/libraries/call-reveal', [
            'libraryId' => $libId,
            'callReveal' => ['showColumn' => true, 'showLabel' => true, 'showNumber' => true],
        ], [], $userAuth);
        $this->assertSame(200, $reveal['status']);

        $dup = $this->dispatch('POST', '/libraries/duplicate', ['libraryId' => $libId, 'name' => 'Party Copy'], [], $userAuth);
        $this->assertSame(201, $dup['status']);

        // Display settings GET/PUT
        $dispGet = $this->dispatch('GET', '/settings/display', null, [], $userAuth);
        $this->assertSame(200, $dispGet['status']);
        $dispPut = $this->dispatch('PUT', '/settings/display', ['themeId' => 'midnight'], [], $userAuth);
        $this->assertSame(200, $dispPut['status']);

        // Catalog: save (owner), list, get, import (user), delete (owner)
        $packPayload = TestHelper::sampleLibraryPayload('Curated Classics');
        $packPayload['isPublished'] = true;
        $packPayload['accessTier'] = 'free';
        $catSave = $this->dispatch('POST', '/catalog/save', $packPayload, [], $ownerAuth);
        $this->assertSame(200, $catSave['status']);
        $packId = (int)$catSave['payload']['pack']['id'];

        $catList = $this->dispatch('GET', '/catalog', null, [], $userAuth);
        $this->assertSame(200, $catList['status']);
        $this->assertCount(1, $catList['payload']['packs']);

        $catGet = $this->dispatch('GET', "/catalog/{$packId}", null, [], $userAuth);
        $this->assertSame(200, $catGet['status']);

        $badImport = $this->dispatch('POST', '/catalog/import', [], [], $userAuth);
        $this->assertSame(400, $badImport['status']);

        $imported = $this->dispatch('POST', '/catalog/import', ['packId' => $packId], [], $userAuth);
        $this->assertSame(201, $imported['status']);
        $this->assertArrayHasKey('library', $imported['payload']);

        $catDel = $this->dispatch('POST', '/catalog/delete', ['packId' => $packId], [], $ownerAuth);
        $this->assertSame(200, $catDel['status']);

        // Delete library
        $del = $this->dispatch('POST', '/libraries/delete', ['libraryId' => $libId], [], $userAuth);
        $this->assertSame(200, $del['status']);

        // Verify unused vars lint-free
        $this->assertNotEmpty($owner);
        $this->assertNotEmpty($user);
    }

    public function testRouterSessionLifecycleAndPlayerRoutes(): void
    {
        TestHelper::resetDatabase();
        TestHelper::createUser('host@example.com', 'host1', 'user', 'free');
        $hostAuth = ['Authorization' => 'Bearer ' . $this->loginBearer('host1', 'SecretPass123!')];

        // Save library first
        $saved = $this->dispatch('POST', '/libraries/save', TestHelper::sampleLibraryPayload('Game Night'), [], $hostAuth);
        $libId = (int)$saved['payload']['library']['id'];

        // Deprecated /sessions/progress -> 409
        $dep = $this->dispatch('POST', '/sessions/progress', [], [], $hostAuth);
        $this->assertSame(409, $dep['status']);

        // POST /sessions is not a route -> 404
        $postSessions = $this->dispatch('POST', '/sessions', [], [], $hostAuth);
        $this->assertSame(404, $postSessions['status']);

        // Publish live session
        $pub = $this->dispatch('POST', '/sessions/publish', [
            'libraryId' => $libId,
            'hasFreeSpace' => true,
        ], [], $hostAuth);
        $this->assertSame(200, $pub['status']);
        $code = (string)$pub['payload']['session']['code'];
        $version = (int)($pub['payload']['session']['stateVersion'] ?? 1);
        $this->assertNotSame('', $code);

        // List sessions
        $list = $this->dispatch('GET', '/sessions', null, [], $hostAuth);
        $this->assertSame(200, $list['status']);
        $this->assertCount(1, $list['payload']['sessions']);

        // Public player: info & issue card BEFORE first draw (game locks joins after draw starts)
        $info = $this->dispatch('GET', '/play/info', null, ['code' => $code]);
        $this->assertSame(200, $info['status']);
        $this->assertSame($code, $info['payload']['info']['code']);

        $card = $this->dispatch('POST', '/play/issue-card', [
            'code' => $code,
            'displayName' => 'Alice',
        ]);
        $this->assertSame(200, $card['status']);
        $playerToken = (string)$card['payload']['playerToken'];
        $seed = (int)$card['payload']['seed'];
        $this->assertNotSame('', $playerToken);
        $this->assertGreaterThan(0, $seed);

        // Caller state update
        $callerState = $this->dispatch('POST', "/sessions/{$code}/caller-state", [
            'expectedVersion' => $version,
            'callerState' => ['stage' => 'reveal'],
        ], [], $hostAuth);
        $this->assertSame(200, $callerState['status']);
        $version = (int)($callerState['payload']['stateVersion']
            ?? $callerState['payload']['sessionState']['stateVersion']
            ?? $callerState['payload']['session']['stateVersion']
            ?? $version);

        // Draw next item
        $draw = $this->dispatch('POST', "/sessions/{$code}/draw", [
            'expectedVersion' => $version,
            'actionId' => 'act-draw-1',
        ], [], $hostAuth);
        $this->assertSame(200, $draw['status']);
        $this->assertTrue($draw['payload']['ok']);

        // Public player: claim bingo (too few draws -> 400 or 201 depending on validation)
        $claim = $this->dispatch('POST', '/play/claim-bingo', [
            'code' => $code,
            'playerToken' => $playerToken,
            'seed' => $seed,
        ]);
        $this->assertSame(400, $claim['status']);

        // Host ledger & poll
        $ledger = $this->dispatch('GET', "/sessions/{$code}/ledger", null, [], $hostAuth);
        $this->assertSame(200, $ledger['status']);

        $poll = $this->dispatch('GET', "/sessions/{$code}/poll", null, [], $hostAuth);
        $this->assertSame(200, $poll['status']);

        // Undo draw & start new round
        $undoVersion = (int)($poll['payload']['stateVersion']
            ?? $poll['payload']['sessionState']['stateVersion']
            ?? $draw['payload']['stateVersion']
            ?? $draw['payload']['sessionState']['stateVersion']
            ?? $version);
        $undo = $this->dispatch('POST', "/sessions/{$code}/undo", [
            'expectedVersion' => $undoVersion,
            'actionId' => 'act-undo-1',
        ], [], $hostAuth);
        $this->assertSame(200, $undo['status']);

        $newRoundVersion = (int)($undo['payload']['stateVersion']
            ?? $undo['payload']['sessionState']['stateVersion']
            ?? $undoVersion);
        $newRound = $this->dispatch('POST', "/sessions/{$code}/new-round", [
            'expectedVersion' => $newRoundVersion,
        ], [], $hostAuth);
        $this->assertSame(200, $newRound['status']);
        $this->assertArrayHasKey('sessionState', $newRound['payload']);

        // Player leave
        $leave = $this->dispatch('POST', '/play/leave', [
            'code' => $code,
            'playerToken' => $playerToken,
        ]);
        $this->assertSame(200, $leave['status']);

        // End session
        $end = $this->dispatch('POST', '/sessions/end', ['code' => $code], [], $hostAuth);
        $this->assertSame(200, $end['status']);
    }

    public function testRouterAdminAndCuratedEndpoints(): void
    {
        TestHelper::resetDatabase();
        $owner = TestHelper::createUser('owner@example.com', 'owner1', 'owner', 'pro');
        TestHelper::pdo()->prepare('UPDATE users SET totp_enabled = 1 WHERE id = :id')->execute([':id' => (int)$owner['id']]);
        TestHelper::createUser('user@example.com', 'user1', 'user', 'free');
        $ownerAuth = ['Authorization' => 'Bearer ' . $this->loginBearer('owner1', 'SecretPass123!')];
        $userAuth = ['Authorization' => 'Bearer ' . $this->loginBearer('user1', 'SecretPass123!')];

        // Non-admin rejected from admin overview
        $denied = $this->dispatch('GET', '/admin/overview', null, [], $userAuth);
        $this->assertSame(403, $denied['status']);

        // Admin overview
        $overview = $this->dispatch('GET', '/admin/overview', null, [], $ownerAuth);
        $this->assertSame(200, $overview['status']);
        $this->assertTrue($overview['payload']['ok']);
        $this->assertArrayHasKey('overview', $overview['payload']);

        // Admin settings GET / PUT
        $settings = $this->dispatch('GET', '/admin/settings', null, [], $ownerAuth);
        $this->assertSame(200, $settings['status']);

        $updatedSettings = $this->dispatch('PUT', '/admin/settings', [
            'siteName' => 'Test Bingo Hall',
        ], [], $ownerAuth);
        $this->assertSame(200, $updatedSettings['status']);
        $this->assertSame('Test Bingo Hall', $updatedSettings['payload']['settings']['siteName']);

        // Generate encryption key
        $genKey = $this->dispatch('POST', '/admin/settings/generate-encryption-key', [], [], $ownerAuth);
        $this->assertSame(200, $genKey['status']);
        $this->assertSame(64, strlen((string)$genKey['payload']['key']));

        // Users, sessions, audit
        $users = $this->dispatch('GET', '/admin/users', null, [], $ownerAuth);
        $this->assertSame(200, $users['status']);
        $this->assertNotEmpty($users['payload']['users']);

        $sessions = $this->dispatch('GET', '/admin/sessions', null, [], $ownerAuth);
        $this->assertSame(200, $sessions['status']);

        $audit = $this->dispatch('GET', '/admin/audit', null, [], $ownerAuth);
        $this->assertSame(200, $audit['status']);

        // Curated media list & empty upload error via router
        $curatedList = $this->dispatch('GET', '/curated/list', null, [], $ownerAuth);
        $this->assertSame(200, $curatedList['status']);

        $curatedUpload = $this->dispatch('POST', '/curated/upload', [], ['folder' => 'phpunit-router'], $ownerAuth);
        $this->assertSame(400, $curatedUpload['status']);
    }

    public function testCuratedMediaDownsamplingAllFormatsAndAnimatedGif(): void
    {
        if (!function_exists('imagecreatetruecolor')) {
            $this->markTestSkipped('GD extension not available');
        }

        $tmpDir = rtrim(sys_get_temp_dir(), '/\\') . '/bingo_curated_ds_' . bin2hex(random_bytes(6));
        $destDir = $tmpDir . '/out';
        @mkdir($destDir, 0755, true);

        $srcPng = $tmpDir . '/big.png';
        $srcJpg = $tmpDir . '/big.jpg';
        $srcWebp = $tmpDir . '/big.webp';
        $srcGif = $tmpDir . '/big.gif';

        $rmTree = static function (string $dir): void {
            if (!is_dir($dir)) {
                return;
            }
            $it = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
                \RecursiveIteratorIterator::CHILD_FIRST
            );
            foreach ($it as $f) {
                $f->isDir() ? @rmdir($f->getPathname()) : @unlink($f->getPathname());
            }
            @rmdir($dir);
        };

        try {
            $im = imagecreatetruecolor(120, 80);
            $bg = imagecolorallocate($im, 40, 120, 200);
            imagefilledrectangle($im, 0, 0, 120, 80, $bg);
            imagepng($im, $srcPng);
            imagejpeg($im, $srcJpg, 85);
            if (function_exists('imagewebp')) {
                imagewebp($im, $srcWebp, 85);
            }
            imagedestroy($im);

            // Transparent palette GIF
            $gim = imagecreate(120, 80);
            $tcol = imagecolorallocate($gim, 255, 0, 255);
            imagecolortransparent($gim, $tcol);
            imagefilledrectangle($gim, 0, 0, 120, 80, $tcol);
            imagegif($gim, $srcGif);
            imagedestroy($gim);

            // PNG downsample
            $resPng = CuratedMedia::processAndStoreImage($srcPng, $destDir, 'big.png', 'image/png', 60, false);
            $this->assertTrue($resPng['downsampled']);
            $this->assertSame(60, $resPng['width']);
            $this->assertSame(40, $resPng['height']);
            $this->assertNotNull($resPng['originalPath']);
            $this->assertFileExists($resPng['originalPath']);

            // JPEG downsample (also exercises readJpegOrientation)
            $resJpg = CuratedMedia::processAndStoreImage($srcJpg, $destDir, 'big.jpg', 'image/jpeg', 60, false);
            $this->assertTrue($resJpg['downsampled']);
            $this->assertSame(60, $resJpg['width']);
            $this->assertSame(40, $resJpg['height']);

            // WebP downsample when supported
            if (function_exists('imagewebp') && is_file($srcWebp)) {
                $resWebp = CuratedMedia::processAndStoreImage($srcWebp, $destDir, 'big.webp', 'image/webp', 60, false);
                $this->assertTrue($resWebp['downsampled']);
                $this->assertSame(60, $resWebp['width']);
            }

            // Transparent GIF downsample (also exercises isAnimatedGif)
            $resGif = CuratedMedia::processAndStoreImage($srcGif, $destDir, 'big.gif', 'image/gif', 60, false);
            $this->assertTrue($resGif['downsampled']);
            $this->assertSame(60, $resGif['width']);
            $this->assertSame(40, $resGif['height']);

            // Direct private helper coverage for animated-GIF detection (missing file & synthetic 2-frame marker)
            $animRef = new \ReflectionMethod(CuratedMedia::class, 'isAnimatedGif');
            $animRef->setAccessible(true);
            $this->assertFalse($animRef->invoke(null, $tmpDir . '/missing.gif'));
            $fakeAnim = $tmpDir . '/anim.gif';
            $frameMarker = "\x00\x21\xF9\x04\x04\x00\x00\x00\x00\x2C";
            file_put_contents($fakeAnim, 'GIF89a' . $frameMarker . 'A' . $frameMarker . 'B');
            $this->assertTrue($animRef->invoke(null, $fakeAnim));
        } finally {
            $rmTree($tmpDir);
        }
    }
}
