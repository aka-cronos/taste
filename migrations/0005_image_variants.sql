-- Lighter versions of a stored image, generated when it is saved or by the
-- backfill. A version exists only when it is smaller than the original, which
-- is always kept; without one, views show the original.

ALTER TABLE items ADD COLUMN preview_key TEXT;
ALTER TABLE items ADD COLUMN display_key TEXT;
-- Size of the original.
ALTER TABLE items ADD COLUMN original_bytes INTEGER;
-- When the versions were settled, even if none was worth storing. Null means
-- the backfill still has to try. Unix epoch milliseconds.
ALTER TABLE items ADD COLUMN variants_at INTEGER;

CREATE UNIQUE INDEX items_preview_key ON items (preview_key) WHERE preview_key IS NOT NULL;
CREATE UNIQUE INDEX items_display_key ON items (display_key) WHERE display_key IS NOT NULL;
CREATE INDEX items_variants_pending ON items (id) WHERE image_key IS NOT NULL AND variants_at IS NULL;
