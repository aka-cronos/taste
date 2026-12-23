import { AgentsSection } from '@/components/settings/agents-section'

/** Every settings section. The drawer and the Settings page both show this. */
export function SettingsContent({ email }: { email: string }) {
  return (
    <div className='flex flex-col gap-8'>
      <AgentsSection email={email} />
    </div>
  )
}
