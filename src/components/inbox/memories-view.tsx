import type { ParsedLocation } from '@tanstack/react-router'
import { ItemDrawer } from '@/components/gallery/item-drawer'
import type { ReviewSubject } from '@/components/inbox/inbox-actions'
import { ReviewEmpty, ReviewLayout } from '@/components/inbox/review-layout'
import {
  OriginBadge,
  ReviewList,
  useReviewSelection,
} from '@/components/inbox/review-list'
import { MemoryEvidence } from '@/components/memories/memory-evidence'
import { MemoryForm } from '@/components/memories/memory-form'
import { INBOX_SELECTION_MAX } from '@/lib/items/edit-input'
import type { MemoryView } from '@/lib/memories/model'
import { memoryCountLabel } from '@/lib/memories/model'
import {
  deleteMemories,
  discardMemories,
  publishMemories,
} from '@/lib/memories/server'

const mutationKey = ['owner', 'memory-actions'] as const

const memoryReview: ReviewSubject = {
  countLabel: memoryCountLabel,
  handlers: {
    delete: deleteMemories,
    discard: discardMemories,
    publish: publishMemories,
  },
  publishedTo: 'your taste profile',
  removals: {
    delete: one =>
      one
        ? 'Permanently deletes the memory. Taste does not remember it, so agents may propose it again.'
        : 'Permanently deletes the memories. Taste does not remember them, so agents may propose them again.',
    discard: one =>
      one
        ? "Deletes the memory. Taste remembers the text so agents won't propose it again. You can undo that by adding it yourself in Settings."
        : "Deletes the memories. Taste remembers their texts so agents won't propose them again. You can undo that by adding them yourself in Settings.",
  },
}

/** The tab stays under an open item or Settings, and so does a draft in it. */
const tabIdentity = ({ pathname }: ParsedLocation) => pathname

/** The memories agents proposed, for the owner to edit, publish or remove. */
export function MemoriesView({ memories }: { memories: MemoryView[] }) {
  const selection = useReviewSelection()
  return (
    <ReviewLayout
      current='memories'
      description={
        <>
          Publish what describes your taste. Discard what doesn&apos;t, and
          agents won&apos;t propose it again. Delete removes it and remembers
          nothing.
        </>
      }
      status={
        memories.length === 0
          ? 'Nothing to review.'
          : `${memoryCountLabel(memories.length)} waiting. Only you can see them.`
      }
      title='Memories'
    >
      {memories.length === 0 ? (
        <ReviewEmpty title='No memories to review.'>
          Agents propose memories as they curate, and they wait here for you.
          You can also add your own in Settings, under Taste profile.
        </ReviewEmpty>
      ) : (
        <ReviewList
          count={memories.length}
          edit={{
            form: (memory, onClose) => (
              <MemoryForm
                identify={tabIdentity}
                memory={memory}
                onClose={onClose}
              />
            ),
          }}
          entries={memories.slice(0, INBOX_SELECTION_MAX)}
          label='Inbox memories'
          labelOf={({ text }) => text}
          mutationKey={mutationKey}
          renderEntry={({ evidence, origin, text }) => (
            <>
              <p className='leading-snug wrap-anywhere whitespace-pre-line'>
                {text}
              </p>
              <div>
                <OriginBadge
                  agentLabel='Proposed by an agent'
                  origin={origin}
                />
              </div>
              <MemoryEvidence items={evidence} opens='panel' />
            </>
          )}
          selection={selection}
          subject={memoryReview}
        />
      )}
      <ItemDrawer />
    </ReviewLayout>
  )
}
