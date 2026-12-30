-- Rotation time by party size and/or zone. A rule must restrict something (the general rotation is not a rule).
-- It overrides the general rotation for the bookings it matches; the most specific rule wins, a tie goes to the longest.
CREATE TABLE rotation_rules (
  id INTEGER PRIMARY KEY,
  zone_id INTEGER REFERENCES zones (id),
  pax_min INTEGER CHECK (pax_min IS NULL OR pax_min >= 1),
  pax_max INTEGER CHECK (pax_max IS NULL OR (pax_max >= 1 AND (pax_min IS NULL OR pax_min <= pax_max))),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 15 AND 480),
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  CHECK (zone_id IS NOT NULL OR pax_min IS NOT NULL OR pax_max IS NOT NULL)
);

-- Saving the same restriction again updates its minutes instead of duplicating the rule.
CREATE UNIQUE INDEX rotation_rules_key ON rotation_rules (COALESCE(zone_id, 0), COALESCE(pax_min, 0), COALESCE(pax_max, 0));
