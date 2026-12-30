-- Password recovery links. Only the SHA-256 of the token is stored, so a leaked database cannot be replayed.
-- A link is valid until `expires_at` and once (`used_at`); a newer request for the same email marks the older links used.
CREATE TABLE password_resets (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  tenant_id INTEGER NOT NULL REFERENCES tenants (id),
  user_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX password_resets_email ON password_resets (email, created_at);
