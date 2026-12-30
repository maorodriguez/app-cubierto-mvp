-- Surveys (docs/surveys.md): one per booking. Only the hash of the link's token is stored. `day` is the restaurant's local date of the answer,
-- or of the link while there is none. `updated_at`/`updated_by` are the last change of status by staff. It only adds a table.
CREATE TABLE surveys (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings (id),
  token_hash TEXT NOT NULL UNIQUE,
  created_by INTEGER NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  day TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'follow_up', 'replied')),
  origin TEXT CHECK (origin IN ('booking', 'qr')),
  food INTEGER CHECK (food BETWEEN 1 AND 5),
  ambience INTEGER CHECK (ambience BETWEEN 1 AND 5),
  experience INTEGER CHECK (experience BETWEEN 1 AND 5),
  service INTEGER CHECK (service BETWEEN 1 AND 5),
  comment TEXT CHECK (length(comment) BETWEEN 1 AND 1000),
  answered_at INTEGER,
  updated_at INTEGER,
  updated_by INTEGER REFERENCES users (id),
  CHECK ((answered_at IS NULL) = (origin IS NULL)),
  CHECK ((answered_at IS NULL) = (food IS NULL)),
  CHECK ((answered_at IS NULL) = (ambience IS NULL)),
  CHECK ((answered_at IS NULL) = (experience IS NULL)),
  CHECK ((answered_at IS NULL) = (service IS NULL)),
  CHECK (comment IS NULL OR answered_at IS NOT NULL)
);
CREATE INDEX surveys_day ON surveys (day);
