-- Migration 011: Short-lived single-use web handoff tokens for seamless Android -> Web Studio sign-in
-- Strictly additive & backwards-compatible with main.

CREATE TABLE IF NOT EXISTS auth_handoff_tokens (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    library_id BIGINT UNSIGNED NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_handoff_expires (expires_at),
    CONSTRAINT fk_handoff_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '11', 0)
ON DUPLICATE KEY UPDATE setting_value = '11';
