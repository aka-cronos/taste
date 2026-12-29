import { useRouter, useSearch } from '@tanstack/react-router'
import { z } from 'zod'

/** The search param that opens the Settings drawer over the current page. */
export const settingsSearchSchema = z
  .object({ settings: z.boolean().optional().catch(undefined) })
  .catch({})
  .transform(({ settings }) => (settings ? { settings } : {}))

type SettingsSearch = z.output<typeof settingsSearchSchema>

/** Whether a location's search params ask for the Settings drawer. */
export function isSettingsOpen(search: unknown) {
  return Boolean(settingsSearchSchema.parse(search).settings)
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

/**
 * Navigation or redirect options that stay on the current page without the
 * Settings drawer, with the page's own URL back in the address bar.
 */
export const settingsClosed = {
  resetScroll: false,
  search: ({ settings: _settings, ...host }: SettingsSearch) => host,
  to: '.',
} as const

/** Whether the Settings drawer is open, and how to close it. */
export function useSettingsPanel() {
  const router = useRouter()
  return {
    /**
     * Does nothing when Settings is already closed. It asks the router when it
     * runs, because the caller may have unmounted since it last rendered.
     */
    close: () =>
      isSettingsOpen(router.latestLocation.search)
        ? router.navigate(settingsClosed)
        : undefined,
    open: isSettingsOpen(useSearch({ strict: false })),
  }
}
