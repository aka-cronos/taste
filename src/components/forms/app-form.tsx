import { createFormHook, createFormHookContexts } from '@tanstack/react-form'
import { useHydrated } from '@tanstack/react-router'
import type { ComponentProps, ReactNode } from 'react'
import { useId, useRef, useState } from 'react'
import { ItemThumbnail } from '@/components/gallery/item-thumbnail'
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
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { ItemSummary } from '@/lib/items/model'
import { normalizeTagName } from '@/lib/items/model'

const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts()

function useFieldControl<T>() {
  const field = useFieldContext<T>()
  const id = useId()
  const revalidateOnChange = useRef<boolean>(false)
  const errors =
    field.state.meta.isBlurred || field.form.state.submissionAttempts > 0
      ? field.state.meta.errors
      : []
  return {
    change(value: T) {
      revalidateOnChange.current ||= errors.length > 0
      const revalidate = revalidateOnChange.current
      field.handleChange(value)
      if (revalidate) {
        field.setMeta(meta => ({
          ...meta,
          errorMap: { ...meta.errorMap, onBlur: undefined },
        }))
        field.validate('blur')
      }
    },
    errors,
    field,
    id,
  }
}
type Control = ReturnType<typeof useFieldControl>
function Frame({
  control,
  label,
  description,
  children,
}: {
  control: Pick<Control, 'id' | 'errors'>
  label: string
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <Field data-invalid={control.errors.length > 0}>
      <FieldLabel htmlFor={control.id}>{label}</FieldLabel>
      {children}
      {description ? (
        <FieldDescription id={`${control.id}-description`}>
          {description}
        </FieldDescription>
      ) : null}
      <FieldError
        errors={control.errors.map(error =>
          typeof error === 'string' ? { message: error } : error,
        )}
        id={`${control.id}-error`}
      />
    </Field>
  )
}
function accessibility(
  control: Pick<Control, 'id' | 'errors'>,
  description?: ReactNode,
) {
  return {
    'aria-describedby':
      [
        description ? `${control.id}-description` : '',
        control.errors.length ? `${control.id}-error` : '',
      ]
        .filter(Boolean)
        .join(' ') || undefined,
    'aria-invalid': control.errors.length > 0,
    id: control.id,
  }
}
interface TextProps {
  description?: ReactNode
  label: string
  maxLength?: number
  placeholder?: string
}
function TextField({
  label,
  description,
  ...props
}: TextProps & {
  autoComplete?: string
  type?: 'email' | 'password' | 'text' | 'url'
}) {
  const control = useFieldControl<string>()
  return (
    <Frame control={control} description={description} label={label}>
      <Input
        {...props}
        {...accessibility(control, description)}
        name={control.field.name}
        onBlur={control.field.handleBlur}
        onChange={e => control.change(e.target.value)}
        value={control.field.state.value}
      />
    </Frame>
  )
}
function TextareaField({ label, description, ...props }: TextProps) {
  const control = useFieldControl<string>()
  return (
    <Frame control={control} description={description} label={label}>
      <Textarea
        {...props}
        {...accessibility(control, description)}
        name={control.field.name}
        onBlur={control.field.handleBlur}
        onChange={e => control.change(e.target.value)}
        value={control.field.state.value}
      />
    </Frame>
  )
}
function SelectField({
  label,
  children,
  onValueChange,
}: {
  label: string
  children: ReactNode
  onValueChange?: (value: string) => void
}) {
  const control = useFieldControl<string>()
  return (
    <Frame control={control} label={label}>
      <NativeSelect
        {...accessibility(control)}
        onBlur={control.field.handleBlur}
        onChange={e => {
          control.change(e.target.value)
          onValueChange?.(e.target.value)
        }}
        value={control.field.state.value}
      >
        {children}
      </NativeSelect>
    </Frame>
  )
}
function OptionGroupField<T extends string>({
  label,
  options,
  onValueChange,
  disabled = false,
}: {
  label: string
  options: { value: T; label: string }[]
  onValueChange: (value: T) => void
  disabled?: boolean
}) {
  const control = useFieldControl<string>()
  return (
    <Frame control={control} label={label}>
      <ToggleGroup
        {...accessibility(control)}
        aria-label={label}
        disabled={disabled}
        onBlur={control.field.handleBlur}
        onValueChange={values => {
          const selected = options.find(({ value }) => value === values[0])
          if (selected) {
            control.change(selected.value)
            onValueChange(selected.value)
          }
        }}
        value={[control.field.state.value]}
        variant='outline'
      >
        {options.map(option => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Frame>
  )
}
function FileField({
  label,
  accept,
  onFile,
  dropLabel,
}: {
  label: string
  accept?: string
  onFile?: (file: File) => void
  dropLabel?: string
}) {
  const control = useFieldControl<File | undefined>()
  const input = useRef<HTMLInputElement>(null)
  function choose(file: File | undefined) {
    if (onFile && file) {
      onFile(file)
      return
    }
    control.field.handleChange(file)
    control.field.setMeta(meta => ({
      ...meta,
      isBlurred: true,
      isTouched: true,
    }))
    control.field.validate('blur')
  }
  const description =
    control.field.state.value?.name ??
    'Choose or paste an image, or drop it below. Maximum 10 MB.'
  return (
    <Frame control={control} description={description} label={label}>
      <Input
        {...accessibility(control, description)}
        accept={accept}
        onBlur={control.field.handleBlur}
        onChange={e => choose(e.target.files?.[0])}
        ref={input}
        type='file'
      />
      {dropLabel ? (
        <Button
          onClick={() => input.current?.click()}
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault()
            const [file] = e.dataTransfer.files
            if (
              file &&
              !(
                input.current?.disabled ||
                input.current?.closest('fieldset')?.disabled
              )
            ) {
              choose(file)
            }
          }}
          type='button'
          variant='dropzone'
        >
          {dropLabel}
        </Button>
      ) : null}
    </Frame>
  )
}
function TagsField({
  label,
  suggestions,
  disabled = false,
}: {
  label: string
  suggestions: string[]
  disabled?: boolean
}) {
  const control = useFieldControl<string[] | string>()
  const { value: fieldValue } = control.field.state
  const tags =
    typeof fieldValue === 'string'
      ? fieldValue
          .split(',')
          .map(tag => tag.trim())
          .filter(Boolean)
      : fieldValue
  const anchor = useComboboxAnchor()
  const [query, setQuery] = useState('')
  const newTag = normalizeTagName(query)
  const items = [
    ...new Set([...suggestions, ...tags, ...(newTag ? [newTag] : [])]),
  ]
  return (
    <Frame control={control} label={label}>
      <Combobox
        autoHighlight
        disabled={disabled}
        inputValue={query}
        items={items}
        multiple
        onInputValueChange={setQuery}
        onValueChange={nextTags => {
          control.change(
            typeof fieldValue === 'string' ? nextTags.join(', ') : nextTags,
          )
          setQuery('')
        }}
        value={tags}
      >
        <ComboboxChips ref={anchor}>
          <ComboboxValue>
            {(values: string[]) =>
              values.map(value => (
                <ComboboxChip key={value} removeLabel={`Remove ${value}`}>
                  {value}
                </ComboboxChip>
              ))
            }
          </ComboboxValue>
          <ComboboxChipsInput
            {...accessibility(control)}
            onBlur={control.field.handleBlur}
            placeholder='Find or create a tag'
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxList>
            {(tag: string) => (
              <ComboboxItem key={tag} value={tag}>
                {suggestions.includes(tag) || tags.includes(tag)
                  ? tag
                  : `Create “${tag}”`}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Frame>
  )
}

/**
 * The picker's last option while more items match. It loads them instead of
 * being picked: as an option, the arrow keys and Enter reach it as a tap does.
 */
const SHOW_MORE: ItemSummary = {
  id: 'show-more',
  image: null,
  label: 'Show more',
  type: 'note',
}

/** Picks up to `max` items from what the caller finds for `query`. */
function ItemsField({
  description,
  disabled = false,
  empty,
  label,
  max,
  more,
  onQueryChange,
  options,
  query,
}: {
  description?: ReactNode
  disabled?: boolean
  /** Shown when nothing matches, or while it loads. */
  empty: ReactNode
  label: string
  max: number
  /** How to load the matches after `options`, when there are any. */
  more?: { failed: boolean; load: () => void; loading: boolean }
  onQueryChange: (query: string) => void
  options: ItemSummary[]
  query: string
}) {
  const control = useFieldControl<ItemSummary[]>()
  const { value } = control.field.state
  const anchor = useComboboxAnchor()
  const isPicked = (item: ItemSummary) => value.some(({ id }) => id === item.id)
  return (
    <Frame control={control} description={description} label={label}>
      <Combobox
        disabled={disabled}
        // The caller searches.
        filter={null}
        inputValue={query}
        isItemEqualToValue={(a: ItemSummary, b: ItemSummary) => a.id === b.id}
        items={more ? [...options, SHOW_MORE] : options}
        itemToStringLabel={(item: ItemSummary) => item.label}
        multiple
        onInputValueChange={onQueryChange}
        onValueChange={(next, details) => {
          if (next.includes(SHOW_MORE)) {
            // Keeps the picks, the search and the open list.
            details.cancel()
            if (!more?.loading) {
              more?.load()
            }
            return
          }
          control.change(next)
          onQueryChange('')
        }}
        value={value}
      >
        <ComboboxChips ref={anchor}>
          <ComboboxValue>
            {(items: ItemSummary[]) =>
              items.map(item => (
                <ComboboxChip
                  key={item.id}
                  removeLabel={`Remove ${item.label}`}
                >
                  <span className='max-w-40 truncate'>{item.label}</span>
                </ComboboxChip>
              ))
            }
          </ComboboxValue>
          <ComboboxChipsInput
            {...accessibility(control, description)}
            onBlur={control.field.handleBlur}
            placeholder='Find an item'
          />
        </ComboboxChips>
        <ComboboxContent anchor={anchor}>
          <ComboboxEmpty>{empty}</ComboboxEmpty>
          <ComboboxList>
            {(item: ItemSummary) =>
              item === SHOW_MORE ? (
                <ComboboxItem key={item.id} value={item}>
                  {more?.loading ? 'Loading…' : item.label}
                </ComboboxItem>
              ) : (
                <ComboboxItem
                  disabled={value.length >= max && !isPicked(item)}
                  key={item.id}
                  value={item}
                >
                  <ItemThumbnail className='size-8' item={item} />
                  <span className='truncate'>{item.label}</span>
                </ComboboxItem>
              )
            }
          </ComboboxList>
          {more?.failed ? (
            <p className='text-destructive px-2 py-1.5 text-xs' role='alert'>
              Could not load more items. Try again.
            </p>
          ) : null}
        </ComboboxContent>
      </Combobox>
    </Frame>
  )
}

function SubmitButton({
  children,
  disabled,
  ...props
}: ComponentProps<typeof Button>) {
  const form = useFormContext()
  // Before hydration, a click or Enter would submit the form natively: a page
  // load that drops the form's state and can put its values in the URL.
  const hydrated = useHydrated()
  return (
    <form.Subscribe selector={state => state.isSubmitting}>
      {busy => (
        <Button
          {...props}
          disabled={!hydrated || busy || disabled}
          type='submit'
        >
          {busy ? <span>Saving…</span> : <span>{children}</span>}
        </Button>
      )}
    </form.Subscribe>
  )
}
export const { useAppForm } = createFormHook({
  fieldComponents: {
    FileField,
    ItemsField,
    OptionGroupField,
    SelectField,
    TagsField,
    TextareaField,
    TextField,
  },
  fieldContext,
  formComponents: { SubmitButton },
  formContext,
})
