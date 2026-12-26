import type { ItemEditorData } from '@/lib/items/edit-input'

type FieldName = Exclude<keyof ItemEditorData, 'id' | 'status'>

/** Whether two field values are equal. The order of tags has no meaning. */
function isSameValue(a: string | string[], b: string | string[]) {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every(tag => b.includes(tag))
    : a === b
}

/**
 * Merges an item that changed during an edit into the form. A field that
 * still holds the value it started from (`base`) has no edit to keep, so it
 * takes the item's latest value: saving must not restore old ones. An edit
 * stays an edit when the latest item happens to match it.
 *
 * Returns the fields that take the latest value, and the value each field
 * starts from now.
 */
export function mergeLatestItem({
  base,
  fields,
  latest,
  values,
}: {
  base: ItemEditorData
  fields: readonly FieldName[]
  latest: ItemEditorData
  values: Pick<ItemEditorData, FieldName>
}) {
  const followed = fields.filter(name => isSameValue(values[name], base[name]))
  let nextBase = base
  for (const name of followed) {
    nextBase = { ...nextBase, [name]: latest[name] }
  }
  return { base: nextBase, followed }
}
