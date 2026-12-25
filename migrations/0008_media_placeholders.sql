-- A tiny blurred stand-in for each stored image, shown until the image loads.

-- A `data:image/webp;base64,…` URI of a few hundred bytes, which pages carry
-- inline. Only ever made here from the stored original.
ALTER TABLE item_media ADD COLUMN placeholder TEXT;
-- When the placeholder was settled, even if the file gets none. Null means the
-- backfill still has to try, which includes every image the previous version
-- saves while this migration is applied. Unix epoch milliseconds.
ALTER TABLE item_media ADD COLUMN placeholder_at INTEGER;

DROP INDEX item_media_variants_pending;
CREATE INDEX item_media_pending ON item_media (file_key)
  WHERE variants_at IS NULL OR placeholder_at IS NULL;
