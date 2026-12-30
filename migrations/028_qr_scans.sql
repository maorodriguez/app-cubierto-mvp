-- QR scan counters (docs/public-page.md): one row per local date and hour that had scans, nothing about who scanned.
-- Additive only. Kept without expiry: at most 8,784 rows a year.
CREATE TABLE qr_scans (
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (date, hour)
) WITHOUT ROWID;
