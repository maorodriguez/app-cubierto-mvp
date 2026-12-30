-- Capacity limits restricted to a zone and/or a party size range. All NULL = applies to every booking (what existing rows mean).
-- A booking's zone is the zone of its table; a party size range is inclusive and either bound may be missing.
ALTER TABLE capacity_limits ADD COLUMN zone_id INTEGER REFERENCES zones (id);
ALTER TABLE capacity_limits ADD COLUMN pax_min INTEGER CHECK (pax_min IS NULL OR pax_min >= 1);
ALTER TABLE capacity_limits ADD COLUMN pax_max INTEGER CHECK (pax_max IS NULL OR (pax_max >= 1 AND (pax_min IS NULL OR pax_min <= pax_max)));

-- Saving the same limit (type, scope, slot and restriction) updates its maximum; limits that differ only by restriction coexist.
DROP INDEX capacity_limits_key;
CREATE UNIQUE INDEX capacity_limits_key ON capacity_limits (kind, COALESCE(weekdays, ''), COALESCE(date, ''), start, end, COALESCE(zone_id, 0), COALESCE(pax_min, 0), COALESCE(pax_max, 0));
