# Core rules

This repo is public. Never commit confidential material or content copied from private repos.

## UI components

Use shadcn/ui components from `src/components/ui` for interface controls and
patterns, including inputs, selects, buttons, labels, field groups and toggles.
Add missing components with the shadcn CLI using the existing `components.json`
configuration. Compose those components for product UI; keep semantic HTML for
page structure and content where no shadcn component applies.

Confirm a destructive action with `ConfirmAction`, or with `ConfirmDialog` when the caller controls when it opens. `ConfirmDialog` is markup only; the caller owns the mutation, the guards and the error.

## Forms and state

Build forms with TanStack Form through `useAppForm` in
`src/components/forms/app-form.tsx`. Compose `form.AppField` controls and
`form.AppForm` / `form.SubmitButton`; extend the shared fields when needed.
Keep field values, validation, errors, dirty state and submission state in the
form, using Zod schemas and `form.Subscribe` for derived UI. Reset through the
form API. Use `useState` only for independent UI or request state, such as a
confirmation dialog or autocomplete query; do not mirror form state in it.

Use an effect to synchronize with something outside React: a DOM listener, router history, a media element, or focus that depends on a later render. Compute derived values while rendering, act on user events in their handlers, and focus a field that just mounted from its ref callback. When a listener needs the latest props, wrap its body in `useEffectEvent`.

## Application map

Where a change starts. Before using a TanStack Start or Router API that the code beside it does not use yet, read its skill for the installed version, listed by `find node_modules/.pnpm -path '*/@tanstack/*/skills/*/SKILL.md'`.

- **Page or HTTP route**: `src/routes/`. A private page copies `src/routes/inbox.tsx`.
- **Loaded data**: the options in `src/lib/queries.ts`, shared by loader and component. Who is signed in: `src/lib/bootstrap-query.ts`. Session changes and the refresh after a write: `src/lib/query-client.ts`.
- **Gallery or collection filter**: `src/lib/items/search.ts` normalizes it for the URL, the query key and the store; `src/lib/items/read.ts` turns it into SQL.
- **Server function**: beside its feature in `src/lib/<feature>/`; it checks input and calls the store, which owns the SQL.
- **Item field**: `src/lib/items/model.ts`, then `read.ts` (what is selected) and `store.ts` (what is written). Saving a new item, by hand or by an agent, goes through `intake-schema.ts` and `intake.ts`; editing one, through `edit-input.ts`.
- **SQL of a list or count, or an index**: `src/lib/query-plans.test.ts` holds how SQLite reads each frequent one; give a new one its entry. Plans leave triggers out, so `src/test/isolate/search-index.test.ts` counts the rows each write reads, triggers included.
- **MCP tool**: registered in `src/lib/mcp/tools.ts`, writes translated in `write.ts`. A schema change shows up in the stored tools of `tools/list`, which `guidance.test.ts` compares; agents cache them, so update them only when the contract is meant to change.
- **Migration**: a new file in `migrations/`, after reading Production deploy in `docs/agents/environments.md`: the version in production keeps running on it.

## Routes, data and server code

- **Owner guard**: a private page sets `beforeLoad: requireOwnerRoute`, which narrows `context.owner` for its loader, and its component still renders `NotFound` when `useOwner()` turns null. The guard only covers navigation: every private server function has `.middleware([requireOwner])` too.
- **Validators**: pass the Zod schema itself, `.validator(schema)`. Write a function only when it does more than parse, as `listGallery` does.
- **Queries**: build a finite owner-only query with `ownerQuery`, which adds the key prefix that sign-out clears and the session check around the request. Read and write the cache through the options' own `queryKey`, which carries the data's type. In a loader, `query` waits for a request when the cached data is stale; `ensureQueryData` with `revalidateIfStale` shows the stale data and refreshes behind it. Keep `ensureQueryData` and `ensureInfiniteQueryData` in those calls, although the installed version deprecates both: the replacement it names, `staleTime: 'static'`, returns the cached data without refreshing it.
- **Mutations**: the mutation cache refreshes everything after `mutationFn` resolves, and that refresh can fail. In a new mutation, `mutationFn` makes the request and then does what must not wait for that refresh: `storeChange` for data on screen, the toast, and closing or leaving. Through `ConfirmAction`, that is its `action`; the dialog closes itself after the refresh. When the result can carry `fieldErrors`, which skip the refresh, return them from the form's `onSubmitAsync` and put the toast and closing in its `onSubmit`, which runs after the refresh and only without errors, as `memory-form.tsx` does. A form that keeps its drawer open until the refresh ends closes it after `mutateAsync`, as `collection-form.tsx` does. Some existing mutations show the toast in `onSuccess`; moving it changes when it appears, so it is a change of its own.
- **File names**: a new module of server functions is `*.functions.ts`; new code that only the server runs is `*.server.ts`, which fails the build when the client imports it. Existing server function files keep their names, because the name is part of the public id that tabs open during a deploy still call; the three stores and most of the auth implementation import `@tanstack/react-start/server-only` for the same failure. Other server modules, such as `items/read.ts` and `mcp/access.ts`, have no marker yet, so before client code imports a `src/lib` module for the first time, read what that module does and imports.
- **Lazy boundaries**: drawers, forms and the auth client load on demand through `lazyPanel` or `import()`, and query options import their server functions inside the request. `src/test/isolate/first-load.test.ts` checks what the gallery leaves out. A small module shared by two lazy chunks becomes a request of its own: put a shared constant in a module both already load.
