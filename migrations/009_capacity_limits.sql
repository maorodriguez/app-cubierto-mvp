-- Capacity limits per time slot (people or reservations). Additive only.
-- The scope is a list of weekdays ('1,2,3,4,5', 0 = Sunday, sorted) or a specific date, never both.
-- A reservation counts in the slot by its start time; start and end belong to the slot.
CREATE TABLE capacity_limits (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('personas', 'reservas')),
  weekdays TEXT CHECK (weekdays IS NULL OR weekdays GLOB '[0-6]' OR weekdays GLOB '[0-6],[0-6]*'),
  date TEXT CHECK (date IS NULL OR date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  max INTEGER NOT NULL CHECK (max > 0),
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  CHECK ((weekdays IS NULL) <> (date IS NULL)),
  CHECK (start < end)
);

-- Saving the same limit (type, scope and slot) updates its maximum instead of duplicating it.
CREATE UNIQUE INDEX capacity_limits_key ON capacity_limits (kind, COALESCE(weekdays, ''), COALESCE(date, ''), start, end);
