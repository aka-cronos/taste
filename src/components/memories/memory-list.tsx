import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ConfirmAction } from '@/components/confirm-action'
import { ItemDrawer } from '@/components/gallery/item-drawer'
import { MemoryEvidence } from '@/components/memories/memory-evidence'
import { MemoryForm } from '@/components/memories/memory-form'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import type { MemoryView } from '@/lib/memories/model'
import { deleteMemories } from '@/lib/memories/server'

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
export function MemoryList({ memories }: { memories: MemoryView[] }) {
  const main = useRef<HTMLElement>(null)
  const [form, setForm] = useState<{ memoryId?: string } | null>(null)
  // A memory deleted elsewhere takes its form with it.
  const isWriting = Boolean(
    form && (!form.memoryId || memories.some(({ id }) => id === form.memoryId)),
  )
  const isAdding = isWriting && !form?.memoryId
  function closeForm() {
    setForm(null)
    // The form goes away with the focus.
    main.current?.focus({ preventScroll: true })
  }
  return (
    <main
      className='mx-auto w-full max-w-4xl px-4 py-6 outline-none'
      ref={main}
      tabIndex={-1}
    >
      <header className='mb-6 flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-col gap-1'>
          <h1 className='font-heading text-2xl font-semibold tracking-tight'>
            Memories
          </h1>
          <p className='text-muted-foreground text-sm'>
            Your taste profile: short insights your agents read before they
            curate. Only you and they can see them.
          </p>
        </div>
        <Button disabled={isWriting} onClick={() => setForm({})}>
          Add memory
        </Button>
      </header>
      {isAdding ? (
        <div className='bg-card text-card-foreground mb-3 rounded-xl border p-3'>
          <MemoryForm onClose={closeForm} />
        </div>
      ) : null}
      {memories.length > 0 ? (
        <ul aria-label='Published memories' className='flex flex-col gap-3'>
          {memories.map(memory => (
            <li
              className='bg-card text-card-foreground flex flex-col gap-2 rounded-xl border p-3'
              key={memory.id}
            >
              {form?.memoryId === memory.id ? (
                <MemoryForm memory={memory} onClose={closeForm} />
              ) : (
                <>
                  <p className='leading-snug wrap-anywhere whitespace-pre-line'>
                    {memory.text}
                  </p>
                  <MemoryEvidence items={memory.evidence} />
                  <div className='mt-1 flex gap-2'>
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
      ) : (
        <Empty className='py-24'>
          <EmptyHeader>
            <EmptyTitle className='text-base'>No memories yet</EmptyTitle>
            <EmptyDescription>
              Agents propose memories as they curate, and the ones you publish
              from your inbox show up here. You can also add your own.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      <ItemDrawer />
    </main>
  )
}
