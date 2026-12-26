import { expect, it } from 'vitest'
import { mergeLatestItem } from '@/components/gallery/item-editor-merge'
import type { ItemEditorData } from '@/lib/items/edit-input'

const fields = ['title', 'note', 'tags'] as const
const start: ItemEditorData = {
  creditAuthor: '',
  creditUrl: '',
  description: 'A reference',
  id: 'item',
  note: 'A note',
  status: 'published',
  tags: ['poster', 'warm'],
  title: 'Original',
}

/** Merges each change to the item, in order, into a form with `edits`. */
function merge(
  edits: Partial<ItemEditorData>,
  ...changes: Partial<ItemEditorData>[]
) {
  let base = start
  let latest = start
  let values = { ...start, ...edits }
  for (const change of changes) {
    latest = { ...latest, ...change }
    const merged = mergeLatestItem({ base, fields, latest, values })
    ;({ base } = merged)
    for (const name of merged.followed) {
      values = { ...values, [name]: latest[name] }
    }
  }
  const { note, tags, title } = values
  return { note, tags, title }
}

it('keeps edits and takes the latest value of the other fields', () => {
  expect(
    merge(
      { title: 'Unsaved' },
      { note: 'From an agent', tags: ['agent'], title: 'Theirs' },
    ),
  ).toEqual({ note: 'From an agent', tags: ['agent'], title: 'Unsaved' })
})

it('follows every change to a field without an edit', () => {
  expect(
    merge(
      { title: 'Unsaved' },
      { note: 'First change', tags: ['first'] },
      { note: 'Second change', tags: ['second'] },
    ),
  ).toEqual({ note: 'Second change', tags: ['second'], title: 'Unsaved' })
})

it.each(['Mine', 'First change'])(
  'keeps an edit when the item changes to %s and then changes again',
  firstChange => {
    expect(
      merge(
        { note: 'Mine' },
        { note: firstChange },
        { note: 'Second change', title: 'Second title' },
      ),
    ).toMatchObject({ note: 'Mine', title: 'Second title' })
  },
)

it('ignores the order of tags', () => {
  expect(merge({ tags: ['warm', 'poster'] }, { tags: ['new'] }).tags).toEqual([
    'new',
  ])
})

it.each([[['warm']], [['poster', 'warm', 'mine']], [['poster', 'mine']]])(
  'keeps %j as an edit of the tags',
  tags => {
    expect(merge({ tags }, { tags: ['new'] }).tags).toEqual(tags)
  },
)

it('starts from the latest value of the followed fields only', () => {
  const latest = { ...start, note: 'Latest', title: 'Latest' }
  expect(
    mergeLatestItem({
      base: start,
      fields,
      latest,
      values: { ...start, title: 'Unsaved' },
    }),
  ).toEqual({
    base: { ...start, note: 'Latest' },
    followed: ['note', 'tags'],
  })
})
