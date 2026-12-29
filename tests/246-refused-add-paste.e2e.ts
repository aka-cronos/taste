import { randomUUID } from 'node:crypto'
import type { Browser, WebApp } from '@e2e-dev/web'
import { describe, test } from '@e2e-dev/web'
import type { Screen } from 'e2e'
import { expect } from 'e2e'
import { waitForEditForm, waitForHydration } from './support/hydration'
import { ownedTest, waitForItemInteractivity } from './support/owned'
import { seedItems } from './support/seed-items'

const draftTitle = 'Unsaved edit'
const addDrawer = (screen: Screen) =>
  screen.getByRole('dialog', 'Add item', { exact: true })
const discardDialog = (screen: Screen) =>
  screen.getByRole('alertdialog', 'Discard changes?', { exact: true })

async function openDirtyItem(
  app: WebApp,
  browser: Browser,
  screen: Screen,
  ownedPaths: string[],
) {
  const id = randomUUID()
  const title = `Paste fixture ${id}`
  const path = `/items/${id}`
  await seedItems(app, [{ id, note: 'An editable item', title }])
  ownedPaths.push(path)

  await app.open('/')
  await waitForHydration(browser, `a[href="${path}"]`)
  await screen.getByRole('link', title, { exact: true }).tap()
  await waitForItemInteractivity(browser)
  await screen.getByRole('button', 'Edit item', { exact: true }).tap()
  await waitForEditForm(screen)
  const drawer = screen.getByRole('dialog', title, { exact: true })
  await drawer.getByRole('textbox', 'Title', { exact: true }).fill(draftTitle)
  return drawer
}

async function paste(
  browser: Browser,
  kind: 'image' | 'link' | 'note',
  content: string,
) {
  await browser.evaluate(
    ({ type, value }) => {
      const clipboardData = new DataTransfer()
      if (type === 'image') {
        const canvas = document.createElement('canvas')
        canvas.width = 2
        canvas.height = 2
        const [, png] = canvas.toDataURL('image/png').split(',')
        if (!png) {
          throw new Error('Could not create the clipboard image')
        }
        const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0))
        clipboardData.items.add(new File([bytes], value, { type: 'image/png' }))
      } else {
        clipboardData.setData('text/plain', value)
      }
      return document.body.dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      )
    },
    { type: kind, value: content },
  )
}

describe('Add item paste', { session: 'owner' }, () => {
  ownedTest(
    'Keep editing leaves Add item closed and preserves the unsaved edit',
    async ({ app, browser, ownedPaths, screen }) => {
      const item = await openDirtyItem(app, browser, screen, ownedPaths)
      await paste(browser, 'link', 'https://example.com/refused-paste')

      await discardDialog(screen)
        .getByRole('button', 'Keep editing', { exact: true })
        .tap()

      await expect(discardDialog(screen)).toBeHidden()
      await expect(addDrawer(screen)).toBeHidden()
      await expect(
        item.getByRole('textbox', 'Title', { exact: true }),
      ).toHaveValue(draftTitle)
    },
  )

  const refused = [
    ['link', 'https://example.com/refused-paste'],
    ['note', 'Refused synthetic note'],
    ['image', 'refused-synthetic-image.png'],
  ] as const

  for (const [type, value] of refused) {
    ownedTest(
      `the next Add item form is empty after refusing a pasted ${type}`,
      async ({ app, browser, ownedPaths, screen }) => {
        const item = await openDirtyItem(app, browser, screen, ownedPaths)
        await paste(browser, type, value)
        await discardDialog(screen)
          .getByRole('button', 'Keep editing', { exact: true })
          .tap()
        await discardDialog(screen).waitFor({ state: 'hidden' })
        await item.getByRole('button', 'Close', { exact: true }).tap()
        await discardDialog(screen)
          .getByRole('button', 'Discard', { exact: true })
          .tap()

        await screen.getByRole('button', 'Add item', { exact: true }).tap()

        const add = addDrawer(screen)
        await expect(
          add.getByRole('textbox', 'URL', { exact: true }),
        ).toHaveValue('')
        await expect(
          add.getByRole('textbox', 'Note', { exact: true }),
        ).toHaveValue('')
        await expect(
          add.getByRole('img', 'Selected upload preview', { exact: true }),
        ).toHaveCount(0)
      },
    )
  }

  ownedTest(
    'Discard opens Add item with the allowed paste prefilled',
    async ({ app, browser, ownedPaths, screen }) => {
      const url = 'https://example.com/allowed-paste'
      await openDirtyItem(app, browser, screen, ownedPaths)
      await paste(browser, 'link', url)

      await discardDialog(screen)
        .getByRole('button', 'Discard', { exact: true })
        .tap()

      await expect(
        addDrawer(screen).getByRole('textbox', 'URL', { exact: true }),
      ).toHaveValue(url)
    },
  )

  test('pasting without a blocker opens Add item prefilled', async ({
    app,
    browser,
    screen,
  }) => {
    const url = 'https://example.com/unblocked-paste'
    await app.open('/')
    await waitForHydration(
      browser,
      'section[aria-label="Add to gallery"] button',
    )
    await screen.getByRole('button', 'Add item', { exact: true }).tap()
    await addDrawer(screen).getByRole('button', 'Close', { exact: true }).tap()
    await addDrawer(screen).waitFor({ state: 'hidden' })

    await paste(browser, 'link', url)

    await expect(
      addDrawer(screen).getByRole('textbox', 'URL', { exact: true }),
    ).toHaveValue(url)
  })
})
