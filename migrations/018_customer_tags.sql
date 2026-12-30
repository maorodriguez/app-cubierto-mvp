-- Customer tags ("Etiquetas"): free labels per restaurant, many-to-many with customers. Additive only.
-- name_key is the name without accents, lowercase and with single spaces: it makes names unique ignoring case and accents.
CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
  name_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Deleting a tag removes its assignments; customers are never deleted today, the cascade keeps the table consistent if they ever are.
CREATE TABLE customer_tags (
  customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (customer_id, tag_id)
);

-- The customer filter and the tag usage counts look customers up by tag.
CREATE INDEX customer_tags_tag ON customer_tags (tag_id);
