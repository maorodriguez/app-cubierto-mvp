-- Events calendar of the restaurant: information for the staff, with no effect on bookings. Additive only.
-- `date`, `start` and `end` are restaurant wall-clock time. `name_key` is the name's identity (no accents, lower case).
-- `request_key` is the id the creating form sends, so that a retry after a lost answer does not add a second event.
CREATE TABLE calendar_events (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  name_key TEXT NOT NULL,
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  start TEXT NOT NULL CHECK (start GLOB '[0-2][0-9]:[0-5][0-9]'),
  end TEXT NOT NULL CHECK (end GLOB '[0-2][0-9]:[0-5][0-9]'),
  capacity INTEGER CHECK (capacity = CAST(capacity AS INTEGER) AND capacity BETWEEN 1 AND 5000),
  price TEXT CHECK (length(price) <= 60),
  description TEXT CHECK (length(description) <= 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1,
  request_key TEXT,
  created_at INTEGER NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users (id),
  updated_at INTEGER,
  updated_by INTEGER REFERENCES users (id),
  CHECK (start < end)
);

CREATE UNIQUE INDEX calendar_events_slot ON calendar_events (date, name_key, start);
CREATE UNIQUE INDEX calendar_events_request ON calendar_events (created_by, request_key);
