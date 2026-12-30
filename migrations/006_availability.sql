-- Availability rules: weekly schedules, numeric rules and change log. Additive only.

-- Schedule per day of the week. No row means "undefined" (restricts nothing);
-- open = 0 means "closed". weekday follows Date.getUTCDay(): 0 = Sunday.
CREATE TABLE schedules (
  kind TEXT NOT NULL CHECK (kind IN ('atencion', 'reservas')),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  open INTEGER NOT NULL CHECK (open IN (0, 1)),
  start TEXT,
  end TEXT,
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  PRIMARY KEY (kind, weekday),
  CHECK (open = 0 OR (start IS NOT NULL AND end IS NOT NULL AND start < end))
);

-- rotation_minutes, anticipation_minutes and max_advance_days. No row = default value
-- (120, 0 and no limit); "no limit" is the absence of the max_advance_days row.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id)
);

-- One row for each thing that changes, with the text already written.
CREATE TABLE config_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('horario', 'regla')),
  action TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL
);

CREATE INDEX config_log_created_at ON config_log (created_at DESC);
