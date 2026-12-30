import type { ReactNode } from 'react'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'

/** What a page shows when it has nothing to list. */
export function ListEmpty({
  children,
  title,
}: {
  /** What would show up here, and how it gets here. */
  children: ReactNode
  title: string
}) {
  return (
    <Empty className='py-24'>
      <EmptyHeader>
        <EmptyTitle className='text-base'>{title}</EmptyTitle>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
