-- Booking hours per zone: a zone with intervals for a weekday accepts bookings on its tables only inside one of them.
-- It is an extra restriction on top of the restaurant's booking hours. `weekdays` is an ordered list ('0,6', 0 = Sunday).
CREATE TABLE zone_schedules (
  id INTEGER PRIMARY KEY,
  zone_id INTEGER NOT NULL REFERENCES zones (id),
  weekdays TEXT NOT NULL CHECK (weekdays GLOB '[0-6]' OR weekdays GLOB '[0-6],[0-6]*'),
  start TEXT NOT NULL,
  end TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  CHECK (start < end)
);

-- Saving the same interval again changes nothing.
CREATE UNIQUE INDEX zone_schedules_key ON zone_schedules (zone_id, weekdays, start, end);
