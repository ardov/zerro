import type { HTMLAttributes } from 'react'
import { cn } from '@/6-shared/ui/shadcn/utils'
import type { core } from '@/zerro-core/redux'

export type TCardProps = {
  year: string | number
  onShowTransactions: (
    ...clauses: core.transactions.TTransactionFilterClause[]
  ) => void
}

export const Card = (props: HTMLAttributes<HTMLDivElement>) => (
  <div
    {...props}
    className={cn(
      'flex min-h-[280px] max-w-[480px] flex-col items-center justify-center rounded-lg bg-ui-card px-4 py-8',
      props.className
    )}
  />
)
