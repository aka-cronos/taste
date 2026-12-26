import { lazyPanel } from '@/components/lazy-panel'

/** Shows the toasts. Any that come before its code wait for it. */
export const LazyToaster = lazyPanel(
  async () => (await import('@/components/ui/sonner')).Toaster,
)
