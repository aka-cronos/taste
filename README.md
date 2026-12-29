# taste

A personal, self-hostable reference gallery: your taste, curated by you and your agents over MCP.

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
cp .dev.vars.example .dev.vars   # then fill in the values
pnpm db:migrate:local            # apply D1 migrations to the local database
pnpm db:seed                     # optional: sample items and images
pnpm dev                         # http://localhost:3000
```

`pnpm db:seed` fills the local database and bucket with sample items of every
type, including two inbox items that must never show on the public page. It is
safe to rerun and never touches remote resources.

The maintainer renders `.dev.vars` from `.dev.vars.tpl` with 1Password
(`envsync`); everyone else copies `.dev.vars.example` as shown.

`pnpm dev` runs the app inside the Workers runtime with local D1 (`DB`) and R2
(`BUCKET`) bindings. `GET /api/health` reports whether both are reachable.
Stored images and MP4 clips are served from R2 at `/media/<key>`: files of published
items are public, files of inbox items are visible to the owner only. Browsers
keep the files of published items but ask before each use, so an unchanged file costs a
`304` and hiding or deleting an item takes effect on the next request; they keep nothing
of inbox items. Media responses also support range requests, so clips can seek.

An item holds up to 10 files, in order: PNG, JPEG, GIF or WebP images up to 10 MB and
MP4 clips up to 15 MB. The first is its cover, which cards show; the item's detail shows every file. For now
only agents can save more than one. Clips play muted and in a loop while they are in
view, and stay on their first frame for people who prefer reduced motion. A YouTube or
Vimeo link keeps only its thumbnail and sends viewers to the original.

Saving a PNG, JPEG or WebP image also stores two lighter WebP versions next to
the original, each only when it is smaller: a preview (up to 600 px wide) for
lists and a display version (up to 2048 px on its long edge) for the item's
detail, where **Load original** shows the original. An item opened from its card shows the
preview until the display version is ready. GIFs and MP4 clips keep only the original.
The [Cloudflare Images](https://developers.cloudflare.com/images/) binding
(`IMAGES`) makes them; `pnpm dev` simulates it offline and free of charge, without
WebP animation or the exact quality.

Each saved image uses three transformations: those two versions and the tiny
blurred placeholder shown while it loads. A GIF uses one, for its placeholder.
Cloudflare's free plan includes 5,000 unique transformations a month and never
charges beyond them: images saved after that keep only their original, without a
placeholder, until you
[generate what is missing](docs/deployment.md#image-versions-of-existing-items).
On the Images Paid plan, further ones cost $0.50 per 1,000 (see
[pricing](https://developers.cloudflare.com/images/pricing/)).

Checks: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
After changing `wrangler.jsonc`, run `pnpm cf-typegen` to refresh the binding types.

## Owner sign-in

Only one person, the owner, can sign in, with Google. Any other Google account
is turned away and no user is created for it.

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
   create an OAuth client of type **Web application**. Add
   `http://localhost:3000/api/auth/callback/google` and
   `https://<your-domain>/api/auth/callback/google` as authorized redirect URIs.
2. Set the variables listed in `.dev.vars.example`: `OWNER_EMAIL`,
   `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`. Locally they go in `.dev.vars`; in production, add
   them as secrets with `pnpm exec wrangler secret put <NAME>`.

The Worker creates and updates the auth tables in D1 on the first request that
needs auth after a deploy, so there is no migration to run for them.

## Deploy

`pnpm run deploy` builds and deploys the Worker. On the first deploy, Wrangler
creates the production D1 database and R2 bucket declared in `wrangler.jsonc`.
Before deploying your own copy, change the `routes` pattern to your domain and
configure your own Preview resources as described below.

For the owner’s Git connection, preview builds, and branch protection setup, see
[deployment setup](docs/deployment.md). For contributions, see
[CONTRIBUTING.md](CONTRIBUTING.md).

## Item curation and takedown contact

Sign in and open an item to edit its title, description, note, tags and credit
in place. Tag suggestions include existing inbox tags and are owner-only.
Move an item to the inbox to hide it; its detail URL stays accessible to the
owner, who can publish it again. Deleting an item requires confirmation and
permanently removes its stored files with their lighter versions, tag links and search entry.

Group items by theme or project in **Collections**. Create one from the header
link, then add items to it from their detail view; inbox items can be in
collections too. A collection has its own page with search, tag and type filters
and a choice of order. Collections are private: only the owner can see them.
Deleting one keeps its items.

Set `CONTACT_URL` in `wrangler.jsonc` (`vars`) to an `https://` contact page or a
`mailto:` address to show a “Request removal” link in the site footer. Leave it
empty to omit the link. Locally, it can be overridden in `.dev.vars`.

## Links to X posts

A link you paste from X is saved, but X may not give Taste the post's title, text or cover, so the item can end up with little more than its link. To get the full post, save it through a connected agent that can read X, such as Grok: ask it to send the post as `sourceUrl`, a `title`, a `description` and the post's files in `media`, which takes MP4 clips up to 15 MB (see [MCP writes](#mcp-writes)). The agent has to set the type: `image` for a post with files, `link` for one with only text. Do this instead of pasting the link: once a link is saved, saving it again only merges tags, so delete the first item if you want the agent's version.

Without an agent, open the saved item to edit its title and description by hand, or add the post's image as a separate image item.

## MCP writes

Connect an MCP client to `/mcp` and complete owner OAuth consent. The initial
authentication challenge requests `mcp:read mcp:write`, and client registration
defaults to `mcp:read mcp:write offline_access`. The owner must explicitly
approve read and write access before a token can save or edit references.
Clients can still request only `mcp:read` for read-only access. Existing tokens
keep their original permissions; reconnect existing clients to request both
scopes. If a client reuses a saved read-only scope, recreate its connection or
configure it to request `mcp:read mcp:write` explicitly.

- `save_item` requires `type` (`image`, `link`, or `note`) and a non-empty
  `description`. For a post, pass `sourceUrl` with `type: "link"`. For its files, on
  `image` and `link` items, pass `media`: up to 10 entries in order, each a `url` or raw
  `base64` plus `contentType` (PNG, JPEG, GIF or WebP up to 10 MB, MP4 up to 15 MB).
  Prefer `url`: base64 files travel together in one request, which `/mcp` limits to 24
  MB so that it fits in a Worker's memory. That is up to 17 MB of files; a larger
  request gets a `413` before any file is checked. `imageUrl`, or `imageBase64` plus
  `imageContentType`, is shorthand for one image on `image` items and cannot be combined
  with `media`. One invalid file rejects the whole save. A link without `media` gets the
  page's own cover, if the page offers one. For a video over 15 MB, use `type: "link"`
  without `media`. For a note, pass `note`; cite sources with `creditUrl`. Notes reject `sourceUrl` so they
  cannot collide with saved links or images.
- Optional metadata: `title`, `tags`, `creditAuthor`, `creditUrl`, and `note`.
  New items always enter the inbox with agent origin. Duplicates return
  `duplicate: true` and the existing item, merging tags while preserving its
  metadata and visibility. An item is a duplicate when its `sourceUrl` or any of its
  files is already saved. Discarded sources are rejected, any single file of a
  discarded item included.
- `update_item` takes `id` and any of `title`, `description`, `note`, `tags`,
  `creditAuthor`, or `creditUrl`. Only supplied fields change; `tags` replaces
  the tag list. Empty strings clear optional text and credit fields.
- `save_memory` takes `text` (up to 500 characters), an insight about your taste,
  and optional `evidence`, up to 5 ids of saved items that show it. New memories
  wait in the inbox. A text that is already saved or that you discarded is
  rejected.

No write tool can change visibility, origin, or source, publish or delete
anything, or edit a memory. Read-only tokens cannot discover or call write tools.

## Taste memories

Memories are short insights about your taste, such as “Light, almost monochrome
dashboards with a single accent.” Agents propose them as they curate; the ones
you approve form your taste profile, which `get_taste_profile` returns to any
connected agent, along with up to 20 insights you discarded lately. It lists evidence as
item ids only, so agents call `get_item` when they need an example. Visitors
never see memories.

Pending memories wait in the **Memories** tab of your inbox, where you publish, discard or delete them, one or several at a time. You can edit one's text and evidence before you publish it. Open **Memories** from the header to see the published ones, add your own, edit their text and evidence, or delete them. A memory you add is published at once. Discard means agents can't propose that text again until you add it yourself; delete remembers nothing.

## Connected agents

Open **Settings** from the header to see the agents you approved. The page also
has the MCP URL and the steps to add it to Claude, ChatGPT and Codex. An agent is
**Pending** until its first call to `/mcp` and **Connected** after it.
Disconnecting an agent removes its approval and its tokens: its next call is
rejected even if its access token had not expired, and so is a call that was
still arriving. To use it again, connect it
and approve it like the first time. Other agents keep working.

## Account and feedback

**Settings** also shows the account you are signed in with, has **Sign out**, and links to
the Taste project for feedback: a GitHub issue, or a direct message on X.

## Agent guidance

Taste has no AI of its own: the connected agent tags and describes what it
saves. Guidance comes in two layers.

- **MCP** (any client, Grok included): the server instructions and tool
  descriptions teach agents to call `get_taste_profile` and `list_tags` first,
  reuse existing tags, write rich visual descriptions, always pass credit and
  propose a memory when at least 2 saved items show a pattern. The server also
  offers prompts: `find_references` for every token, plus `curate_likes` and
  `save_url` when the token has write access.
- **Skill** (Claude Code, Codex and other skill-aware agents): install the
  `taste` skill for longer flows (reviewing likes, saving URLs, re-tagging):

  ```sh
  npx skills add aka-cronos/taste
  ```
