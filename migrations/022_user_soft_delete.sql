-- Soft delete of users (borrado lógico): a deleted user keeps their row (bookings and records stay attributed to them) and their email stays reserved.
-- Additive only: existing users stay not deleted (NULL).
ALTER TABLE users ADD COLUMN deleted_at INTEGER;
