import { useHydrated } from '@tanstack/react-router'

/**
 * A Unix epoch time in milliseconds as a day in the viewer's time zone, such
 * as `Jan 2, 2026`. The server does not know that zone, so the text stays
 * empty until hydration rather than showing a day that may be wrong.
 */
export function LocalDate({ time }: { time: number }) {
  const date = new Date(time)
  return (
    <time dateTime={date.toISOString()}>
      {useHydrated()
        ? date.toLocaleDateString('en', { dateStyle: 'medium' })
        : null}
    </time>
  )
}
