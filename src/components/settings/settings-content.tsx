import { AccountSection } from '@/components/settings/account-section'
import { AgentsSection } from '@/components/settings/agents-section'
import { FeedbackSection } from '@/components/settings/feedback-section'
import { TasteProfileSection } from '@/components/settings/taste-profile-section'

/** Every settings section. The drawer and the Settings page both show this. */
export function SettingsContent({ email }: { email: string }) {
  return (
    <div className='flex flex-col gap-8'>
      <AccountSection email={email} />
      <AgentsSection email={email} />
      <TasteProfileSection email={email} />
      <FeedbackSection />
    </div>
  )
}
