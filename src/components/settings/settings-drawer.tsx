import { GalleryDrawer } from '@/components/gallery/gallery-drawer'
import { SettingsContent } from '@/components/settings/settings-content'
import { useSettingsPanel } from '@/components/settings/settings-panel'
import { useOwner } from '@/lib/auth/use-owner'

/** The owner's settings, in a drawer over whatever page is open. */
export function SettingsDrawer() {
  const { close, open } = useSettingsPanel()
  // Read here, not passed down: signing out updates the router before the
  // parent renders, and an old owner would load their agents again.
  const owner = useOwner()
  return owner ? (
    <GalleryDrawer onClose={() => close()} open={open} title='Settings'>
      <SettingsContent email={owner.email} />
    </GalleryDrawer>
  ) : null
}
