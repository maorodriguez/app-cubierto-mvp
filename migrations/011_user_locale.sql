-- Interface language of each user ('es' or 'en'); existing users keep Spanish. Additive only.
ALTER TABLE users ADD COLUMN locale TEXT NOT NULL DEFAULT 'es' CHECK (locale IN ('es', 'en'));

-- Notifications and the configuration change log keep their readable (Spanish) text and now also a message key plus
-- parameters (JSON), so each viewer sees them in their own language. Rows written before this migration have no key.
ALTER TABLE notifications ADD COLUMN key TEXT;
ALTER TABLE notifications ADD COLUMN params TEXT;
ALTER TABLE config_log ADD COLUMN key TEXT;
ALTER TABLE config_log ADD COLUMN params TEXT;
