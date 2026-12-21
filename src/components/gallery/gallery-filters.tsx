import { SearchIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { startTransition, useOptimistic } from 'react'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import { Field, FieldLabel } from '@/components/ui/field'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ITEM_TYPES } from '@/lib/items/model'
import type { GalleryFilters as Filters } from '@/lib/items/search'
import { normalizeGalleryFilters } from '@/lib/items/search'

interface GalleryFiltersProps {
  /** More controls for the same list, after the type. */
  children?: ReactNode
  filters: Filters
  /** May return a promise that settles once `filters` holds the change. */
  onChange: (filters: Filters) => void | Promise<void>
  searchPlaceholder?: string
  tags: string[]
}

export function GalleryFilters({
  children,
  filters: applied,
  onChange,
  searchPlaceholder = 'Search',
  tags,
}: GalleryFiltersProps) {
  // Show a change at once, so the next one builds on it while results load.
  const [filters, setFilters] = useOptimistic(applied)
  const selected = filters.tags ?? []
  const availableTags = [...new Set([...tags, ...selected])].sort()
  const apply = (next: Filters) =>
    startTransition(async () => {
      setFilters(next)
      await onChange(next)
    })
  const update = (changes: { [K in keyof Filters]?: unknown }) =>
    apply(normalizeGalleryFilters({ ...filters, ...changes }))
  return (
    <div className='mb-6 flex flex-col gap-3 md:flex-row md:items-end'>
      <search className='min-w-0 md:flex-1'>
        <form
          onSubmit={event => {
            event.preventDefault()
            update({ q: new FormData(event.currentTarget).get('q') })
          }}
        >
          <Field>
            <FieldLabel className='sr-only' htmlFor='gallery-search'>
              Search
            </FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden='true' />
              </InputGroupAddon>
              <InputGroupInput
                defaultValue={filters.q ?? ''}
                id='gallery-search'
                key={filters.q ?? ''}
                name='q'
                placeholder={searchPlaceholder}
                type='search'
              />
            </InputGroup>
          </Field>
        </form>
      </search>
      {/* Outside the form: Enter in the tags filter must not submit it. */}
      {availableTags.length ? (
        <TagsFilter
          onChange={nextTags => update({ tags: nextTags })}
          options={availableTags}
          selected={selected}
        />
      ) : null}
      <Field className='md:w-auto'>
        <FieldLabel htmlFor='gallery-type'>Type</FieldLabel>
        <NativeSelect
          id='gallery-type'
          onChange={event => update({ type: event.target.value })}
          value={filters.type ?? ''}
        >
          <NativeSelectOption value=''>All types</NativeSelectOption>
          {ITEM_TYPES.map(type => (
            <NativeSelectOption key={type} value={type}>
              {type.charAt(0).toUpperCase() + type.slice(1)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {children}
      {filters.q || filters.type || selected.length ? (
        <Button
          className='self-start md:self-end'
          onClick={() => apply({})}
          variant='ghost'
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  )
}

function TagsFilter({
  onChange,
  options,
  selected,
}: {
  onChange: (tags: string[]) => void
  options: string[]
  selected: string[]
}) {
  const anchor = useComboboxAnchor()
  return (
    <Field className='min-w-0 md:flex-1'>
      <FieldLabel htmlFor='gallery-tags' id='gallery-tags-label'>
        Tags{' '}
        <span className='text-muted-foreground font-normal'>
          (match all selected)
        </span>
      </FieldLabel>
      <Combobox
        items={options}
        multiple
        onValueChange={onChange}
        value={selected}
      >
        <ComboboxChips ref={anchor}>
          {selected.map(tag => (
            <ComboboxChip
              className='max-w-full'
              key={tag}
              removeLabel={`Remove ${tag}`}
            >
              <span className='truncate'>{tag}</span>
            </ComboboxChip>
          ))}
          {/* The open list hides the label, so `htmlFor` alone loses the name. */}
          <ComboboxChipsInput
            aria-labelledby='gallery-tags-label'
            id='gallery-tags'
            placeholder={selected.length ? undefined : 'Find a tag'}
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxEmpty>No tags found.</ComboboxEmpty>
          <ComboboxList aria-labelledby='gallery-tags-label'>
            {(tag: string) => (
              <ComboboxItem key={tag} value={tag}>
                {tag}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  )
}
