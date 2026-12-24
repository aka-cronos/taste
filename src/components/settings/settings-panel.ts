import { useNavigate, useSearch } from '@tanstack/react-router'
import { z } from 'zod'

/** The search param that opens the Settings drawer over the current page. */
export const settingsSearchSchema = z
  .object({ settings: z.boolean().optional().catch(undefined) })
  .catch({})
  .transform(({ settings }) => (settings ? { settings } : {}))

type SettingsSearch = z.output<typeof settingsSearchSchema>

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
  const { settings } = settingsSearchSchema.parse(useSearch({ strict: false }))
  const navigate = useNavigate()
  return {
    /** `replace` drops the open panel from the history. */
    close: ({ replace }: { replace?: boolean } = {}) =>
      navigate({
        replace,
        resetScroll: false,
        search: ({ settings: _settings, ...host }: SettingsSearch) => host,
        to: '.',
      }),
    open: Boolean(settings),
  }
}
