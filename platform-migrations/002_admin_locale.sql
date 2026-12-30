-- Interface language of each platform administrator ('es' or 'en'); existing ones keep Spanish.
ALTER TABLE platform_admins ADD COLUMN locale TEXT NOT NULL DEFAULT 'es' CHECK (locale IN ('es', 'en'));
