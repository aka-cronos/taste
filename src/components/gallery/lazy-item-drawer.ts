import { lazyPanel } from '@/components/lazy-panel'

/** `ItemDrawer` for the gallery, whose first load leaves its code out. */
export const LazyItemDrawer = lazyPanel(
  async () => (await import('@/components/gallery/item-drawer')).ItemDrawer,
)
