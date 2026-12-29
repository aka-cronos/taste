import { cn } from 'cn'
import { expect, test } from 'vitest'
import { buttonVariants } from '@/components/ui/button'

const variants = [
  'default',
  'outline',
  'secondary',
  'ghost',
  'destructive',
  'link',
  'overlay',
  'dropzone',
] as const
const sizes = [
  'default',
  'xs',
  'sm',
  'lg',
  'icon',
  'icon-xs',
  'icon-sm',
  'icon-lg',
] as const

// Links wear these classes as they come, without a `Button` to merge them.
test.each(
  variants.flatMap(variant => sizes.map(size => ({ size, variant }))),
)('$variant in size $size has no classes that override each other', options => {
  const classes = buttonVariants(options)

  expect(classes).toBe(cn(classes))
})

test('a class from the caller replaces the one it conflicts with', () => {
  const classes = buttonVariants({ className: 'border-ring', variant: 'outline' })

  expect(classes.split(' ')).toContain('border-ring')
  expect(classes.split(' ')).not.toContain('border-border')
})
