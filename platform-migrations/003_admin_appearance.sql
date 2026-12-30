-- Interface appearance of each platform administrator (theme and color mode); existing ones keep the classic theme following the device.
ALTER TABLE platform_admins ADD COLUMN theme TEXT NOT NULL DEFAULT 'classic' CHECK (theme IN ('classic', 'ocean', 'forest', 'sunset'));
ALTER TABLE platform_admins ADD COLUMN color_mode TEXT NOT NULL DEFAULT 'system' CHECK (color_mode IN ('system', 'light', 'dark'));
