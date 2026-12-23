-- Every stored file of an item, in order: images and short MP4 clips. The one
-- at position 0 is the cover. This table is where files are read from; the
-- file columns of `items` stay for the version that is live while this
-- migration is applied, which a rollback would bring back.

CREATE TABLE item_media (
  -- R2 key of the original.
  file_key TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  -- Null for images saved before this table; R2 knows their type.
  content_type TEXT,
  width INTEGER,
  height INTEGER,
  -- SHA-256 of the original, for deduplication. Null for covers taken from a
  -- linked page: they do not identify it. Not unique here, so a save by the
  -- previous version, which knows only covers, never fails on it.
  content_hash TEXT,
  original_bytes INTEGER,
  -- Lighter versions, as 0005 describes them.
  preview_key TEXT UNIQUE,
  display_key TEXT UNIQUE,
  variants_at INTEGER,
  UNIQUE (item_id, position)
);

CREATE INDEX item_media_content_hash ON item_media (content_hash) WHERE content_hash IS NOT NULL;
CREATE INDEX item_media_variants_pending ON item_media (file_key) WHERE variants_at IS NULL;

INSERT INTO item_media (file_key, item_id, position, width, height,
  content_hash, original_bytes, preview_key, display_key, variants_at)
SELECT image_key, id, 0, image_width, image_height, content_hash,
  original_bytes, preview_key, display_key, variants_at
FROM items WHERE image_key IS NOT NULL;

-- Whoever inserts an item with a cover gets its media row: the previous
-- version and the seed script know only `items`.
CREATE TRIGGER items_media_insert AFTER INSERT ON items
WHEN new.image_key IS NOT NULL BEGIN
  INSERT INTO item_media (file_key, item_id, position, width, height,
    content_hash, original_bytes, preview_key, display_key, variants_at)
  VALUES (new.image_key, new.id, 0, new.image_width, new.image_height,
    new.content_hash, new.original_bytes, new.preview_key, new.display_key,
    new.variants_at);
END;

-- Only the previous version still records a cover's lighter versions here.
CREATE TRIGGER items_media_variants AFTER UPDATE OF variants_at ON items
WHEN new.variants_at IS NOT NULL BEGIN
  UPDATE item_media
  SET width = new.image_width, height = new.image_height,
    original_bytes = new.original_bytes, preview_key = new.preview_key,
    display_key = new.display_key, variants_at = new.variants_at
  WHERE file_key = new.image_key AND variants_at IS NULL;
END;

-- Every file hash of a discarded item. `discards.content_hash` keeps the
-- cover's, for the same reason as above.
CREATE TABLE discard_hashes (
  discard_id INTEGER NOT NULL REFERENCES discards (id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  PRIMARY KEY (discard_id, content_hash)
) WITHOUT ROWID;

CREATE INDEX discard_hashes_content_hash ON discard_hashes (content_hash);

INSERT INTO discard_hashes (discard_id, content_hash)
SELECT id, content_hash FROM discards WHERE content_hash IS NOT NULL;

CREATE TRIGGER discards_hashes_insert AFTER INSERT ON discards
WHEN new.content_hash IS NOT NULL BEGIN
  INSERT INTO discard_hashes (discard_id, content_hash)
  VALUES (new.id, new.content_hash);
END;
