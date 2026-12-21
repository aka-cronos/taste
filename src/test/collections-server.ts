import { vi } from 'vitest'

/**
 * `@/lib/collections/server` for UI tests, with an owner who has no
 * collections. Wire it with:
 *
 * ```ts
 * vi.mock('@/lib/collections/server', async () =>
 *   (await import('@/test/collections-server')).createCollectionsServerFake(),
 * )
 * ```
 */
export function createCollectionsServerFake() {
  return {
    createCollection: vi.fn(),
    deleteCollection: vi.fn(),
    getCollection: vi.fn(() => Promise.resolve(null)),
    getCollections: vi.fn(() => Promise.resolve([])),
    getItemCollections: vi.fn(() => Promise.resolve([])),
    listCollectionItems: vi.fn(() =>
      Promise.resolve({ items: [], nextCursor: null }),
    ),
    setCollectionMembership: vi.fn(),
    updateCollection: vi.fn(),
  }
}
