-- Switch of each restaurant's public page at /r/<slug> (docs/public-page.md), with who last changed it and when.
-- Additive only: every existing restaurant has its page off. The author is a user id of that restaurant, without a
-- foreign key because users live in another file (as password_resets.user_id).
ALTER TABLE tenants ADD COLUMN public_page INTEGER NOT NULL DEFAULT 0 CHECK (public_page IN (0, 1));
ALTER TABLE tenants ADD COLUMN public_page_updated_at INTEGER;
ALTER TABLE tenants ADD COLUMN public_page_updated_by INTEGER;
