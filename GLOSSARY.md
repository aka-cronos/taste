# Taste

A personal gallery of visual references: one owner curates it, agents propose items to it, and visitors browse what is published.

## Language

**Owner**:
The one person who can sign in to an install, identified by the Google account in `OWNER_EMAIL`. Visitors browse without signing in.

**Item**:
One reference in the gallery. Its type is `image` (copies of its media stored in R2), `link` (a page, with optional media) or `note` (free text).

**Media**:
The files stored with an item, in order: up to 10 images and short MP4 clips. The first one is the item's **cover**. A link saved without media gets the page's own cover image, when one is available.

**Published** / **inbox**:
An item's status. Published items are public. Inbox items were saved by an agent and only the owner sees them until they are published. Who saves an item decides its status: the owner's items are published at once, an agent's always land in the inbox.

**Tag**:
A free, flat label on items. A tag is its normalized name (trimmed, lowercased, whitespace collapsed), so `Brutalism` and `brutalism` are one tag, stored and returned as `brutalism`. A tag exists only while at least one item uses it. Visitors see only the tags of published items; the owner sees every tag in use.

**Collection**:
A named group of items that the owner curates around a theme or project, with an optional description. Unlike a tag, it exists without items and never changes them: an item can be in many collections, whatever its status, and each **membership** records when the item was added. Collections are private: only the owner knows they exist.

**Memory**:
A short insight about the owner's taste, with up to 5 items as **evidence**. Agents propose memories, which wait in the inbox; the owner's own are published at once. Two memories with the same text, ignoring case and spacing, are one. Deleting an evidence item removes it from the memory, which stays. Discarding a memory (inbox only) keeps its text, so agents cannot propose it again unless the owner publishes that text. Memories are private to the owner and their agents.

**Taste profile**:
The owner's published memories. Agents read it before curating, together with the insights the owner discarded last.

**Credit**:
Who made an item and where the original lives: the credit author and URL, falling back to the source URL's hostname.

**Discard** / **delete**:
Two ways to remove an item. Discarding (inbox only) means "not for my taste": the item and its media are deleted, and a **discard entry** keeps its source URL and the hashes of all its media, so agents cannot save it, or any one of its files, again. Deleting just removes the item and leaves no entry. Adding a discarded source by hand saves it and removes the entry; the owner can also **forget** an entry from the Discarded view. An item and a discard entry never share a source.

**Source**:
What identifies where an item came from: its source URL (for an image saved without one, its cover's own URL) and the hash of each original file in its media. The cover Taste takes from a linked page does not count. No two items share a source; saving one again returns the existing item with the new tags merged in.
