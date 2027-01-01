<?php
declare(strict_types=1);

$repoRoot = dirname(__DIR__, 2);

spl_autoload_register(static function (string $class) use ($repoRoot): void {
    $prefix = 'BingoStudio\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $rel = substr($class, strlen($prefix));
    $path = $repoRoot . '/backend/src/' . str_replace('\\', '/', $rel) . '.php';
    if (is_file($path)) {
        require_once $path;
    }
});

// Load test config from environment variables
$cfgFile = sys_get_temp_dir() . '/bingo_studio_test_config.php';
$testCfg = [
    'db_host' => getenv('TEST_DB_HOST') ?: '127.0.0.1',
    'db_port' => (int)(getenv('TEST_DB_PORT') ?: 3306),
    'db_name' => getenv('TEST_DB_NAME') ?: 'bingo_test',
    'db_user' => getenv('TEST_DB_USER') ?: 'root',
    'db_pass' => getenv('TEST_DB_PASS') ?: 'root',
    'db_charset' => 'utf8mb4',
    'app_secret' => 'phpunit-test-secret-key-32-bytes-minimum!!',
    'base_url' => 'https://test.ultimatebingo.party',
];
file_put_contents($cfgFile, "<?php\nreturn " . var_export($testCfg, true) . ";\n");
putenv('BINGO_CONFIG_PATH=' . $cfgFile);
$_SERVER['BINGO_CONFIG_PATH'] = $cfgFile;

require_once __DIR__ . '/TestHelper.php';
