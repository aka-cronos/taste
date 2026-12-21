# Collections

Private groups of items that the owner curates by theme or project. An item can be in several, and being in one changes neither its tags nor its status.

## Sub-features

- Index (`/collections`): cards by name with an automatic cover (the image added last, or an icon when no item has one), item count and description, and `New collection`.
- Detail (`/collections/<id>`): `Edit collection`, `Delete collection`, search, type and tag filters, and `Sort by` (`Newest added` by default, `Oldest added`, `Title A–Z`, `Title Z–A`). Filters and order live in the URL. Untitled items come last in both title orders.
- Item drawer over the detail (`/collections/<id>?item=<id>`, masked to `/items/<id>`).
- Membership: the `Collections` field in an item's detail, in the drawer and on `/items/<id>`.
- Signed-out protection: both routes render `Page not found`, whether or not the collection exists.

## How to get to it (user POV)

Sign in as the owner and click `Collections` in the header (an icon on phones).

## Driving it with e2e

- **Preconditions**: Local DB seeded with `pnpm db:seed`; use the `owner` session.
- Create two collections, open `/items/seed-01` and `/items/seed-10` (inbox) and add each to both, then filter, sort, reload and delete one collection. The items stay in the gallery and the inbox.
- Signed out: `/collections` and `/collections/<id>` render `Page not found`, and `/items/seed-01` shows no collections.

## Gotchas

- Inbox items in a collection carry an `Inbox` badge and have no Share button.
- `pnpm db:seed` replaces the `seed-*` items, which drops their memberships.
