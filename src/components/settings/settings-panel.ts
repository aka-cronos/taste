import type { ParsedLocation } from '@tanstack/react-router'
import { useRouter, useSearch } from '@tanstack/react-router'
import { z } from 'zod'

/** The search param that opens the Settings drawer over the current page. */
export const settingsSearchSchema = z
  .object({ settings: z.boolean().optional().catch(undefined) })
  .catch({})
  .transform(({ settings }) => (settings ? { settings } : {}))

type SettingsSearch = z.output<typeof settingsSearchSchema>

function isSettingsOpen(search: unknown) {
  return Boolean(settingsSearchSchema.parse(search).settings)
}

/**
 * Identifies where a location shows Settings, for a form in it: the page, or
 * the drawer over one.
 */
export function settingsIdentity({ pathname, search }: ParsedLocation) {
  return JSON.stringify([pathname, isSettingsOpen(search)])
}

/**
 * Link options that open Settings over the current page, with the Settings
 * page's URL in the address bar. Reloading then opens that page.
 */
export function settingsPanelLink() {
  return {
    mask: { to: '/settings', unmaskOnReload: true },
    resetScroll: false,
    search: (host: SettingsSearch) => ({ ...host, settings: true }),
    to: '.',
  } as const
}

/** Whether the Settings drawer is open, and how to close it. */
export function useSettingsPanel() {
  const router = useRouter()
  return {
    /**
     * Does nothing when Settings is already closed. It asks the router when it
     * runs, because the caller may have unmounted since it last rendered.
     * `replace` drops the open panel from the history.
     */
    close: ({ replace }: { replace?: boolean } = {}) =>
      isSettingsOpen(router.latestLocation.search)
        ? router.navigate({
            replace,
            resetScroll: false,
            search: ({ settings: _settings, ...host }: SettingsSearch) => host,
            to: '.',
          })
        : undefined,
    open: isSettingsOpen(useSearch({ strict: false })),
  }
}
