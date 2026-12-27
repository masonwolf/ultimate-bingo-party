-- Migration 012: Per-library Audience Call Reveal Settings
-- Strictly additive & backwards-compatible with main.

ALTER TABLE libraries
    ADD COLUMN call_reveal_json JSON NULL AFTER template_json;

ALTER TABLE catalog_packs
    ADD COLUMN default_call_reveal_json JSON NULL AFTER default_columns_json;

UPDATE catalog_packs
SET default_call_reveal_json = '{"showColumn":true,"waitToShowColumn":false,"showLabel":false,"waitToShowLabel":false,"showNumber":true,"includeCurrentInHistory":true}'
WHERE slug = 'classic-75-ball-bingo' AND default_call_reveal_json IS NULL;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '12', 0)
ON DUPLICATE KEY UPDATE setting_value = '12';
