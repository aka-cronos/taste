# Memories

The owner's published memories: the taste profile that agents read. Pending ones wait in the inbox, see [inbox.md](inbox.md).

## Sub-features

- List (`/memories`): published memories, newest first, each with its evidence thumbnails, `Edit <text>` and `Delete <text>` (behind a confirmation). There is no Discard.
- `Add memory` publishes at once. One form is open at a time; the other `Edit` buttons and `Add memory` stay disabled meanwhile.
- Item drawer over the page (`/memories?item=<id>`, masked to `/items/<id>`), opened from an evidence thumbnail. Reloading the masked URL opens the full `/items/<id>` page.
- Signed-out protection: `/memories` renders `Page not found`, and the header has no `Memories` link.

## How to get to it (user POV)

Sign in as the owner and click `Memories` in the header (an icon on phones).

## Driving it with e2e

- **Preconditions**: the `owner` session, and items for the evidence (`pnpm db:seed`, which creates no memories).
- Add a memory with evidence, edit it, reload and delete it. An agent's memory shows up here once it is published from `/inbox/memories`.

## Gotchas

- The form works the same here and in the inbox's Memories tab. Leaving either page with an unsaved memory opens `Discard changes?`. An item or Settings opened over the page keeps the draft without asking, and `Cancel` drops it without asking.
- The evidence picker offers published items only and matches whole words, like the gallery search. While more items match, its last option is `Show more`, which loads the next page (48 items a page) and keeps the search and the picks.
- The header link and the inbox tab are both called `Memories`: scope the locator to the `banner` or to the `Inbox views` navigation.
