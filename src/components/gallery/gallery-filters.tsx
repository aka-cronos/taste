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

/** One change, as an update of whatever filters it lands on. */
type FiltersUpdate = (latest: Filters) => Filters

interface GalleryFiltersProps {
  /** More controls for the same list, after the type. */
  children?: ReactNode
  filters: Filters
  /**
   * Applies the update to the latest URL: `filters` lags behind it while a
   * navigation loads. May return a promise that settles once `filters` holds
   * the change.
   */
  onChange: (update: FiltersUpdate) => void | Promise<void>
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
  // The controls show a change at once, by running the same update on the
  // filters they show as the host runs on the URL.
  const [filters, showUpdate] = useOptimistic(
    applied,
    (shown, update: FiltersUpdate) => update(shown),
  )
  const selected = filters.tags ?? []
  const availableTags = [...new Set([...tags, ...selected])].sort()
  const apply = (update: FiltersUpdate) =>
    startTransition(async () => {
      showUpdate(update)
      await onChange(update)
    })
  return (
    <div className='mb-6 flex flex-col gap-3 md:flex-row md:items-end'>
      <search className='min-w-0 md:flex-1'>
        <form
          onSubmit={event => {
            event.preventDefault()
            const q = new FormData(event.currentTarget).get('q')
            apply(latest => normalizeGalleryFilters({ ...latest, q }))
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
          onChange={nextTags =>
            apply(latest =>
              normalizeGalleryFilters({
                ...latest,
                // Only what this pick changed; other tags may be loading.
                tags: [
                  ...(latest.tags ?? []).filter(
                    tag => nextTags.includes(tag) || !selected.includes(tag),
                  ),
                  ...nextTags.filter(tag => !selected.includes(tag)),
                ],
              }),
            )
          }
          options={availableTags}
          selected={selected}
        />
      ) : null}
      <Field className='md:w-auto'>
        <FieldLabel htmlFor='gallery-type'>Type</FieldLabel>
        <NativeSelect
          id='gallery-type'
          onChange={event => {
            const type = event.target.value
            apply(latest => normalizeGalleryFilters({ ...latest, type }))
          }}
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
          onClick={() => apply(() => ({}))}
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
