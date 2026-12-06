// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { editItemSchema } from '@/lib/items/edit-input'

describe('editItemSchema', () => {
  it('trims text fields before enforcing the 10,000-character limit', () => {
    const exactLimit = 'a'.repeat(10_000)
    const padded = `  ${exactLimit}  `

    const parsed = editItemSchema.parse({
      creditAuthor: padded,
      creditUrl: '',
      description: padded,
      id: 'item-1',
      note: padded,
      tags: ['Print'],
      title: padded,
    })

    expect(parsed.title).toBe(exactLimit)
    expect(parsed.description).toBe(exactLimit)
    expect(parsed.note).toBe(exactLimit)
    expect(parsed.creditAuthor).toBe(exactLimit)

    const tooLong = editItemSchema.safeParse({
      creditAuthor: '',
      creditUrl: '',
      description: `  ${'a'.repeat(10_001)}  `,
      id: 'item-1',
      note: '',
      tags: [],
      title: '',
    })
    expect(tooLong.success).toBe(false)
  })
})
