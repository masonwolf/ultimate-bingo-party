-- Migration 016: Allow hosts to shuffle items on curated catalog packs
-- Default is 0 (false) so ordered packs like Classic 75-Ball Bingo stay fixed.

ALTER TABLE catalog_packs
    ADD COLUMN allow_shuffle TINYINT(1) NOT NULL DEFAULT 0 AFTER is_published;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '17', 0)
ON DUPLICATE KEY UPDATE setting_value = '17';
