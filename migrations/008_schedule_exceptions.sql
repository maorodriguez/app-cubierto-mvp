-- Per-date exceptions to the reservation schedule (holidays, one-off closures). Additive only.
-- The date ('YYYY-MM-DD', restaurant wall-clock time) is the key: only one exception per date.
-- Replaces that day's weekly schedule; open = 0 means "closed".
CREATE TABLE schedule_exceptions (
  date TEXT PRIMARY KEY CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  open INTEGER NOT NULL CHECK (open IN (0, 1)),
  start TEXT,
  end TEXT,
  reason TEXT,
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  CHECK (open = 0 OR (start IS NOT NULL AND end IS NOT NULL AND start < end))
);
