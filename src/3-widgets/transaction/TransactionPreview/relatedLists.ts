import type { TFunction } from 'i18next'
import type { TMerchant, TTransaction } from '@/6-shared/types'
import { formatAbsoluteTimestamp } from '@/6-shared/helpers/date'
import type { core } from '@/zerro-core/redux'
import {
  categoryTransactions,
  transactionCounterparty,
  type TRelatedTransactions,
} from '../relatedTransactionFilters'

export type TRelatedList = TRelatedTransactions & {
  id: 'counterparty' | 'category' | 'changed'
  label: string
}

export function relatedLists(
  tr: TTransaction,
  context: {
    merchants: Record<string, TMerchant>
    tagNames: Record<
      string,
      Pick<core.tags.TTagPopulated, 'id' | 'name'> | undefined
    >
    t: TFunction<'transaction'>
  }
): TRelatedList[] {
  const { merchants, tagNames, t } = context
  const lists: TRelatedList[] = []

  const counterparty = transactionCounterparty(tr, merchants)
  if (counterparty) {
    const { clause, title } = counterparty
    const search = clause.kind === 'search'
    const name = search ? t('counterpartySearch', { name: title }) : title
    lists.push({
      id: 'counterparty',
      label: search ? name : t('counterpartyTransactions', { name: title }),
      initialQuery: { clauses: [clause] },
      title: name,
    })
  }

  const tag = tr.tag?.[0]
  const category = tag ? tagNames[tag] : undefined
  if (category)
    lists.push({
      id: 'category',
      label: t('sameCategory'),
      ...categoryTransactions(category),
    })

  // One sync or one bulk edit stamps everything it touches with one time.
  lists.push({
    id: 'changed',
    label: t('sameSync'),
    initialQuery: { clauses: [{ kind: 'changed', at: tr.changed }] },
    title: t('changedTogether', { date: formatAbsoluteTimestamp(tr.changed) }),
  })

  return lists
}
