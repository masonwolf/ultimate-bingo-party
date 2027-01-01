<?php
declare(strict_types=1);

namespace BingoStudio\Tests;

use BingoStudio\Auth;
use BingoStudio\Config;
use BingoStudio\Database;
use BingoStudio\Http;
use BingoStudio\HttpResponseException;
use PDO;

final class TestHelper
{
    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        if (self::$pdo === null) {
            Config::load();
            self::$pdo = Database::connection();
            Database::ensureAllSchemas(self::$pdo);
        }
        return self::$pdo;
    }

    public static function resetDatabase(): void
    {
        $pdo = self::pdo();
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
        $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        foreach ($tables as $t) {
            if ($t === 'site_settings') {
                $pdo->exec("DELETE FROM site_settings WHERE setting_key <> 'schema_version'");
            } else {
                $pdo->exec("TRUNCATE TABLE `{$t}`");
            }
        }
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
        Http::$throwOnJson = true;
        Http::$rawBodyOverride = null;

        // Clean any ephemeral live heartbeat/display snapshot files created by previous test
        $liveDir = dirname(__DIR__, 2) . '/web/assets/live';
        if (is_dir($liveDir)) {
            foreach (glob($liveDir . '/*.{json,lock}', GLOB_BRACE) ?: [] as $f) {
                @unlink($f);
            }
        }
    }

    /**
     * Captures an Http::json() response thrown via Http::$throwOnJson = true.
     *
     * @return array{status: int, payload: array<string, mixed>}
     */
    public static function captureHttp(callable $fn): array
    {
        Http::$throwOnJson = true;
        try {
            $fn();
        } catch (HttpResponseException $e) {
            return ['status' => $e->status, 'payload' => $e->payload];
        }
        throw new \RuntimeException('Expected Http::json() to be called, but callable returned normally.');
    }

    /**
     * Creates a test user directly in MySQL and returns the full row.
     *
     * @return array<string, mixed>
     */
    public static function createUser(
        string $email = 'host@example.com',
        string $username = 'hostuser',
        string $role = 'user',
        string $plan = 'free',
        string $password = 'SecretPass123!'
    ): array {
        $pdo = self::pdo();
        $hash = password_hash($password, PASSWORD_DEFAULT);
        $ins = $pdo->prepare(
            "INSERT INTO users (email, username, password_hash, role, status, plan, email_verified_at)
             VALUES (:e, :u, :h, :r, 'active', :p, UTC_TIMESTAMP())"
        );
        $ins->execute([':e' => $email, ':u' => $username, ':h' => $hash, ':r' => $role, ':p' => $plan]);
        $id = (int)$pdo->lastInsertId();
        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $stmt->execute([':id' => $id]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : [];
    }

    /**
     * Generates a valid 30-item library payload for tests.
     *
     * @return array<string, mixed>
     */
    public static function sampleLibraryPayload(string $name = 'Test Library', int $count = 30): array
    {
        $items = [];
        for ($i = 1; $i <= $count; $i++) {
            $items[] = [
                'number' => $i,
                'label' => 'Item ' . $i,
                'column' => null,
                'imageRef' => '',
            ];
        }
        return [
            'name' => $name,
            'hasFreeSpace' => true,
            'columns' => [
                'labels' => ['B', 'I', 'N', 'G', 'O'],
                'fullNames' => ['', '', '', '', ''],
                'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
            ],
            'template' => ['headerTitle' => strtoupper($name)],
            'items' => $items,
        ];
    }
}
