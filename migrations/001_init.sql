CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);

CREATE TABLE tables (
  id TEXT PRIMARY KEY,
  zone TEXT NOT NULL,
  capacity INTEGER NOT NULL,
  seated INTEGER NOT NULL DEFAULT 0 CHECK (seated >= 0)
);

INSERT INTO tables (id, zone, capacity) VALUES
  ('1S', 'Salón Principal', 4),
  ('2S', 'Salón Principal', 4),
  ('3S', 'Salón Principal', 4),
  ('11S', 'Salón Principal', 6),
  ('1B', 'Segundo Piso', 6),
  ('VIP1', 'Segundo Piso', 6);
