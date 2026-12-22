import { GalleryDrawer } from '@/components/gallery/gallery-drawer'
import { SettingsContent } from '@/components/settings/settings-content'
import { useSettingsPanel } from '@/components/settings/settings-panel'

/** The owner's settings, in a drawer over whatever page is open. */
export function SettingsDrawer({ email }: { email: string }) {
  const { close, open } = useSettingsPanel()
  return (
    <GalleryDrawer onClose={() => close()} open={open} title='Settings'>
      <SettingsContent email={email} />
    </GalleryDrawer>
  )
}
