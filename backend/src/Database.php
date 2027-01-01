<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Shared hardened PDO MySQL connection factory.
 * Uses native prepared statements, UTF8MB4, and strict error mode.
 */
final class Database
{
    private static ?PDO $pdo = null;
    private static bool $schemaEnsured = false;

    public static function connection(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $host = (string)Config::get('db_host', 'localhost');
        $port = (int)Config::get('db_port', 3306);
        $name = (string)Config::get('db_name', '');
        $user = (string)Config::get('db_user', '');
        $pass = (string)Config::get('db_pass', '');
        $charset = (string)Config::get('db_charset', 'utf8mb4');

        if ($name === '' || $user === '') {
            throw new \RuntimeException('Database credentials are not configured.');
        }

        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', $host, $port, $name, $charset);
        self::$pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);

        return self::$pdo;
    }

    /**
     * Idempotently applies Migration 001 (initial core tables) on a fresh empty database.
     */
    public static function ensureBaseSchema(PDO $pdo): bool
    {
        $statements = [
            "CREATE TABLE IF NOT EXISTS users (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                email VARCHAR(255) NOT NULL,
                username VARCHAR(64) NOT NULL,
                password_hash VARCHAR(255) NOT NULL,
                role ENUM('user', 'owner') NOT NULL DEFAULT 'user',
                status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
                max_libraries INT UNSIGNED NOT NULL DEFAULT 25,
                display_settings_json JSON NULL,
                stripe_account_id VARCHAR(64) NULL,
                stripe_onboarding_complete TINYINT(1) NOT NULL DEFAULT 0,
                last_login_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_users_email (email),
                UNIQUE KEY uq_users_username (username),
                KEY idx_users_role_status (role, status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS user_api_tokens (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                user_id BIGINT UNSIGNED NOT NULL,
                token_hash CHAR(64) NOT NULL,
                device_name VARCHAR(120) NOT NULL DEFAULT 'Android Caller',
                last_used_at DATETIME NULL,
                expires_at DATETIME NULL,
                revoked_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_api_tokens_hash (token_hash),
                KEY idx_api_tokens_user (user_id, revoked_at),
                CONSTRAINT fk_api_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS password_resets (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                user_id BIGINT UNSIGNED NOT NULL,
                token_hash CHAR(64) NOT NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_pw_resets_hash (token_hash),
                KEY idx_pw_resets_user (user_id),
                CONSTRAINT fk_pw_resets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS catalog_packs (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                slug VARCHAR(96) NOT NULL,
                name VARCHAR(160) NOT NULL,
                description TEXT NULL,
                default_columns_json JSON NULL,
                is_published TINYINT(1) NOT NULL DEFAULT 0,
                created_by_user_id BIGINT UNSIGNED NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_catalog_packs_slug (slug),
                KEY idx_catalog_packs_published (is_published),
                CONSTRAINT fk_catalog_packs_creator FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS catalog_pack_items (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                pack_id BIGINT UNSIGNED NOT NULL,
                item_number INT NOT NULL,
                label VARCHAR(200) NOT NULL,
                pinned_column TINYINT UNSIGNED NULL,
                image_ref VARCHAR(512) NULL,
                sort_order INT UNSIGNED NOT NULL DEFAULT 0,
                PRIMARY KEY (id),
                KEY idx_catalog_items_pack (pack_id, sort_order),
                CONSTRAINT fk_catalog_items_pack FOREIGN KEY (pack_id) REFERENCES catalog_packs (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS libraries (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                owner_user_id BIGINT UNSIGNED NOT NULL,
                source_pack_id BIGINT UNSIGNED NULL,
                slug VARCHAR(96) NOT NULL,
                name VARCHAR(160) NOT NULL,
                image_mode ENUM('text_only', 'curated', 'external_url') NOT NULL DEFAULT 'text_only',
                has_free_space TINYINT(1) NOT NULL DEFAULT 1,
                columns_json JSON NULL,
                template_json JSON NULL,
                fingerprint VARCHAR(32) NOT NULL DEFAULT '',
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_libraries_owner_slug (owner_user_id, slug),
                KEY idx_libraries_owner_updated (owner_user_id, updated_at),
                CONSTRAINT fk_libraries_owner FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE CASCADE,
                CONSTRAINT fk_libraries_source_pack FOREIGN KEY (source_pack_id) REFERENCES catalog_packs (id) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS library_items (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                library_id BIGINT UNSIGNED NOT NULL,
                item_number INT NOT NULL,
                label VARCHAR(200) NOT NULL,
                pinned_column TINYINT UNSIGNED NULL,
                image_ref VARCHAR(512) NULL,
                sort_order INT UNSIGNED NOT NULL DEFAULT 0,
                PRIMARY KEY (id),
                KEY idx_library_items_lib (library_id, sort_order),
                CONSTRAINT fk_library_items_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS library_paper_seeds (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                library_id BIGINT UNSIGNED NOT NULL,
                seed INT UNSIGNED NOT NULL,
                batch_label VARCHAR(160) NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_paper_seeds_lib_seed (library_id, seed),
                CONSTRAINT fk_paper_seeds_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS game_sessions (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                code CHAR(3) NOT NULL,
                host_user_id BIGINT UNSIGNED NOT NULL,
                library_id BIGINT UNSIGNED NOT NULL,
                started TINYINT(1) NOT NULL DEFAULT 0,
                started_at DATETIME NULL,
                drawn_keys_json JSON NULL,
                card_price_cents INT UNSIGNED NOT NULL DEFAULT 0,
                max_cards_per_player TINYINT UNSIGNED NOT NULL DEFAULT 1,
                status ENUM('active', 'ended') NOT NULL DEFAULT 'active',
                expires_at DATETIME NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_game_sessions_code (code),
                KEY idx_game_sessions_host_status (host_user_id, status, updated_at),
                KEY idx_game_sessions_expires (expires_at),
                CONSTRAINT fk_game_sessions_host FOREIGN KEY (host_user_id) REFERENCES users (id) ON DELETE CASCADE,
                CONSTRAINT fk_game_sessions_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS session_issued_seeds (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                session_id BIGINT UNSIGNED NOT NULL,
                seed INT UNSIGNED NOT NULL,
                source ENUM('mobile', 'paper') NOT NULL DEFAULT 'mobile',
                issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_session_seeds_seed (session_id, seed),
                CONSTRAINT fk_session_seeds_session FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS login_attempts (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                ip_hash CHAR(64) NOT NULL,
                attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                KEY idx_login_attempts_ip_time (ip_hash, attempted_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS admin_audit_log (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                admin_user_id BIGINT UNSIGNED NOT NULL,
                action VARCHAR(80) NOT NULL,
                target_user_id BIGINT UNSIGNED NULL,
                detail_json JSON NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                KEY idx_audit_admin_time (admin_user_id, created_at),
                CONSTRAINT fk_audit_admin FOREIGN KEY (admin_user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];

        foreach ($statements as $sql) {
            $pdo->exec($sql);
        }
        return true;
    }

    /**
     * Idempotently applies Migration 002 (users.plan, plan_purchased_at, stripe_customer_id)
     * if missing on an existing database. Safe to call from /health.
     */
    public static function ensurePlanSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['plan'])) {
            $pdo->exec("ALTER TABLE users ADD COLUMN plan ENUM('free', 'pro') NOT NULL DEFAULT 'free' AFTER role");
            $pdo->exec("UPDATE users SET plan = 'pro' WHERE role = 'owner'");
        }
        if (!isset($cols['plan_purchased_at'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN plan_purchased_at DATETIME NULL AFTER plan');
        }
        if (!isset($cols['stripe_customer_id'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN stripe_customer_id VARCHAR(64) NULL AFTER stripe_onboarding_complete');
        }
        return true;
    }

    /**
     * Idempotently applies Migration 003 (session_players, session_bingo_claims,
     * session_issued_seeds.player_id/round_number, game_sessions.round_number/play_along_enabled/auto_draw_seconds/show_qr_lobby).
     * Safe to call repeatedly from /health.
     */
    public static function ensureMilestone8Schema(PDO $pdo): bool
    {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS session_players (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                session_id BIGINT UNSIGNED NOT NULL,
                player_token CHAR(36) NOT NULL,
                display_name VARCHAR(40) NOT NULL,
                is_host TINYINT(1) NOT NULL DEFAULT 0,
                round_number INT UNSIGNED NOT NULL DEFAULT 1,
                away_since DATETIME NULL,
                left_at DATETIME NULL,
                joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_session_players_token (session_id, player_token),
                KEY idx_session_players_session (session_id, joined_at),
                CONSTRAINT fk_session_players_session
                    FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS session_bingo_claims (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                session_id BIGINT UNSIGNED NOT NULL,
                round_number INT UNSIGNED NOT NULL DEFAULT 1,
                player_id BIGINT UNSIGNED NOT NULL,
                display_name VARCHAR(40) NOT NULL,
                status ENUM('pending', 'verifying', 'bingo', 'no_bingo', 'superseded') NOT NULL DEFAULT 'pending',
                winning_seed INT UNSIGNED NULL,
                winning_detail_json JSON NULL,
                winning_seeds_json JSON NULL,
                drawn_count_at_claim INT UNSIGNED NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved_at DATETIME NULL,
                PRIMARY KEY (id),
                UNIQUE KEY uq_claims_player_round_draw (session_id, round_number, player_id, drawn_count_at_claim),
                KEY idx_claims_session_status_id (session_id, round_number, status, id),
                KEY idx_claims_player (player_id, created_at),
                CONSTRAINT fk_claims_session
                    FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE,
                CONSTRAINT fk_claims_player
                    FOREIGN KEY (player_id) REFERENCES session_players (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $playerCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_players')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $playerCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($playerCols['left_at'])) {
            $pdo->exec('ALTER TABLE session_players ADD COLUMN left_at DATETIME NULL AFTER away_since');
        }

        $seedCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_issued_seeds')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $seedCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($seedCols['player_id'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN player_id BIGINT UNSIGNED NULL AFTER source');
        }
        if (!isset($seedCols['round_number'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER player_id');
        }
        if (!isset($seedCols['won_at'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN won_at DATETIME NULL AFTER round_number');
        }
        if (!isset($seedCols['winning_detail'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN winning_detail VARCHAR(255) NULL AFTER won_at');
        }

        $claimCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_bingo_claims')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $claimCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($claimCols['winning_seeds_json'])) {
            $pdo->exec('ALTER TABLE session_bingo_claims ADD COLUMN winning_seeds_json JSON NULL AFTER winning_detail_json');
        }
        $seedIdx = [];
        foreach ($pdo->query('SHOW INDEX FROM session_issued_seeds')->fetchAll() as $ix) {
            if (isset($ix['Key_name'])) {
                $seedIdx[(string)$ix['Key_name']] = true;
            }
        }
        if (!isset($seedIdx['idx_session_seeds_player_round'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD KEY idx_session_seeds_player_round (session_id, player_id, round_number)');
        }

        $sessCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM game_sessions')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $sessCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($sessCols['round_number'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER started');
        }
        if (!isset($sessCols['play_along_enabled'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN play_along_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER max_cards_per_player');
        }
        if (!isset($sessCols['auto_draw_seconds'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN auto_draw_seconds SMALLINT UNSIGNED NULL AFTER play_along_enabled');
        }
        if (!isset($sessCols['show_qr_lobby'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN show_qr_lobby TINYINT(1) NOT NULL DEFAULT 1 AFTER auto_draw_seconds');
        }

        return true;
    }

    /**
     * Idempotently applies Migration 004 (multi-admin role ENUM + site_settings table).
     */
    public static function ensureAdminAndSettingsSchema(PDO $pdo): bool
    {
        $roleCol = $pdo->query("SHOW COLUMNS FROM users LIKE 'role'")->fetch();
        $roleType = is_array($roleCol) ? strtolower((string)($roleCol['Type'] ?? '')) : '';
        if ($roleType !== '' && !str_contains($roleType, "'admin'")) {
            $pdo->exec("ALTER TABLE users MODIFY COLUMN role ENUM('owner', 'admin', 'user') NOT NULL DEFAULT 'user'");
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS site_settings (
                setting_key VARCHAR(80) NOT NULL,
                setting_value MEDIUMTEXT NULL,
                is_secret TINYINT(1) NOT NULL DEFAULT 0,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (setting_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '4', 0)
             ON DUPLICATE KEY UPDATE setting_value = '4'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 005 (catalog_packs.access_tier, price_cents, pro_price_cents)
     * and ensures schema_version = '5'.
     */
    public static function ensureCatalogTiersSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM catalog_packs')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['access_tier'])) {
            $pdo->exec("ALTER TABLE catalog_packs ADD COLUMN access_tier ENUM('draft', 'published', 'pro', 'licensed') NOT NULL DEFAULT 'draft' AFTER is_published");
            $pdo->exec("UPDATE catalog_packs SET access_tier = CASE WHEN is_published = 1 THEN 'published' ELSE 'draft' END WHERE access_tier = 'draft' AND is_published = 1");
        }
        if (!isset($cols['price_cents'])) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN price_cents INT UNSIGNED NULL AFTER access_tier');
        }
        if (!isset($cols['pro_price_cents'])) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN pro_price_cents INT UNSIGNED NULL AFTER price_cents');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '5', 0)
             ON DUPLICATE KEY UPDATE setting_value = '5'"
        );
        $stmt->execute();

        // Auto-seed Classic 75-Ball Bingo once when catalog is empty and an owner exists
        CatalogRepo::ensureClassicBingoSeeded($pdo);

        return true;
    }

    /**
     * Idempotently applies Migration 006 (TOTP 2FA columns on users + auth_2fa_challenges table)
     * and ensures schema_version = '6'.
     */
    public static function ensureTotpSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['totp_secret'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_secret VARCHAR(255) NULL AFTER password_hash');
        }
        if (!isset($cols['totp_enabled'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER totp_secret');
        }
        if (!isset($cols['totp_recovery_hashes_json'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_recovery_hashes_json TEXT NULL AFTER totp_enabled');
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS auth_2fa_challenges (
                token_hash CHAR(64) NOT NULL,
                user_id BIGINT UNSIGNED NOT NULL,
                channel ENUM('web', 'api') NOT NULL DEFAULT 'web',
                device_name VARCHAR(120) NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (token_hash),
                KEY idx_2fa_expires (expires_at),
                CONSTRAINT fk_2fa_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '6', 0)
             ON DUPLICATE KEY UPDATE setting_value = '6'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 007 (per-session game_sessions.has_free_space nullable override
     * and per-paper-seed library_paper_seeds.has_free_space) and ensures schema_version = '7'.
     */
    public static function ensureFreeSpaceToggleSchema(PDO $pdo): bool
    {
        $sessCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM game_sessions')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $sessCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($sessCols['has_free_space'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN has_free_space TINYINT(1) NULL DEFAULT NULL AFTER play_along_enabled');
        }

        $seedCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM library_paper_seeds')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $seedCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($seedCols['has_free_space'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD COLUMN has_free_space TINYINT(1) NOT NULL DEFAULT 1 AFTER batch_label');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '7', 0)
             ON DUPLICATE KEY UPDATE setting_value = '7'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 008 (password_reset_tokens, email_verification_tokens,
     * users.email_verified_at backfill, stripe_card_orders) and ensures schema_version = '8'.
     */
    public static function ensureEmailTokensAndStripeOrdersSchema(PDO $pdo): bool
    {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS password_reset_tokens (
                token_hash CHAR(64) NOT NULL,
                user_id BIGINT UNSIGNED NOT NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (token_hash),
                KEY idx_pw_reset_user (user_id),
                KEY idx_pw_reset_expires (expires_at),
                CONSTRAINT fk_pw_reset_user
                    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS email_verification_tokens (
                token_hash CHAR(64) NOT NULL,
                user_id BIGINT UNSIGNED NOT NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (token_hash),
                KEY idx_email_verify_user (user_id),
                KEY idx_email_verify_expires (expires_at),
                CONSTRAINT fk_email_verify_user
                    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $userCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $userCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($userCols['email_verified_at'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
            $pdo->exec('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL');
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS stripe_card_orders (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                stripe_session_id VARCHAR(128) NULL,
                game_session_id BIGINT UNSIGNED NOT NULL,
                round_number INT UNSIGNED NOT NULL DEFAULT 1,
                player_token CHAR(36) NOT NULL,
                display_name VARCHAR(40) NOT NULL,
                card_count INT UNSIGNED NOT NULL,
                unit_price_cents INT UNSIGNED NOT NULL,
                total_cents INT UNSIGNED NOT NULL,
                status ENUM('pending', 'paid', 'expired', 'refunded') NOT NULL DEFAULT 'pending',
                issued_seeds_json TEXT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                paid_at DATETIME NULL,
                PRIMARY KEY (id),
                UNIQUE KEY uq_orders_stripe_session (stripe_session_id),
                KEY idx_orders_session_tok (game_session_id, player_token)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '8', 0)
             ON DUPLICATE KEY UPDATE setting_value = '8'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 009 (users.can_sell_cards) and ensures schema_version = '9'.
     */
    public static function ensureAuthorizedCardSellersSchema(PDO $pdo): bool
    {
        $userCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $userCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($userCols['can_sell_cards'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN can_sell_cards TINYINT(1) NOT NULL DEFAULT 0 AFTER max_libraries');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '9', 0)
             ON DUPLICATE KEY UPDATE setting_value = '9'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 010 (game_sessions.state_version, caller_state_json)
     * and ensures schema_version = '10'.
     */
    public static function ensureSessionSyncSchema(PDO $pdo): bool
    {
        $sessCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM game_sessions')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $sessCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($sessCols['state_version'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN state_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER show_qr_lobby');
        }
        if (!isset($sessCols['caller_state_json'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN caller_state_json LONGTEXT NULL AFTER state_version');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '10', 0)
             ON DUPLICATE KEY UPDATE setting_value = '10'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 011 (auth_handoff_tokens)
     * and ensures schema_version = '11'.
     */
    public static function ensureWebHandoffSchema(PDO $pdo): bool
    {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS auth_handoff_tokens (
                token_hash CHAR(64) NOT NULL PRIMARY KEY,
                user_id BIGINT UNSIGNED NOT NULL,
                library_id BIGINT UNSIGNED NULL,
                expires_at DATETIME NOT NULL,
                used_at DATETIME NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_handoff_expires (expires_at),
                CONSTRAINT fk_handoff_user
                    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '11', 0)
             ON DUPLICATE KEY UPDATE setting_value = '11'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 012 (libraries.call_reveal_json,
     * catalog_packs.default_call_reveal_json, Classic 75-Ball Bingo seed)
     * and ensures schema_version = '12'.
     */
    public static function ensureCallRevealSchema(PDO $pdo): bool
    {
        $libCol = $pdo->query("SHOW COLUMNS FROM libraries LIKE 'call_reveal_json'")->fetch();
        if (!is_array($libCol)) {
            $pdo->exec('ALTER TABLE libraries ADD COLUMN call_reveal_json JSON NULL AFTER template_json');
        }

        $packCol = $pdo->query("SHOW COLUMNS FROM catalog_packs LIKE 'default_call_reveal_json'")->fetch();
        if (!is_array($packCol)) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN default_call_reveal_json JSON NULL AFTER default_columns_json');
        }

        $pdo->exec(
            "UPDATE catalog_packs
             SET default_call_reveal_json = '{\"showColumn\":true,\"waitToShowColumn\":false,\"showLabel\":false,\"waitToShowLabel\":false,\"showNumber\":true,\"includeCurrentInHistory\":true}'
             WHERE slug = 'classic-75-ball-bingo' AND default_call_reveal_json IS NULL"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '12', 0)
             ON DUPLICATE KEY UPDATE setting_value = '12'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 013 (widen game_sessions.code to VARCHAR(10),
     * add game_sessions.host_token_id, add user_api_tokens.is_guest)
     * and ensures schema_version = '13'.
     */
    public static function ensureGuestModeSchema(PDO $pdo): bool
    {
        $codeCol = $pdo->query("SHOW COLUMNS FROM game_sessions LIKE 'code'")->fetch();
        $codeType = is_array($codeCol) ? strtolower((string)($codeCol['Type'] ?? '')) : '';
        if ($codeType !== '' && $codeType !== 'varchar(10)') {
            $pdo->exec('ALTER TABLE game_sessions MODIFY COLUMN code VARCHAR(10) NOT NULL');
        }

        $hostTokenCol = $pdo->query("SHOW COLUMNS FROM game_sessions LIKE 'host_token_id'")->fetch();
        if (!is_array($hostTokenCol)) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN host_token_id BIGINT UNSIGNED NULL AFTER host_user_id');
        }

        $sessIdx = [];
        foreach ($pdo->query('SHOW INDEX FROM game_sessions')->fetchAll() as $ix) {
            if (isset($ix['Key_name'])) {
                $sessIdx[(string)$ix['Key_name']] = true;
            }
        }
        if (!isset($sessIdx['idx_game_sessions_host_token'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD KEY idx_game_sessions_host_token (host_user_id, host_token_id, status)');
        }

        $isGuestCol = $pdo->query("SHOW COLUMNS FROM user_api_tokens LIKE 'is_guest'")->fetch();
        if (!is_array($isGuestCol)) {
            $pdo->exec('ALTER TABLE user_api_tokens ADD COLUMN is_guest TINYINT(1) NOT NULL DEFAULT 0 AFTER device_name');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '13', 0)
             ON DUPLICATE KEY UPDATE setting_value = '13'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently adds marketing email opt-in columns to users (schema_version 14).
     */
    public static function ensureMarketingOptInSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['marketing_opt_in'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN marketing_opt_in TINYINT(1) NOT NULL DEFAULT 0 AFTER email_verified_at');
        }
        if (!isset($cols['marketing_opt_in_at'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN marketing_opt_in_at DATETIME NULL AFTER marketing_opt_in');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '14', 0)
             ON DUPLICATE KEY UPDATE setting_value = '14'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently adds Google OAuth subject column to users (schema_version 15).
     */
    public static function ensureGoogleAuthSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['google_sub'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN google_sub VARCHAR(255) NULL AFTER password_hash');
        }
        $indexes = [];
        foreach ($pdo->query('SHOW INDEX FROM users')->fetchAll() as $ix) {
            if (isset($ix['Key_name'])) {
                $indexes[(string)$ix['Key_name']] = true;
            }
        }
        if (!isset($indexes['uq_users_google_sub'])) {
            $pdo->exec('ALTER TABLE users ADD UNIQUE KEY uq_users_google_sub (google_sub)');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '15', 0)
             ON DUPLICATE KEY UPDATE setting_value = '15'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies 014_performance_indexes.sql columns and indexes
     * (library_paper_seeds.owner_user_id, library_paper_seeds.expired_at, and
     * hot-path indexes) and bumps schema_version to '16'.
     */
    public static function ensurePerformanceIndexesSchema(PDO $pdo): bool
    {
        $tableIndexes = static function (string $table) use ($pdo): array {
            $out = [];
            foreach ($pdo->query("SHOW INDEX FROM `{$table}`")->fetchAll() as $ix) {
                if (isset($ix['Key_name'])) {
                    $out[(string)$ix['Key_name']] = true;
                }
            }
            return $out;
        };

        $seedCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM library_paper_seeds')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $seedCols[(string)$c['Field']] = $c;
            }
        }
        $addedOwnerCol = false;
        if (!isset($seedCols['owner_user_id'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD COLUMN owner_user_id BIGINT UNSIGNED NULL AFTER library_id');
            $addedOwnerCol = true;
        }
        if (!isset($seedCols['expired_at'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD COLUMN expired_at DATETIME NULL AFTER created_at');
        }
        $ownerNullable = $addedOwnerCol
            || (isset($seedCols['owner_user_id']['Null']) && strtoupper((string)$seedCols['owner_user_id']['Null']) === 'YES');
        if ($ownerNullable) {
            $pdo->exec(
                'UPDATE library_paper_seeds lps
                 INNER JOIN libraries l ON l.id = lps.library_id
                 SET lps.owner_user_id = l.owner_user_id
                 WHERE lps.owner_user_id IS NULL'
            );
            $pdo->exec('ALTER TABLE library_paper_seeds MODIFY COLUMN owner_user_id BIGINT UNSIGNED NOT NULL');
        }

        $seedIdx = $tableIndexes('library_paper_seeds');
        if (!isset($seedIdx['idx_paper_seeds_lib_id'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD INDEX idx_paper_seeds_lib_id (library_id, id)');
        }
        if (!isset($seedIdx['idx_paper_seeds_owner_expired'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD INDEX idx_paper_seeds_owner_expired (owner_user_id, expired_at)');
        }

        $gsIdx = $tableIndexes('game_sessions');
        if (!isset($gsIdx['idx_game_sessions_status_expires_upd'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD INDEX idx_game_sessions_status_expires_upd (status, expires_at, updated_at)');
        }
        if (!isset($gsIdx['idx_game_sessions_host_status_exp'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD INDEX idx_game_sessions_host_status_exp (host_user_id, status, expires_at)');
        }
        if (!isset($gsIdx['idx_game_sessions_lib_status_exp'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD INDEX idx_game_sessions_lib_status_exp (library_id, status, expires_at)');
        }

        $issIdx = $tableIndexes('session_issued_seeds');
        if (!isset($issIdx['idx_session_seeds_sess_source_round'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD INDEX idx_session_seeds_sess_source_round (session_id, source, round_number)');
        }
        if (!isset($issIdx['idx_session_seeds_sess_round_source'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD INDEX idx_session_seeds_sess_round_source (session_id, round_number, source)');
        }

        $libIdx = $tableIndexes('libraries');
        if (!isset($libIdx['idx_libraries_source_pack_owner'])) {
            $pdo->exec('ALTER TABLE libraries ADD INDEX idx_libraries_source_pack_owner (source_pack_id, owner_user_id)');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '16', 0)
             ON DUPLICATE KEY UPDATE setting_value = '16'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 016: catalog_packs.allow_shuffle flag (default 0).
     */
    public static function ensureCatalogAllowShuffleSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM catalog_packs')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['allow_shuffle'])) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN allow_shuffle TINYINT(1) NOT NULL DEFAULT 0 AFTER is_published');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '17', 0)
             ON DUPLICATE KEY UPDATE setting_value = '17'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Fast-path idempotent schema bootstrapper.
     * Normal requests do at most 1 tiny PK lookup on site_settings('schema_version').
     */
    public static function ensureAllSchemas(PDO $pdo): bool
    {
        if (self::$schemaEnsured) {
            return true;
        }

        try {
            $ver = $pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'schema_version' LIMIT 1")->fetchColumn();
            if ($ver === '17') {
                self::$schemaEnsured = true;
                return true;
            }
        } catch (\Throwable $e) {
            // Table doesn't exist yet -> fall through to full migration run
        }

        self::ensureBaseSchema($pdo);
        self::ensurePlanSchema($pdo);
        self::ensureMilestone8Schema($pdo);
        self::ensureAdminAndSettingsSchema($pdo);
        self::ensureCatalogTiersSchema($pdo);
        self::ensureTotpSchema($pdo);
        self::ensureFreeSpaceToggleSchema($pdo);
        self::ensureEmailTokensAndStripeOrdersSchema($pdo);
        self::ensureAuthorizedCardSellersSchema($pdo);
        self::ensureSessionSyncSchema($pdo);
        self::ensureWebHandoffSchema($pdo);
        self::ensureCallRevealSchema($pdo);
        self::ensureGuestModeSchema($pdo);
        self::ensureMarketingOptInSchema($pdo);
        self::ensureGoogleAuthSchema($pdo);
        self::ensurePerformanceIndexesSchema($pdo);
        self::ensureCatalogAllowShuffleSchema($pdo);
        self::$schemaEnsured = true;
        return true;
    }
}
