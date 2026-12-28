import type { ComponentProps, ReactNode } from 'react'
import {
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox'

/** The chips, input and list of a `Combobox` that picks several tags. */
export function TagsComboboxContent({
  emptyMessage,
  inputProps,
  labelId,
  optionLabel = tag => tag,
  truncateChips = false,
}: {
  /** Shown when no tag matches; without it the list stays blank. */
  emptyMessage?: string
  inputProps: Omit<ComponentProps<typeof ComboboxChipsInput>, 'aria-labelledby'>
  /** The label's id. The open list hides the label, so `htmlFor` is not enough. */
  labelId: string
  optionLabel?: (tag: string) => ReactNode
  truncateChips?: boolean
}) {
  const anchor = useComboboxAnchor()
  return (
    <>
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(tags: string[]) =>
            tags.map(tag => (
              <ComboboxChip
                className={truncateChips ? 'max-w-full' : undefined}
                key={tag}
                removeLabel={`Remove ${tag}`}
              >
                <span className={truncateChips ? 'truncate' : undefined}>
                  {tag}
                </span>
              </ComboboxChip>
            ))
          }
        </ComboboxValue>
        <ComboboxChipsInput {...inputProps} aria-labelledby={labelId} />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        {emptyMessage ? <ComboboxEmpty>{emptyMessage}</ComboboxEmpty> : null}
        <ComboboxList aria-labelledby={labelId}>
          {(tag: string) => (
            <ComboboxItem key={tag} value={tag}>
              {optionLabel(tag)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </>
  )
}
