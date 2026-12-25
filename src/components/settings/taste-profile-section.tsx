import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmAction } from '@/components/confirm-action'
import { MemoryEvidence } from '@/components/memories/memory-evidence'
import { MemoryForm } from '@/components/memories/memory-form'
import { settingsIdentity } from '@/components/settings/settings-panel'
import { Button } from '@/components/ui/button'
import type { MemoryView } from '@/lib/memories/model'
import { deleteMemories } from '@/lib/memories/server'
import { memoriesQuery } from '@/lib/queries'

function DeleteMemory({ memory: { id, text } }: { memory: MemoryView }) {
  return (
    <ConfirmAction
      action={async () => {
        await deleteMemories({ data: { ids: [id] } })
        toast.success('Memory deleted.')
      }}
      busyLabel='Deleting…'
      confirmLabel='Delete'
      description='It leaves your taste profile. Taste does not remember it, so agents may propose it again. Its evidence items stay.'
      error='Could not delete the memory. Please try again.'
      title='Delete this memory?'
      trigger={
        <Button aria-label={`Delete ${text}`} size='sm' variant='ghost' />
      }
    />
  )
}

/**
 * The owner's published memories, which agents read before curating, and the
 * only place to write one by hand. One form is open at a time.
 */
export function TasteProfileSection({ email }: { email: string }) {
  const { data: memories, isError } = useQuery(
    memoriesQuery(email, 'published'),
  )
  const section = useRef<HTMLElement>(null)
  const [form, setForm] = useState<{ memoryId?: string } | null>(null)
  // A memory deleted elsewhere takes its form with it.
  const isWriting = Boolean(
    form &&
      (!form.memoryId || memories?.some(({ id }) => id === form.memoryId)),
  )
  function closeForm() {
    setForm(null)
    // The form goes away with the focus.
    section.current?.focus()
  }
  return (
    <section
      aria-labelledby='settings-taste-profile'
      className='flex flex-col gap-4 outline-none'
      ref={section}
      tabIndex={-1}
    >
      <div className='flex flex-col gap-1'>
        <h2
          className='font-heading text-lg font-medium'
          id='settings-taste-profile'
        >
          Taste profile
        </h2>
        <p className='text-muted-foreground text-sm'>
          Short insights about your taste, which your agents read before they
          curate. Only you and they can see them.
        </p>
      </div>
      {isWriting && !form?.memoryId ? (
        <MemoryForm identify={settingsIdentity} onClose={closeForm} />
      ) : (
        <Button
          className='self-start'
          disabled={isWriting}
          onClick={() => setForm({})}
          variant='outline'
        >
          Add memory
        </Button>
      )}
      {memories ? null : (
        <p
          className={
            isError
              ? 'text-destructive text-sm'
              : 'text-muted-foreground text-sm'
          }
          role={isError ? 'alert' : undefined}
        >
          {isError
            ? 'Could not load your memories. Please try again.'
            : 'Loading memories…'}
        </p>
      )}
      {memories?.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          No memories yet. Agents propose memories as they curate, and the ones
          you publish from your inbox show up here. You can also add your own.
        </p>
      ) : null}
      {memories?.length ? (
        <ul aria-label='Published memories' className='flex flex-col divide-y'>
          {memories.map(memory => (
            <li className='flex flex-col gap-2 py-3' key={memory.id}>
              {form?.memoryId === memory.id ? (
                <MemoryForm
                  identify={settingsIdentity}
                  memory={memory}
                  onClose={closeForm}
                />
              ) : (
                <>
                  <p className='text-sm wrap-anywhere whitespace-pre-line'>
                    {memory.text}
                  </p>
                  <MemoryEvidence items={memory.evidence} opens='page' />
                  <div className='flex gap-2'>
                    <Button
                      aria-label={`Edit ${memory.text}`}
                      disabled={isWriting}
                      onClick={() => setForm({ memoryId: memory.id })}
                      size='sm'
                      variant='outline'
                    >
                      Edit
                    </Button>
                    <DeleteMemory memory={memory} />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
