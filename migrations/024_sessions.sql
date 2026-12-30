-- Open sessions: one row per restaurant sign-in, checked on every request (docs/auth.md).
-- It only adds: sessions already open get no row. 023 is not needed by this file.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id),
  os TEXT,
  browser TEXT,
  ip TEXT,
  opened_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  closed_at INTEGER
);
