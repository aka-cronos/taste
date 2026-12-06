// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { inboxSelectionSchema } from '@/lib/items/edit-input'

describe('inbox selection', () => {
  it('validates and deduplicates a selection', () => {
    expect(inboxSelectionSchema.parse({ ids: ['a', 'a', 'b'] })).toEqual({
      ids: ['a', 'b'],
    })
    expect(inboxSelectionSchema.safeParse({ ids: [] }).success).toBe(false)
    expect(
      inboxSelectionSchema.safeParse({
        ids: Array.from({ length: 101 }, (_, i) => `${i}`),
      }).success,
    ).toBe(false)
  })
})
