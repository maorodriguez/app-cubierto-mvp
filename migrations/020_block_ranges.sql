-- Table blocks with a scheduled end or range. Additive for the data: existing rows keep both columns NULL,
-- which means "from blocked_at until unblocked", exactly as before.
-- starts_at: effective start when it is in the future at creation (else NULL, the block starts at blocked_at).
-- ends_at: the block lifts by itself at that instant (exclusive). Epoch milliseconds, like blocked_at.
ALTER TABLE table_blocks ADD COLUMN starts_at INTEGER;
ALTER TABLE table_blocks ADD COLUMN ends_at INTEGER CHECK (ends_at IS NULL OR ends_at > COALESCE(starts_at, blocked_at));

-- A table can now have several blocks that are not unblocked (past, active and future ones, never overlapping:
-- the application enforces that). The old index allowed a single unclosed row per table; it remains as a safety
-- net only for the legacy shape (immediate and open-ended).
DROP INDEX one_active_block_per_table;
CREATE UNIQUE INDEX one_open_block_per_table ON table_blocks (table_id) WHERE unblocked_at IS NULL AND starts_at IS NULL AND ends_at IS NULL;
CREATE INDEX table_blocks_live ON table_blocks (table_id) WHERE unblocked_at IS NULL;
