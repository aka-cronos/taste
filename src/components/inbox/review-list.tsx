import { BotIcon, UserIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useRef, useState } from 'react'
import type {
  InboxRemoval,
  ReviewSubject,
} from '@/components/inbox/inbox-actions'
import {
  InboxRemovalDialog,
  useInboxAction,
} from '@/components/inbox/inbox-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { ItemOrigin } from '@/lib/items/model'

/** Who put an entry in the inbox. */
export function OriginBadge({
  agentLabel,
  origin,
}: {
  /** What an agent did, such as "Saved by an agent". */
  agentLabel: string
  origin: ItemOrigin
}) {
  return origin === 'agent' ? (
    <Badge variant='secondary'>
      <BotIcon aria-hidden data-icon='inline-start' />
      {agentLabel}
    </Badge>
  ) : (
    <Badge variant='outline'>
      <UserIcon aria-hidden data-icon='inline-start' />
      Added by you
    </Badge>
  )
}

/** The entries a `ReviewList` has checked. */
export function useReviewSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  return {
    deselect: (ids: readonly string[]) =>
      setSelected(
        current => new Set([...current].filter(id => !ids.includes(id))),
      ),
    select: (ids: readonly string[]) => setSelected(new Set(ids)),
    selected,
    toggle: (id: string, checked: boolean) =>
      setSelected(
        current =>
          new Set(
            checked
              ? [...current, id]
              : [...current].filter(other => other !== id),
          ),
      ),
  }
}

/** Where Edit takes an entry: elsewhere, or a form in its row. */
type ReviewEdit<Entry> =
  | { link: (entry: Entry) => ReactNode }
  | {
      /**
       * Replaces the entry until it calls `onClose`. One is open at a time, and
       * the rest waits, so no action takes the entry from under its draft.
       */
      form: (entry: Entry, onClose: () => void) => ReactNode
    }

/**
 * What waits in one inbox tab, with Publish, Discard and Delete for each entry
 * and for the checked ones. Removals ask first.
 */
export function ReviewList<Entry extends { id: string }>({
  count,
  edit,
  entries,
  label,
  labelOf,
  mutationKey,
  renderEntry,
  selection: { deselect, select, selected, toggle },
  subject,
  thumbnail,
}: {
  /** How many wait in total, which can exceed those listed. */
  count: number
  edit: ReviewEdit<Entry>
  entries: readonly Entry[]
  /** Names the list. */
  label: string
  /** Names an entry. */
  labelOf: (entry: Entry) => string
  /** One action runs at a time per key. */
  mutationKey: readonly unknown[]
  renderEntry: (entry: Entry) => ReactNode
  selection: ReturnType<typeof useReviewSelection>
  subject: ReviewSubject
  thumbnail?: (entry: Entry) => ReactNode
}) {
  const [confirming, setConfirming] = useState<{
    action: InboxRemoval
    ids: string[]
  } | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editedRow = useRef<HTMLLIElement>(null)
  const { busy, error, reset, run } = useInboxAction({
    mutationKey,
    onDone: (_action, ids) => {
      setConfirming(null)
      deselect(ids)
    },
    subject,
  })
  // Drop selections for entries that are gone after a refresh.
  const selectedIds = entries
    .filter(entry => selected.has(entry.id))
    .map(entry => entry.id)
  const allSelected =
    entries.length > 0 && selectedIds.length === entries.length
  const noneSelected = selectedIds.length === 0
  // An entry removed elsewhere takes its form with it.
  const disabled = busy || entries.some(({ id }) => id === editingId)
  function closeForm() {
    setEditingId(null)
    // The form goes away with the focus.
    editedRow.current?.focus()
  }

  return (
    <>
      <div className='bg-background/95 sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 border-b py-2 backdrop-blur'>
        <label className='mr-auto flex items-center gap-2 text-sm'>
          <Checkbox
            checked={allSelected}
            disabled={disabled}
            indeterminate={!(noneSelected || allSelected)}
            onCheckedChange={checked =>
              select(checked ? entries.map(entry => entry.id) : [])
            }
          />
          {noneSelected ? 'Select all' : `${selectedIds.length} selected`}
        </label>
        <Button
          disabled={disabled || noneSelected}
          onClick={() => run('publish', selectedIds)}
          size='sm'
        >
          Publish selected
        </Button>
        <Button
          disabled={disabled || noneSelected}
          onClick={() => setConfirming({ action: 'discard', ids: selectedIds })}
          size='sm'
          variant='destructive'
        >
          Discard selected
        </Button>
        <Button
          disabled={disabled || noneSelected}
          onClick={() => setConfirming({ action: 'delete', ids: selectedIds })}
          size='sm'
          variant='outline'
        >
          Delete selected
        </Button>
      </div>

      {error && !confirming ? (
        <p className='text-destructive mb-3 text-sm' role='alert'>
          {error}
        </p>
      ) : null}

      <ul aria-label={label} className='flex flex-col gap-3'>
        {entries.map(entry => (
          <li
            className='bg-card text-card-foreground flex gap-3 rounded-xl border p-3 outline-none'
            key={entry.id}
            ref={entry.id === editingId ? editedRow : undefined}
            tabIndex={'form' in edit ? -1 : undefined}
          >
            <Checkbox
              aria-label={`Select ${labelOf(entry)}`}
              checked={selected.has(entry.id)}
              className='mt-1'
              disabled={disabled}
              onCheckedChange={checked => toggle(entry.id, checked)}
            />
            {thumbnail?.(entry)}
            <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
              {'form' in edit && entry.id === editingId ? (
                edit.form(entry, closeForm)
              ) : (
                <>
                  {renderEntry(entry)}
                  <div className='mt-1 flex flex-wrap gap-2'>
                    <Button
                      disabled={disabled}
                      onClick={() => run('publish', [entry.id])}
                      size='sm'
                    >
                      Publish
                    </Button>
                    {'link' in edit ? (
                      edit.link(entry)
                    ) : (
                      <Button
                        disabled={disabled}
                        onClick={() => setEditingId(entry.id)}
                        size='sm'
                        variant='outline'
                      >
                        Edit
                      </Button>
                    )}
                    <Button
                      disabled={disabled}
                      onClick={() =>
                        setConfirming({ action: 'discard', ids: [entry.id] })
                      }
                      size='sm'
                      variant='ghost'
                    >
                      Discard
                    </Button>
                    <Button
                      disabled={disabled}
                      onClick={() =>
                        setConfirming({ action: 'delete', ids: [entry.id] })
                      }
                      size='sm'
                      variant='ghost'
                    >
                      Delete
                    </Button>
                  </div>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>

      {count > entries.length ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          Showing the newest {entries.length} of {count}. Publish or discard
          these to see the rest.
        </p>
      ) : null}

      <InboxRemovalDialog
        action={confirming?.action ?? 'discard'}
        busy={busy}
        count={confirming?.ids.length ?? 0}
        error={error}
        onCancel={() => {
          setConfirming(null)
          reset()
        }}
        onConfirm={() => confirming && run(confirming.action, confirming.ids)}
        open={confirming !== null}
        subject={subject}
      />
    </>
  )
}
