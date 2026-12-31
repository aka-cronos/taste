-- Which row of `items_fts` belongs to each item. That table can only find a
-- row by its words or its rowid, so the triggers below read the whole index to
-- find one item. This maps the item to the rowid. No foreign key: a cascade
-- would delete the mapping before `items_fts_delete` reads it, and leave the
-- item's search row behind.
CREATE TABLE item_fts_ids (
  fts_rowid INTEGER PRIMARY KEY,
  item_id TEXT NOT NULL UNIQUE
);
INSERT INTO item_fts_ids (fts_rowid, item_id)
SELECT rowid, item_id FROM items_fts;

DROP TRIGGER items_fts_insert;
DROP TRIGGER items_fts_update;
DROP TRIGGER items_fts_delete;
DROP TRIGGER item_tags_fts_insert;
DROP TRIGGER item_tags_fts_delete;
DROP TRIGGER tags_fts_rename;

-- `INSERT OR REPLACE` deletes the old item without running `items_fts_delete`,
-- so the insert drops the search row that item still has.
CREATE TRIGGER items_fts_insert AFTER INSERT ON items BEGIN
  DELETE FROM items_fts
  WHERE rowid = (SELECT fts_rowid FROM item_fts_ids WHERE item_id = new.id);
  INSERT INTO item_fts_ids (item_id) VALUES (new.id);
  INSERT INTO items_fts (rowid, item_id, title, description, note, tags)
  SELECT fts_rowid, new.id, new.title, new.description, new.note, ''
  FROM item_fts_ids WHERE item_id = new.id;
END;

CREATE TRIGGER items_fts_update AFTER UPDATE OF title, description, note ON items BEGIN
  UPDATE items_fts
  SET title = new.title, description = new.description, note = new.note
  WHERE rowid = (SELECT fts_rowid FROM item_fts_ids WHERE item_id = new.id);
END;

CREATE TRIGGER items_fts_delete AFTER DELETE ON items BEGIN
  DELETE FROM items_fts
  WHERE rowid = (SELECT fts_rowid FROM item_fts_ids WHERE item_id = old.id);
  DELETE FROM item_fts_ids WHERE item_id = old.id;
END;

CREATE TRIGGER item_tags_fts_insert AFTER INSERT ON item_tags BEGIN
  UPDATE items_fts
  SET tags = (
    SELECT coalesce(group_concat(t.name, ' '), '')
    FROM item_tags it JOIN tags t ON t.id = it.tag_id
    WHERE it.item_id = new.item_id
  )
  WHERE rowid = (SELECT fts_rowid FROM item_fts_ids WHERE item_id = new.item_id);
END;

CREATE TRIGGER item_tags_fts_delete AFTER DELETE ON item_tags BEGIN
  UPDATE items_fts
  SET tags = (
    SELECT coalesce(group_concat(t.name, ' '), '')
    FROM item_tags it JOIN tags t ON t.id = it.tag_id
    WHERE it.item_id = old.item_id
  )
  WHERE rowid = (SELECT fts_rowid FROM item_fts_ids WHERE item_id = old.item_id);
END;

CREATE TRIGGER tags_fts_rename AFTER UPDATE OF name ON tags BEGIN
  UPDATE items_fts
  SET tags = (
    SELECT coalesce(group_concat(t.name, ' '), '')
    FROM item_tags it JOIN tags t ON t.id = it.tag_id
    WHERE it.item_id = items_fts.item_id
  )
  WHERE rowid IN (
    SELECT f.fts_rowid FROM item_tags it JOIN item_fts_ids f ON f.item_id = it.item_id
    WHERE it.tag_id = new.id
  );
END;

-- Items in any status by activity, as agents list them.
CREATE INDEX items_activity ON items (coalesce(published_at, created_at) DESC, id DESC);
