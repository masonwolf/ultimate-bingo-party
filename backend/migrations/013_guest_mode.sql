-- Bingo Studio — Guest Mode Schema (Migration 013)
-- Widens game_sessions.code to VARCHAR(10) for 4-char guest codes,
-- adds game_sessions.host_token_id to isolate concurrent guest rooms,
-- and adds user_api_tokens.is_guest to identify guest sessions.

ALTER TABLE game_sessions
    MODIFY COLUMN code VARCHAR(10) NOT NULL;

ALTER TABLE game_sessions
    ADD COLUMN host_token_id BIGINT UNSIGNED NULL AFTER host_user_id;

ALTER TABLE game_sessions
    ADD KEY idx_game_sessions_host_token (host_user_id, host_token_id, status);

ALTER TABLE user_api_tokens
    ADD COLUMN is_guest TINYINT(1) NOT NULL DEFAULT 0 AFTER device_name;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '13', 0)
ON DUPLICATE KEY UPDATE setting_value = '13';
