-- Table blocking and reservation edit marker. Additive only.
-- A block is one row; unblocking closes it (it is not deleted), so the history is preserved.
CREATE TABLE table_blocks (
  id INTEGER PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables (id),
  reason TEXT,
  blocked_at INTEGER NOT NULL,
  blocked_by INTEGER NOT NULL REFERENCES users (id),
  unblocked_at INTEGER,
  unblocked_by INTEGER REFERENCES users (id),
  CHECK ((unblocked_at IS NULL) = (unblocked_by IS NULL))
);

-- Only one blocked state at a time: at most one active (unclosed) block per table.
CREATE UNIQUE INDEX one_active_block_per_table ON table_blocks (table_id) WHERE unblocked_at IS NULL;

ALTER TABLE bookings ADD COLUMN updated_at INTEGER;
ALTER TABLE bookings ADD COLUMN updated_by INTEGER REFERENCES users (id);
