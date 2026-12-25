# Taste feature map

User-facing features and their routes. Search `tests/` (the `e2eDir` in `.agents/process.json`) to find existing e2e flows covering a route.

| Feature                             | Routes / endpoints                              | Auth                                              | File                             |
| ----------------------------------- | ----------------------------------------------- | ------------------------------------------------- | -------------------------------- |
| Public gallery                      | `/`                                             | Public (owner adds items)                         | [gallery.md](gallery.md)         |
| Item detail & editor                | `/?item=<id>`, `/items/$id`                     | Public read; owner edits                          | [item-detail.md](item-detail.md) |
| Inbox, pending memories & discarded | `/inbox`, `/inbox/memories`, `/inbox/discarded` | Owner only                                        | [inbox.md](inbox.md)             |
| Collections                         | `/collections`, `/collections/$id`              | Owner only                                        | [collections.md](collections.md) |
| Memories (published)                | `/memories`                                     | Owner only                                        | [memories.md](memories.md)       |
| Settings, sign out & agents         | `/settings`, `?settings=true` on any page       | Owner only                                        | [settings.md](settings.md)       |
| MCP server & OAuth                  | `/mcp`, `/mcp/authorize`, `/.well-known/*`      | OAuth bearer token (owner)                        | [mcp.md](mcp.md)                 |
| Test login (local dev and CI only)  | `/test-login`, `POST /api/auth/test-login`      | `TEST_LOGIN_PASSWORD`; `Page not found` elsewhere | [SKILL.md](../SKILL.md#drive)    |
