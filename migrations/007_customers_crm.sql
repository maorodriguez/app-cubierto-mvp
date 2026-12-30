-- Customer CRM data: birthday, notes and VIP flag. Additive only.
-- birthday is 'MM-DD' with no year on purpose (the date of birth is not stored); the code checks day/month validity.
ALTER TABLE customers ADD COLUMN birthday TEXT CHECK (birthday IS NULL OR birthday GLOB '[01][0-9]-[0-3][0-9]');
ALTER TABLE customers ADD COLUMN vip INTEGER NOT NULL DEFAULT 0 CHECK (vip IN (0, 1));
ALTER TABLE customers ADD COLUMN notes TEXT;
ALTER TABLE customers ADD COLUMN updated_at INTEGER;
ALTER TABLE customers ADD COLUMN updated_by INTEGER REFERENCES users (id);

-- Needed for the list figures and each customer's history.
CREATE INDEX bookings_customer ON bookings (customer_id);

-- Search also covers the email (lowercase) of customers who already have one.
UPDATE customers SET search = search || ' ' || lower(email) WHERE email IS NOT NULL AND email <> '';
