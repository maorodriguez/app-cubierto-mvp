-- Soft delete of restaurants (borrado lógico): nothing is removed; slug and users' emails stay reserved and the database file is left untouched.
-- Additive only: existing restaurants stay not deleted (NULL).
ALTER TABLE tenants ADD COLUMN deleted_at INTEGER;
ALTER TABLE tenants ADD COLUMN deleted_by INTEGER REFERENCES platform_admins (id);
-- Sessions issued before this instant are rejected (set on delete, so a restore does not revive them). Existing restaurants keep every session (0).
ALTER TABLE tenants ADD COLUMN sessions_valid_after INTEGER NOT NULL DEFAULT 0;
