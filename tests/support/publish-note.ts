import type { WebFixtures } from '@e2e-dev/web'
import type { TestFixtures } from 'e2e'

type Ui = Pick<TestFixtures & WebFixtures, 'app' | 'screen'>

interface NoteOptions {
  /** Runs with the form filled, right before `Publish item` is pressed. */
  beforePublish?: () => void
  /** The note text; defaults to the label. */
  note?: string
  /** Opens a path; defaults to `app.open`. */
  open?: (path: string) => Promise<unknown>
  /** Tags typed into the Tags field, one Enter each. */
  tags?: readonly string[]
}

/**
 * Publishes a note through the add dialog, with `label` as its description,
 * and returns the note's detail path read from its gallery link. The caller
 * owns the note: register the path for cleanup (`ownedPaths` in
 * `./owned.ts`).
 */
export const publishNote = async (
  { app, screen }: Ui,
  label: string,
  {
    beforePublish,
    note = label,
    tags = [],
    open = path => app.open(path),
  }: NoteOptions = {},
) => {
  await open('/?add=true')
  const dialog = screen.getByRole('dialog', 'Add item')
  await dialog.waitFor()
  await dialog.getByRole('group', 'Item type').getByRole('button', 'Note').tap()
  await dialog.getByRole('textbox', 'Note').fill(note)
  await dialog.getByRole('textbox', 'Description').fill(label)
  await tags.reduce(async (previous, tag) => {
    await previous
    await dialog.getByRole('combobox', 'Tags').fill(tag)
    await dialog.getByRole('combobox', 'Tags').press('Enter')
  }, Promise.resolve())
  beforePublish?.()
  await dialog.getByRole('button', 'Publish item').tap()
  await dialog.waitFor({ state: 'hidden' })
  const path = await screen.getByRole('link', label).getAttribute('href')
  if (!path) {
    throw new Error(`Published note ${label} has no detail link`)
  }
  return path
}
