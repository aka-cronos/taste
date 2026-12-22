import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { requireOwner } from '@/lib/auth/session'
import {
  collectionFieldsSchema,
  collectionIdSchema,
  collectionItemsSchema,
  membershipSchema,
  updateCollectionSchema,
} from '@/lib/collections/model'
import { ownerCollections } from '@/lib/collections/store'
import { itemIdSchema } from '@/lib/items/edit-input'

export const getCollections = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .handler(() => ownerCollections(env.DB).list())

/** A collection, or null when it does not exist. */
export const getCollection = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => collectionIdSchema.parse(input))
  .handler(({ data }) => ownerCollections(env.DB).get(data.id))

/** A page of a collection's items, filtered and in the order asked for. */
export const listCollectionItems = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => collectionItemsSchema.parse(input))
  .handler(({ data: { id, ...input } }) =>
    ownerCollections(env.DB).items(id, input),
  )

/** Every collection and whether the item is in it. */
export const getItemCollections = createServerFn({ method: 'GET' })
  .middleware([requireOwner])
  .validator((input: unknown) => itemIdSchema.parse(input))
  .handler(({ data }) => ownerCollections(env.DB).forItem(data.id))

export const createCollection = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => collectionFieldsSchema.parse(input))
  .handler(({ data }) => ownerCollections(env.DB).create(data))

export const updateCollection = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => updateCollectionSchema.parse(input))
  .handler(async ({ data: { id, ...fields } }) => {
    if (!(await ownerCollections(env.DB).update(id, fields))) {
      throw new Error('This collection no longer exists.')
    }
  })

export const deleteCollection = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => collectionIdSchema.parse(input))
  .handler(async ({ data }) => {
    await ownerCollections(env.DB).remove(data.id)
  })

export const setCollectionMembership = createServerFn({ method: 'POST' })
  .middleware([requireOwner])
  .validator((input: unknown) => membershipSchema.parse(input))
  .handler(({ data }) => ownerCollections(env.DB).setMembership(data))
