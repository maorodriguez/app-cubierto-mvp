-- Role and status of a restaurant's users. Additive only: existing users stay as active administrators.
-- The role is only stored (host or administrator); for now everyone operates the same.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('host', 'admin'));
-- A deactivated user cannot sign in and their sessions are rejected; their records stay attributed to them.
ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1));
