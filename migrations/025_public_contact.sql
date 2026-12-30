-- Contact details of the public page (docs/public-page.md): one row at most, none until an administrator saves them.
-- Additive only. NULL = not filled. The lengths are the database's ceiling; the editor's limits live in the server.
CREATE TABLE public_contact (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  address TEXT CHECK (length(address) BETWEEN 1 AND 200),
  phone TEXT CHECK (length(phone) BETWEEN 6 AND 40),
  email TEXT CHECK (length(email) BETWEEN 3 AND 254),
  updated_at INTEGER NOT NULL,
  updated_by INTEGER NOT NULL REFERENCES users (id)
);
