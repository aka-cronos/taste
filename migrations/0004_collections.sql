-- Collections: named groups of items the owner curates. Only the owner can
-- read them. Deleting a collection or an item removes the membership alone.

CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  description TEXT NOT NULL DEFAULT '',
  -- Unix epoch milliseconds.
  created_at INTEGER NOT NULL
);

CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  -- Unix epoch milliseconds.
  added_at INTEGER NOT NULL,
  PRIMARY KEY (collection_id, item_id)
) WITHOUT ROWID;

CREATE INDEX collection_items_added ON collection_items (collection_id, added_at DESC, item_id DESC);
CREATE INDEX collection_items_item ON collection_items (item_id);
