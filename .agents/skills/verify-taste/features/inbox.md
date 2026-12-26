# Inbox, pending memories & discarded

Private curation queues for the owner. Agents save references into the inbox (`/inbox`), where the owner reviews, edits, publishes to the public gallery, or discards them. Discarded sources are tracked on `/inbox/discarded` so agents skip them in the future.

## Sub-features

- Inbox queue (`/inbox`) showing pending items saved by agents, with count badge in the header.
- Item review actions: publish, edit, or discard.
- Item drawer (`/inbox?item=<id>`, masked to `/items/<id>`), opened from an item's title: Publish and Discard advance to the next item in the list and close after the last one; Delete closes. Reloading the masked URL opens the full `/items/<id>` page, as from the gallery.
- An item with several files has a `1/N` badge on its thumbnail, which is a link (`Preview <n> files`) to the same drawer. One with only clips shows a film icon.
- Memories tab (`/inbox/memories`): the memories agents proposed, newest first, with Publish, Discard and Delete, single and bulk, and `Edit`, which opens the [memory form](memories.md#gotchas) in the row and leaves the memory pending. The tab's other actions stay disabled while the form is open. It lists the newest 100. Evidence thumbnails open the item in the drawer over the tab.
- Counts: the header's `Inbox, <n> waiting` adds items and memories; the tab's `Memories, <n> waiting` counts only memories.
- Discarded list (`/inbox/discarded`) showing previously rejected sources. Discarded memories are not listed.
- Signed-out protection: all three routes render `Page not found` when accessed without an owner session.

## How to get to it (user POV)

Sign in as the owner and click `Inbox` in the top header, then switch between `Inbox`, `Memories` and `Discarded` in the inbox view.

## Driving it with e2e

- **Preconditions**: Local DB seeded with `pnpm db:seed` (`seed-10` and `seed-11` are inbox items).
- Signed out: navigate to `/inbox`, `/inbox/memories` and `/inbox/discarded` → each renders `Page not found` with a `Back to the gallery` link, and none exposes inbox items or memories.
- Signed in as owner (`{ session: 'owner' }`, saved by `tests/auth.setup.e2e.ts`): open `/inbox` → shows the `Inbox views` navigation and, after `pnpm db:seed`, `Inbox image` and `Inbox note`.
- Pending memories: `pnpm db:seed` creates none; propose them with the MCP tool `save_memory`, as `tests/memories.e2e.ts` does.

## Gotchas

- Discarding a memory leaves its text blocked for agents. To clean up, add the same text on [`/memories`](memories.md) and delete it there.
- The owner session comes from the test login at `/test-login`, not Google; see the skill's Drive section.
- Local Google OAuth sign-in completes only on `http://localhost:3000`–`3009`, the redirect URIs registered with Google; on `127.0.0.1` it stops at `redirect_uri_mismatch`.
