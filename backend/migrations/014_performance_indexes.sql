-- Performance & scaling indexes for hot-path queries (safe to run once on stage & prod)
-- Run via phpMyAdmin or mysql CLI.

ALTER TABLE game_sessions
  ADD INDEX idx_game_sessions_status_expires_upd (status, expires_at, updated_at),
  ADD INDEX idx_game_sessions_host_status_exp (host_user_id, status, expires_at),
  ADD INDEX idx_game_sessions_lib_status_exp (library_id, status, expires_at);

ALTER TABLE session_issued_seeds
  ADD INDEX idx_session_seeds_sess_source_round (session_id, source, round_number),
  ADD INDEX idx_session_seeds_sess_round_source (session_id, round_number, source);

ALTER TABLE library_paper_seeds
  ADD COLUMN owner_user_id BIGINT UNSIGNED NULL AFTER library_id,
  ADD COLUMN expired_at DATETIME NULL AFTER created_at;

UPDATE library_paper_seeds lps
  INNER JOIN libraries l ON l.id = lps.library_id
  SET lps.owner_user_id = l.owner_user_id
  WHERE lps.owner_user_id IS NULL;

ALTER TABLE library_paper_seeds
  MODIFY COLUMN owner_user_id BIGINT UNSIGNED NOT NULL,
  ADD INDEX idx_paper_seeds_lib_id (library_id, id),
  ADD INDEX idx_paper_seeds_owner_expired (owner_user_id, expired_at);

ALTER TABLE libraries
  ADD INDEX idx_libraries_source_pack_owner (source_pack_id, owner_user_id);

-- Plugin tables (only if Pro plugin is installed)
-- Run separately if either table does not exist in a standalone core install:
-- ALTER TABLE pro_subscriptions
--   ADD INDEX idx_ps_user_status_period (user_id, status, current_period_end),
--   DROP INDEX idx_ps_user_id,
--   DROP INDEX idx_ps_status;
--
-- ALTER TABLE pro_store_orders
--   ADD INDEX idx_pso_status_pro_upgrade (status, includes_pro_upgrade),
--   DROP INDEX idx_pso_status;
