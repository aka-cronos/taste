// A fixed time zone keeps the server and browser renders identical.
const dateFormat = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

/** A Unix epoch time in milliseconds as a day, such as `Jan 2, 2026`. */
export function formatDate(time: number) {
  return dateFormat.format(time)
}
