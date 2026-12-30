-- Migration 015: Google OAuth (ID Token) Sign-In support
-- Adds nullable unique google_sub column to users for linking Google accounts.

ALTER TABLE users
    ADD COLUMN google_sub VARCHAR(255) NULL AFTER password_hash,
    ADD UNIQUE KEY uq_users_google_sub (google_sub);

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '15', 0)
ON DUPLICATE KEY UPDATE setting_value = '15';
