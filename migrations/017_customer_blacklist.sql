-- Customer blacklist ("Lista negra"): a mark with an optional reason, who set it and when. Additive only.
-- A blocked customer cannot get new reservations; existing ones are untouched.
ALTER TABLE customers ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1));
ALTER TABLE customers ADD COLUMN blocked_reason TEXT CHECK (blocked_reason IS NULL OR length(blocked_reason) <= 200);
ALTER TABLE customers ADD COLUMN blocked_at INTEGER;
ALTER TABLE customers ADD COLUMN blocked_by INTEGER REFERENCES users (id);
