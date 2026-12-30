-- Sessions of a super-admin issued before this instant are rejected (set when boot rotates a leftover default admin, whose row keeps its id).
-- Additive only: existing admins keep every session (0).
ALTER TABLE platform_admins ADD COLUMN sessions_valid_after INTEGER NOT NULL DEFAULT 0;
