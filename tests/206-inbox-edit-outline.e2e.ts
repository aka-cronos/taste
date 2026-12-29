import { randomUUID } from 'node:crypto'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { ownedInboxWriterTest } from './support/owned'
import { seedItems } from './support/seed-items'

describe('Inbox Edit link', () => {
  for (const theme of ['light', 'dark'] as const) {
    ownedInboxWriterTest(
      `wears the outline of the buttons around it in the ${theme} theme`,
      { session: 'owner' },
      async ({ app, browser, ownedPaths, screen }) => {
        const id = `inbox-${randomUUID()}`
        const path = `/items/${id}`
        const title = `Outline ${id}`
        ownedPaths.push(path)
        await seedItems(app, [{ id, note: title, status: 'inbox', title }])
        await browser.emulateMedia({ colorScheme: theme })
        await app.open('/inbox')
        await screen.getByRole('link', title).waitFor()

        const outlines = () =>
          browser.evaluate(itemPath => {
            const outlineOf = (element: Element | undefined | null) => {
              if (!element) {
                return null
              }
              const { borderTopColor, borderTopStyle, borderTopWidth } =
                getComputedStyle(element)
              return `${borderTopWidth} ${borderTopStyle} ${borderTopColor}`
            }
            const deleteSelected = [
              ...document.querySelectorAll('main button'),
            ].find(button => button.textContent === 'Delete selected')
            return {
              button: outlineOf(deleteSelected),
              dark: document.documentElement.classList.contains('dark'),
              link: outlineOf(
                document.querySelector(
                  `a[href^="${itemPath}?"][href$="#edit"]`,
                ),
              ),
            }
          }, path)

        await expect
          .poll(async () => {
            const { button, dark, link } = await outlines()
            return {
              dark,
              matches: button !== null && link === button,
              visible: link !== null && !link.endsWith(', 0)'),
            }
          })
          .toEqual({ dark: theme === 'dark', matches: true, visible: true })
      },
    )
  }
})
