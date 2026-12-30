-- Floor plan: zones, tables and occupancies (walk-ins now; reservations in later changes).
-- Replaces the spike's `tables` table (id, zone, capacity, seated); its sample data is not kept.
DROP TABLE tables;

CREATE TABLE zones (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL
);

-- x, y (center), w, h in units of a 100 x 62.5 logical canvas.
CREATE TABLE tables (
  id TEXT PRIMARY KEY,
  zone_id INTEGER NOT NULL REFERENCES zones (id),
  shape TEXT NOT NULL CHECK (shape IN ('square', 'circle', 'rectangle')),
  x REAL NOT NULL,
  y REAL NOT NULL,
  w REAL NOT NULL,
  h REAL NOT NULL,
  rotation INTEGER NOT NULL DEFAULT 0,
  min_pax INTEGER NOT NULL,
  max_pax INTEGER NOT NULL,
  CHECK (min_pax >= 1 AND min_pax <= max_pax)
);

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('walkin', 'reserva')),
  table_id TEXT NOT NULL REFERENCES tables (id),
  pax INTEGER NOT NULL CHECK (pax > 0),
  status TEXT NOT NULL CHECK (status IN ('proxima', 'sentada', 'finalizada', 'cancelada')),
  seated_at INTEGER,
  finished_at INTEGER,
  created_by INTEGER NOT NULL REFERENCES users (id),
  finished_by INTEGER REFERENCES users (id),
  created_at INTEGER NOT NULL,
  CHECK (status <> 'sentada' OR seated_at IS NOT NULL),
  CHECK (status <> 'finalizada' OR finished_at IS NOT NULL)
);

-- Only one active occupancy per table, even under concurrent requests.
CREATE UNIQUE INDEX one_seated_per_table ON bookings (table_id) WHERE status = 'sentada';
CREATE INDEX bookings_table ON bookings (table_id);

INSERT INTO zones (id, name, position) VALUES
  (1, 'Salón Principal', 1),
  (2, 'Segundo Piso', 2),
  (3, 'Terraza', 3);

INSERT INTO tables (id, zone_id, shape, x, y, w, h, rotation, min_pax, max_pax) VALUES
  ('1S', 1, 'square', 12, 14, 9, 9, 0, 2, 4),
  ('2S', 1, 'square', 28, 14, 9, 9, 0, 2, 4),
  ('3S', 1, 'square', 44, 14, 9, 9, 0, 2, 4),
  ('5S', 1, 'square', 12, 38, 9, 9, 0, 2, 4),
  ('7S', 1, 'square', 44, 38, 9, 9, 0, 2, 4),
  ('6S', 1, 'circle', 28, 38, 9, 9, 0, 2, 4),
  ('11S', 1, 'rectangle', 74, 16, 14, 9, 0, 4, 6),
  ('12S', 1, 'circle', 74, 40, 11, 11, 0, 4, 6),
  ('1B', 2, 'rectangle', 16, 14, 14, 9, 0, 4, 6),
  ('2B', 2, 'rectangle', 40, 14, 14, 9, 0, 4, 6),
  ('3B', 2, 'rectangle', 64, 14, 14, 9, 0, 4, 6),
  ('4B', 2, 'square', 88, 14, 9, 9, 0, 1, 2),
  ('5B', 2, 'square', 88, 34, 9, 9, 0, 1, 2),
  ('VIP1', 2, 'rectangle', 16, 44, 14, 9, 0, 4, 6),
  ('VIP2', 2, 'rectangle', 40, 44, 14, 9, 0, 4, 6),
  ('VIP3', 2, 'rectangle', 64, 44, 14, 9, 0, 4, 6),
  ('1J', 3, 'square', 10, 12, 8, 8, 0, 1, 2),
  ('2J', 3, 'square', 20, 12, 8, 8, 0, 1, 2),
  ('3J', 3, 'square', 30, 12, 8, 8, 0, 1, 2),
  ('4J', 3, 'square', 40, 12, 8, 8, 0, 1, 2),
  ('5J', 3, 'square', 50, 12, 8, 8, 0, 1, 2),
  ('6J', 3, 'square', 60, 12, 8, 8, 0, 1, 2),
  ('7J', 3, 'square', 70, 12, 8, 8, 0, 1, 2),
  ('8J', 3, 'square', 80, 12, 8, 8, 0, 1, 2),
  ('9J', 3, 'square', 90, 12, 8, 8, 0, 1, 2),
  ('10J', 3, 'circle', 14, 32, 9, 9, 0, 2, 3),
  ('11J', 3, 'circle', 30, 32, 9, 9, 0, 2, 3),
  ('17J', 3, 'circle', 46, 32, 9, 9, 0, 2, 3),
  ('18J', 3, 'circle', 62, 32, 9, 9, 0, 2, 3),
  ('12J', 3, 'square', 14, 52, 9, 9, 45, 2, 4),
  ('14J', 3, 'square', 34, 52, 9, 9, 45, 2, 4),
  ('15J', 3, 'square', 54, 52, 9, 9, 45, 2, 4),
  ('16J', 3, 'square', 74, 52, 9, 9, 45, 2, 4);
