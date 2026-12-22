-- Taste memories: short insights about the owner's taste, with the items that
-- show them. Only the owner and their agents can read them.

CREATE TABLE memories (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL CHECK (length(text) <= 500),
  -- What makes two memories the same one (see normalizeText).
  normalized_text TEXT NOT NULL UNIQUE CHECK (normalized_text <> ''),
  origin TEXT NOT NULL CHECK (origin IN ('manual', 'agent')),
  status TEXT NOT NULL CHECK (status IN ('inbox', 'published')),
  -- Unix epoch milliseconds.
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER,
  CHECK (status = 'inbox' OR published_at IS NOT NULL)
);

-- Deleting an item removes it from the evidence and leaves a gap in the
-- positions; the memory stays.
CREATE TABLE memory_evidence (
  memory_id TEXT NOT NULL REFERENCES memories (id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 4),
  PRIMARY KEY (memory_id, position),
  UNIQUE (memory_id, item_id)
) WITHOUT ROWID;

CREATE INDEX memory_evidence_item ON memory_evidence (item_id);

-- Memories the owner discarded from the inbox, so agents do not propose them
-- again.
CREATE TABLE memory_discards (
  id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  normalized_text TEXT NOT NULL UNIQUE,
  -- Unix epoch milliseconds.
  discarded_at INTEGER NOT NULL
);

CREATE INDEX memory_discards_discarded_at ON memory_discards (discarded_at DESC, id DESC);
