# Save a URL

1. Open the URL and look at it: find the creator, the post or page, and the
   largest file for each of its visuals.
2. Call `get_taste_profile` and `list_tags` (once per session).
3. Call `save_item` per keeper, following the curation standard. A post
   becomes one image item with all its files in `media`; a page becomes one
   link item; a direct image URL becomes an image item with `imageUrl`. Pass
   the owner's own words, if any, as `note`.
4. If the saves complete a pattern that meets the taste profile rules, call
   `save_memory`.
5. Report each result: saved with which tags, `duplicate: true` (Taste merged
   your tags into the existing item), or rejected as discarded, plus any memory
   you proposed.

Done when every visual worth keeping at the URL is saved or accounted for in
the report.
