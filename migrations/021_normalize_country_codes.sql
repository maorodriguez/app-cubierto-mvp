-- Dialing codes are stored without leading zeros ("+057" is "+57"): the application now normalizes them, so customers saved earlier are
-- rewritten the same way. Rows that become the same (country_code, phone) are merged first, because of UNIQUE (country_code, phone).
-- Only values like "+0..." followed by a digit are touched; anything else (even a legacy value without "+") stays as it is.
-- updated_at/updated_by are deliberately not touched: this is a data repair, not an edit by a user.

-- Every customer with the normalized code and the row that survives in its (code, phone) group: the oldest one.
CREATE TEMP TABLE cc_map AS
WITH n AS (
  SELECT id, phone, created_at,
         CASE WHEN country_code GLOB '+0[0-9]*' THEN '+' || CASE WHEN ltrim(substr(country_code, 2), '0') = '' THEN '0' ELSE ltrim(substr(country_code, 2), '0') END ELSE country_code END AS norm
  FROM customers
)
SELECT id AS old_id, FIRST_VALUE(id) OVER (PARTITION BY norm, phone ORDER BY created_at, id) AS keep_id, norm FROM n;

-- Bookings and tags move to the survivor.
UPDATE bookings SET customer_id = (SELECT keep_id FROM cc_map WHERE old_id = bookings.customer_id)
WHERE customer_id IN (SELECT old_id FROM cc_map WHERE old_id <> keep_id);

INSERT OR IGNORE INTO customer_tags (customer_id, tag_id)
SELECT m.keep_id, ct.tag_id FROM customer_tags ct JOIN cc_map m ON m.old_id = ct.customer_id WHERE m.old_id <> m.keep_id;

DELETE FROM customer_tags WHERE customer_id IN (SELECT old_id FROM cc_map WHERE old_id <> keep_id);

-- The survivor inherits the blacklist from the oldest blacklisted duplicate (one with a reason is preferred), with its reason, who and when;
-- also when the survivor is blacklisted but has no reason and a duplicate has one.
UPDATE customers SET
  blocked = 1,
  blocked_reason = (SELECT c.blocked_reason FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND c.blocked = 1 ORDER BY c.blocked_reason IS NULL, c.id LIMIT 1),
  blocked_at = (SELECT c.blocked_at FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND c.blocked = 1 ORDER BY c.blocked_reason IS NULL, c.id LIMIT 1),
  blocked_by = (SELECT c.blocked_by FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND c.blocked = 1 ORDER BY c.blocked_reason IS NULL, c.id LIMIT 1)
WHERE id IN (SELECT keep_id FROM cc_map WHERE old_id <> keep_id)
  AND ((blocked = 0 AND EXISTS (SELECT 1 FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND c.blocked = 1))
    OR (blocked = 1 AND blocked_reason IS NULL AND EXISTS (SELECT 1 FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND c.blocked = 1 AND c.blocked_reason IS NOT NULL)));

UPDATE customers SET vip = 1
WHERE vip = 0 AND EXISTS (SELECT 1 FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND m.old_id <> m.keep_id AND c.vip = 1);

-- Missing contact data is filled from a duplicate; a newly known email also goes into the search text.
UPDATE customers SET
  email = COALESCE(NULLIF(email, ''), (SELECT MIN(c.email) FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND m.old_id <> m.keep_id AND c.email <> '')),
  birthday = COALESCE(birthday, (SELECT MIN(c.birthday) FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND m.old_id <> m.keep_id)),
  notes = COALESCE(NULLIF(notes, ''), (SELECT MIN(c.notes) FROM customers c JOIN cc_map m ON m.old_id = c.id WHERE m.keep_id = customers.id AND m.old_id <> m.keep_id AND c.notes <> ''))
WHERE id IN (SELECT keep_id FROM cc_map WHERE old_id <> keep_id);

UPDATE customers SET search = search || ' ' || lower(email)
WHERE id IN (SELECT keep_id FROM cc_map WHERE old_id <> keep_id) AND email IS NOT NULL AND email <> '' AND instr(search, lower(email)) = 0;

DELETE FROM customers WHERE id IN (SELECT old_id FROM cc_map WHERE old_id <> keep_id);

UPDATE customers SET country_code = (SELECT norm FROM cc_map WHERE old_id = customers.id)
WHERE country_code <> (SELECT norm FROM cc_map WHERE old_id = customers.id);

DROP TABLE cc_map;
