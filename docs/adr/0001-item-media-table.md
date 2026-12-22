# One table for all item media, with the cover still on `items`

Items grew from one stored image to an ordered list of files. `item_media` holds every file, the cover included, and is the only place reads look. The cover columns on `items` stay and are still written on insert, because migrations run before the deploy: the previous version keeps reading and writing them until then, and again after a rollback. Triggers copy what that version writes into `item_media`. `discard_hashes` relates to `discards.content_hash` the same way.

## Considered options

- **Cover on `items`, only the extra files in a new table**: needs no copying, but deduplication, `/media` access, deletion and the variants backfill would each work over two places, and moving a file to or from the cover would move it between tables.
- **A JSON column on `items`**: file hashes could not be indexed for deduplication.

## Consequences

- Code that reads files uses `item_media`. `items.image_key` and the columns next to it can go stale and are only for the previous version.
- Dropping those columns and the triggers takes a later migration, once no version that needs them can come back. `image_key` is part of a `CHECK`, so that rebuilds `items`.
- While rolled back, the previous version deletes only the covers of new items from R2, and remembers only the cover of what it discards.
