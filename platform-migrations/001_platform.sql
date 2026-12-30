-- Multi-tenant platform: restaurants, email index for sign-in and super-administrators.
-- Each restaurant keeps its data (and its users) in its own database; only what links them lives here.
CREATE TABLE tenants (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 3 AND 40 AND slug NOT GLOB '*[^a-z0-9-]*'),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  timezone TEXT NOT NULL CHECK (timezone <> ''),
  status TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'suspendido')),
  db_path TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  suspended_at INTEGER
);

-- Email (lowercase, no spaces) → restaurant. Unique across the whole platform.
CREATE TABLE user_emails (
  email TEXT PRIMARY KEY CHECK (email <> '' AND email = lower(trim(email))),
  tenant_id INTEGER NOT NULL REFERENCES tenants (id)
);

CREATE TABLE platform_admins (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email <> '' AND email = lower(trim(email))),
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
