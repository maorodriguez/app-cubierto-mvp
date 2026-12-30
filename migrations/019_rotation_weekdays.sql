-- Rotation rules can also be restricted to weekdays ('1,2,3,4,5', 0 = Sunday, sorted, as in capacity_limits; NULL = every day).
-- SQLite cannot alter a CHECK, so the table is rebuilt: ids and data are kept. Nothing references rotation_rules.
CREATE TABLE rotation_rules_new (
  id INTEGER PRIMARY KEY,
  zone_id INTEGER REFERENCES zones (id),
  pax_min INTEGER CHECK (pax_min IS NULL OR pax_min >= 1),
  pax_max INTEGER CHECK (pax_max IS NULL OR (pax_max >= 1 AND (pax_min IS NULL OR pax_min <= pax_max))),
  weekdays TEXT CHECK (weekdays IS NULL OR weekdays GLOB '[0-6]' OR weekdays GLOB '[0-6],[0-6]*'),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 15 AND 480),
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id),
  CHECK (zone_id IS NOT NULL OR pax_min IS NOT NULL OR pax_max IS NOT NULL OR weekdays IS NOT NULL)
);

INSERT INTO rotation_rules_new (id, zone_id, pax_min, pax_max, minutes, updated_at, updated_by)
  SELECT id, zone_id, pax_min, pax_max, minutes, updated_at, updated_by FROM rotation_rules;

DROP TABLE rotation_rules;
ALTER TABLE rotation_rules_new RENAME TO rotation_rules;

-- Saving the same restriction (zone, party size range and days) again updates its minutes instead of duplicating the rule.
CREATE UNIQUE INDEX rotation_rules_key ON rotation_rules (COALESCE(zone_id, 0), COALESCE(pax_min, 0), COALESCE(pax_max, 0), COALESCE(weekdays, ''));
