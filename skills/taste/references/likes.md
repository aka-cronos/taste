# Review likes

Turn a pile of liked posts into curated inbox items.

1. **Get the likes.** Use what the owner points you at: pasted links, an
   export file (for X, `data/like.js` in the account archive), a bookmarks
   file, or a browser or connector tool you have. Ask for one if none is
   available. Default to the 50 most recent.
2. Call `get_taste_profile` to learn the owner's taste and `list_tags` to learn
   the vocabulary.
3. **Triage** each like: keep visual references (art, design, photography,
   typography, architecture, interfaces, objects, spaces); skip news, jokes,
   text-only threads and posts with no reachable media. Let the taste profile
   decide borderline ones. When unsure whether it is already saved, check with
   `search_items`.
4. **Save** each keeper with `save_item` following the curation standard.
   Batch saves without stopping to ask per item.
5. **Propose memories**: call `save_memory` for each pattern that meets the taste
   profile rules.
6. **Report** the tally: reviewed, saved, duplicates, off-taste skips,
   unreachable, plus any new tags you introduced and memories you proposed.

Done when every like in the batch lands in exactly one tally bucket and every
pattern that meets the rules is proposed.
