import type {
  TAccountId,
  TMerchant,
  TTagId,
  TTransaction,
} from '@/6-shared/types'
import type { core } from '@/zerro-core/redux'

export type TRelatedTransactions = {
  title: string
  initialQuery: core.transactions.TTransactionQuery
}

export function accountTransactions(account: {
  id: TAccountId
  title: string
}): TRelatedTransactions {
  return {
    title: account.title,
    initialQuery: { clauses: [{ kind: 'account', ids: [account.id] }] },
  }
}

export function categoryTransactions(category: {
  id: TTagId
  name: string
}): TRelatedTransactions {
  return {
    title: category.name,
    initialQuery: { clauses: [{ kind: 'tag', ids: [category.id] }] },
  }
}

export type CounterpartyClause = Extract<
  core.transactions.TTransactionFilterClause,
  { kind: 'merchant' | 'search' }
>

export function transactionCounterparty(
  transaction: TTransaction,
  merchants: Record<string, TMerchant>
): { title: string; clause: CounterpartyClause } | undefined {
  const merchant = transaction.merchant && merchants[transaction.merchant]
  if (merchant)
    return {
      title: merchant.title,
      clause: { kind: 'merchant', ids: [merchant.id] },
    }
  const payee = transaction.payee?.trim()
  if (payee) return { title: payee, clause: { kind: 'search', value: payee } }
}
