import { lazyPanel } from '@/components/lazy-panel'

/**
 * `ItemDrawer` for the gallery, whose first load leaves its code out. Brings
 * what `itemQuery` and `itemCollectionsQuery` import too, so opening an item
 * only waits for its data.
 */
export const LazyItemDrawer = lazyPanel(async () => {
  const [{ ItemDrawer }] = await Promise.all([
    import('@/components/gallery/item-drawer'),
    import('@/lib/items/item-view'),
    import('@/lib/collections/server'),
  ])
  return ItemDrawer
})
