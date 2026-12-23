import { Link, useLocation } from '@tanstack/react-router'
import { SettingsIcon } from 'lucide-react'
import { settingsPanelLink } from '@/components/settings/settings-panel'
import { buttonVariants } from '@/components/ui/button'

/** Opens Settings over the current page, or stays on the Settings page. */
export function SettingsLink() {
  const onSettingsPage = useLocation({
    select: location => location.pathname === '/settings',
  })
  return (
    <Link
      aria-label='Settings'
      className={buttonVariants({ size: 'icon', variant: 'ghost' })}
      title='Settings'
      {...(onSettingsPage ? { to: '/settings' } : settingsPanelLink())}
    >
      <SettingsIcon aria-hidden />
    </Link>
  )
}
