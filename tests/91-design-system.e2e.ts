import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { inboxWriterTest, test } from './support/inbox'
import { ownedTest } from './support/owned'
import { publishNote } from './support/publish-note'

const note = `${'Verification91LongUnbrokenText'.repeat(15)}\n${Array.from({ length: 16 }, (_, index) => `Synthetic note line ${index}`).join('\n')}`

const referenceTest = ownedTest.extend<{
  reference: { label: string; note: string; tag: string }
}>({
  reference: async ({ app, ownedPaths, screen }, use) => {
    const label = `Verification 91 ${randomUUID()}`
    const tag = `verify91-${randomUUID()}`
    ownedPaths.push(
      await publishNote({ app, screen }, label, { note, tags: [tag] }),
    )
    await use({ label, note, tag })
  },
})

const withImageFile = (base: typeof test) =>
  base.extend<{ imageFile: string }>({
    imageFile: async ({ app }, use) => {
      await app.open('/?add=true')
      const directory = await mkdtemp(join(tmpdir(), 'taste-91-'))
      const path = join(directory, 'verification.png')
      await writeFile(
        path,
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
          'base64',
        ),
      )
      try {
        await use(path)
      } finally {
        await rm(directory, { force: true, recursive: true })
      }
    },
  })

const imageTest = withImageFile(test)
const inboxWriterImageTest = withImageFile(inboxWriterTest)

describe('design system user paths', { session: 'owner' }, () => {
  referenceTest(
    'gallery items open in a floating desktop side panel',
    async ({ browser, reference, screen }) => {
      await browser.setViewport({ height: 800, width: 1280 })

      await screen.getByRole('link', reference.label).tap()

      await expect(screen.getByRole('dialog', reference.label)).toBeVisible()
      await expect(screen.getByRole('dialog', reference.label)).toHaveAttribute(
        'data-variant',
        'floating',
      )
      await expect(screen.getByRole('dialog', reference.label)).toHaveAttribute(
        'data-swipe-axis',
        'x',
      )
      await expect(
        screen.getByRole('dialog', reference.label).getByText(reference.note),
      ).toBeVisible()
    },
  )

  for (const [device, width, height, axis] of [
    ['desktop', 1280, 800, 'x'],
    ['mobile', 390, 844, 'y'],
  ] as const) {
    if (device === 'mobile') {
      referenceTest(
        'gallery items open in a mobile bottom sheet',
        async ({ browser, reference, screen }) => {
          await browser.setViewport({ height, width })

          await screen.getByRole('link', reference.label).tap()

          await expect(
            screen.getByRole('dialog', reference.label),
          ).toBeVisible()
          await expect(
            screen.getByRole('dialog', reference.label),
          ).toHaveAttribute('data-swipe-axis', axis)
          await expect(
            screen
              .getByRole('dialog', reference.label)
              .getByText(reference.note),
          ).toBeVisible()
        },
      )
    }
    referenceTest(
      `closing a ${device} item drawer returns to the gallery`,
      async ({ browser, reference, screen }) => {
        await browser.setViewport({ height, width })
        await screen.getByRole('link', reference.label).tap()
        await screen.getByRole('dialog', reference.label).waitFor()

        if (device === 'desktop') {
          await screen.getByRole('button', 'Close').press('Escape')
        } else {
          await screen.getByRole('button', 'Close').tap()
        }

        await expect(screen.getByRole('dialog', reference.label)).toBeHidden()
        await expect(browser).toHaveURL('/')
        await expect(screen.getByRole('link', reference.label)).toBeVisible()
      },
    )
  }

  referenceTest(
    'selecting a tag filters the gallery to matching items',
    async ({ reference, screen }) => {
      await screen
        .getByRole('combobox', 'Tags (match all selected)')
        .fill(reference.tag)
      await screen.getByRole('option', reference.tag).tap()

      await expect(
        screen.getByRole('button', `Remove ${reference.tag}`),
      ).toBeVisible()
      await expect(screen.getByRole('button', 'Clear filters')).toBeVisible()
      await expect(screen.getByRole('link', reference.label)).toBeVisible()
      await expect(screen.getByRole('article')).toHaveCount(1)
    },
  )

  referenceTest(
    'long notes remain readable on the standalone item page',
    async ({ app, browser, reference, screen }) => {
      await browser.setViewport({ height: 844, width: 390 })
      const path = await screen
        .getByRole('link', reference.label)
        .getAttribute('href')

      await app.open(path ?? '')

      await expect(screen.getByRole('dialog')).toBeHidden()
      await expect(screen.getByText(reference.note)).toBeVisible()
      await expect(screen.getByText(reference.label)).toBeVisible()
    },
  )

  referenceTest(
    'gallery cards keep the full long note as their content',
    async ({ reference, screen }) => {
      await expect(
        screen.getByRole('link', reference.label).getByText(reference.note),
      ).toBeVisible()
      await expect(
        screen.getByRole('link', reference.label).getByText(reference.note),
      ).toHaveText(reference.note)
    },
  )

  imageTest(
    'the image add form previews a selected image',
    async ({ browser, imageFile, screen }) => {
      await screen.getByRole('dialog', 'Add item').waitFor()
      await screen
        .getByRole('group', 'Item type')
        .getByRole('button', 'Image')
        .tap()

      await browser.locator('input[type="file"]').setInputFiles(imageFile)

      await expect(
        screen.getByRole('button', 'Drop an image here or choose a file'),
      ).toBeVisible()
      await expect(
        screen.getByRole('img', 'Selected upload preview'),
      ).toBeVisible()
      await expect(screen.getByText('verification.png')).toBeVisible()
    },
  )

  inboxWriterImageTest(
    'discarded images retain their label after reload',
    async ({ app, browser, imageFile, screen }) => {
      const label = `Discard91${randomUUID()}${'LongUnbrokenTitle'.repeat(7)}`
      await screen.getByRole('dialog', 'Add item').waitFor()
      await screen
        .getByRole('group', 'Item type')
        .getByRole('button', 'Image')
        .tap()
      await browser.locator('input[type="file"]').setInputFiles(imageFile)
      await screen.getByRole('textbox', 'Description').fill(label)
      await screen.getByRole('button', 'Publish item').tap()
      await screen.getByRole('dialog', 'Add item').waitFor({ state: 'hidden' })
      await screen.getByRole('link', label).tap()
      await screen.getByRole('dialog', label).waitFor()
      await screen.getByRole('button', 'Move to inbox').tap()
      await screen.getByText('Inbox · only you can see this').waitFor()
      await screen.getByRole('button', 'Close').tap()
      await screen.getByRole('dialog', label).waitFor({ state: 'hidden' })
      // A tap before hydration is dropped, so wait for the page to settle.
      await browser.goto(`${app.baseUrl}/inbox`, { waitUntil: 'networkidle' })
      await screen.getByRole('link', label).waitFor()

      await screen
        .getByRole('listitem')
        .filter({ has: screen.getByRole('link', label) })
        .getByRole('button', 'Discard')
        .tap()
      await screen
        .getByRole('alertdialog', 'Discard 1 item?')
        .getByRole('button', 'Discard')
        .tap()
      await screen
        .getByRole('alertdialog', 'Discard 1 item?')
        .waitFor({ state: 'hidden' })
      await app.open('/inbox/discarded')
      await screen.getByText(label).waitFor()
      await browser.reload()

      await expect(
        screen.getByRole('list', 'Discarded items').getByText(label),
      ).toBeVisible()
      await expect(screen.getByRole('button', `Forget ${label}`)).toBeVisible()
    },
  )
})
