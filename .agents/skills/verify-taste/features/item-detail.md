# Item detail & editor

Each published item can be viewed either in a drawer over the gallery or the inbox (`/?item=<id>`, `/inbox?item=<id>`, both masked to `/items/<id>`) or on its standalone page (`/items/<id>`). Signed-in owners can also view inbox items and edit or delete items from the detail view.

## Sub-features

- Masked drawer view from the gallery grid with close action returning to `/`.
- Standalone item page (`/items/<id>`) with title, image/link/note body, description, credit, tags, and Open Graph / Twitter share metadata for published items.
- Image items and link covers show the display version when there is one, with a `Load original (<size>)` button that swaps in the original in place; cards, inbox thumbnails and collection covers show the preview. Without versions (seeded SVGs, GIFs, small images) every view shows the original and there is no button.
- Several files show in a carousel (`getByRole('region', 'Files')`) that moves with `Previous slide` / `Next slide`, the `Show file <n>` dots, the arrow keys and sideways swipes. The arrows sit beside the dots, under the files, so they never cover one. Slides off screen are `inert`; clips in them pause. A single file shows without a carousel.
- Clips start muted and looped, with no native controls and nothing over them. Each is one button, `Pause <title>` / `Play <title>`: a tap, Enter or Space pauses it and shows a play icon, and another plays it. One that cannot start on its own (reduced motion, low power mode) shows its first frame with that icon. One the viewer pauses stays paused when its slide comes back.
- YouTube and Vimeo links say `Watch on YouTube` / `Watch on Vimeo` instead of `Open link`, and their thumbnail opens the original too.
- While an image loads, its box already has the final size and shows the blurred placeholder (`[data-placeholder]`), then the image fades in; `Load original` goes back to the placeholder meanwhile. Seeded SVGs have no placeholder and show a grey box, so publish a PNG to see one. Cards, inbox thumbnails and collection covers work the same way.
- Not-found state (`Item not found` with `Back to the gallery` link) for unknown IDs or inbox items when signed out.
- Owner editor (`/items/<id>?edit=true` or edit toggle) for updating metadata, tags, status, or deleting an item; inbox items can also be discarded. Leaving with unsaved edits asks first, in the drawer and on the full page.
- Collections field (owner only), above the editor: picking or removing a collection saves at once, for published and inbox items.

## How to get to it (user POV)

Click any card in the gallery on `/` to open the drawer, or navigate directly to `/items/<id>`.

## Driving it with e2e

- **Preconditions**: Local DB seeded with `pnpm db:seed` (`seed-01` is `Solstice poster`, `seed-10` is an inbox item).
- From `/`, tap `getByRole('link', 'Solstice poster')` → drawer opens with the item's title, description (`Orange disc over warm paper, Swiss poster layout.`), credit (`Studio Example`), and tags (`poster`, `swiss`, `warm`); URL shows `/items/seed-01`.
- Navigate directly to `/items/seed-01` → standalone detail page renders with document title `Solstice poster · Taste`.
- Navigate to `/items/does-not-exist` or `/items/seed-10` while signed out → renders `Item not found` and `Back to the gallery` link.

## Gotchas

- Owner editing, publishing, and deleting require an owner session; use the `owner` session from the test login.
- Inbox items never emit Open Graph or Twitter share tags even when viewed by the owner.
- The play icon on a paused clip is not `[data-play-mark]`, which marks YouTube and Vimeo links only.
- `Save changes` stays disabled until the page hydrates, like every form's submit button.
