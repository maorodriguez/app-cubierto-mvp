-- Interface appearance of each user: color theme and color mode. Existing users keep the classic theme following the device. Additive only.
ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'classic' CHECK (theme IN ('classic', 'ocean', 'forest', 'sunset'));
ALTER TABLE users ADD COLUMN color_mode TEXT NOT NULL DEFAULT 'system' CHECK (color_mode IN ('system', 'light', 'dark'));
