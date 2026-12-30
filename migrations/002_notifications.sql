CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('reserva.creada', 'reserva.actualizada', 'reserva.cancelada')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX notifications_created_at ON notifications (created_at DESC);

ALTER TABLE users ADD COLUMN notifications_seen_at INTEGER NOT NULL DEFAULT 0;
