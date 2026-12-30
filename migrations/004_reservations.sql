-- Customers and reservation data on `bookings`. Additive only: the new columns are optional.
-- A reservation (type = 'reserva') must have a customer, date and time; SQLite cannot add that CHECK with ALTER,
-- so src/server/reservations.ts guarantees it and the tests cover it.
CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT '+57',
  phone TEXT NOT NULL,
  email TEXT,
  -- Normalized name (no accents or uppercase) + phone, maintained by the application for searching.
  search TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (country_code, phone)
);

ALTER TABLE bookings ADD COLUMN customer_id INTEGER REFERENCES customers (id);
-- Restaurant wall-clock time: date = 'YYYY-MM-DD', time = 'HH:MM' (no UTC; see TIMEZONE).
ALTER TABLE bookings ADD COLUMN date TEXT;
ALTER TABLE bookings ADD COLUMN time TEXT;
ALTER TABLE bookings ADD COLUMN origin TEXT
  CHECK (origin IN ('telefono', 'instagram', 'web', 'google', 'metaads', 'restaurante'));
ALTER TABLE bookings ADD COLUMN notes TEXT;
ALTER TABLE bookings ADD COLUMN cancelled_at INTEGER;
ALTER TABLE bookings ADD COLUMN cancelled_by INTEGER REFERENCES users (id);

CREATE INDEX bookings_date_time ON bookings (date, time);

-- Earlier walk-ins: date and time derived from seated_at with UTC-5. Only development data exists.
UPDATE bookings
SET date = date(seated_at / 1000, 'unixepoch', '-5 hours'),
    time = strftime('%H:%M', seated_at / 1000, 'unixepoch', '-5 hours')
WHERE date IS NULL AND seated_at IS NOT NULL;
