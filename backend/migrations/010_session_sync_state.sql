-- Migration 010: Multi-controller server-authoritative session sync state
ALTER TABLE game_sessions
  ADD COLUMN state_version INT UNSIGNED NOT NULL DEFAULT 1 AFTER show_qr_lobby,
  ADD COLUMN caller_state_json LONGTEXT NULL AFTER state_version;
