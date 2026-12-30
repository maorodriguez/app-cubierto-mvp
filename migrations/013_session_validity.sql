-- Sessions opened before this instant (epoch ms) are no longer valid for the user: set when their password changes.
-- Existing users keep every session (0). Additive only.
ALTER TABLE users ADD COLUMN sessions_valid_after INTEGER NOT NULL DEFAULT 0;
