# Public gallery

The home page (`/`) shows the owner's published visual references, links, and notes in a filterable grid. Visitors can search, filter by type and tags, switch themes, and open any published item; signed-in owners can also open the add-item drawer.

## Sub-features

- Full-text search (`q` query param) over title, description, note, and tags.
- Type filter (`type` query param): `All types`, `Image`, `Link`, `Note`.
- Searchable multi-select tags filter (`tags` query param) matching all selected tags (AND); selected tags show as removable chips.
- Clear filters button when any filter is active.
- Header navigation (`Taste` home link, `Sign in` / owner controls, theme toggle).
- Add-item drawer (`/?add=true`, owner only).
- Card cover: the item's first file, with a `1/N` badge when it has several. A clip plays muted, looped and without controls; a YouTube or Vimeo link shows a play mark (`[data-play-mark]`) over its thumbnail.

## How to get to it (user POV)

Open `/` directly or click `Taste` in the top header.

## Driving it with e2e

- **Preconditions**: Local DB migrated and seeded with `pnpm db:seed` (provides 9 published items and 2 hidden inbox items).
- Open `/` → grid shows published seed items (for example `getByRole('link', 'Solstice poster')`, `getByText('The return of the grid')`, `getByText('Restraint')`) and never shows `Inbox image` or `Inbox note`.
- Fill `Search` (`#gallery-search`) with `Solstice` and press Enter (there is no Search button) → URL updates with `?q=Solstice`, grid narrows to `getByRole('link', 'Solstice poster')`, and `Clear filters` appears.
- Select `Note` in `Type` (`#gallery-type`) → URL updates with `type=note`, only note items render.
- Type in the `Tags (match all selected)` combobox (`#gallery-tags`) and pick an option (for example `poster`) → URL updates with `tags=...`, only items with every selected tag render. `Remove poster` on its chip clears it.
- Click `Clear filters` → query parameters clear and the full published grid returns.
- Click the theme toggle in the header → document theme class updates without errors.

## Gotchas

- Image cards do not render their title as visible text; match them by accessible link name (`getByRole('link', 'Solstice poster')`), not `getByText`.
- A clip starts downloading only after the page's `load` event, once it is in view: poll its `paused` and `currentTime`. With reduced motion it loads its first frame (`readyState` ≥ 2) and stays paused at 0.
- Inbox items (`seed-10`, `seed-11`) must never appear on `/` or in the public tag list.
- Opening an item from the gallery uses a masked URL: browser address bar changes to `/items/<id>` while staying in the gallery drawer (`/?item=<id>`). Reloading navigates to the full `/items/<id>` page.
- `Add` item drawer is only rendered when signed in as the owner; use the `owner` session from the test login.
