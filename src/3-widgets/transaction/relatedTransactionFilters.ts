import type { TMerchant, TTransaction } from '@/6-shared/types'
import type { core } from '@/zerro-core/redux'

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
