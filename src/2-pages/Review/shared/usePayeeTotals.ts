import { core } from '@/zerro-core/redux'
import { useStats } from './getFacts'

export function usePayeeTotals(year: string | number) {
  const { byPayee } = useStats(year)
  const merchants = core.merchants.useAll()
  const toDisplay = core.currency.useToDisplay('current')

  return Object.entries(byPayee).flatMap(([payee, info]) => {
    const outcome = toDisplay(info.outcome)
    const transactions = info.outcomeTransactions
    if (!outcome || !transactions.length) return []

    const merchant = transactions[0].merchant
    const filter: core.transactions.TTransactionFilterClause =
      merchant &&
      merchants[merchant] &&
      transactions.every(tr => tr.merchant === merchant)
        ? { kind: 'merchant', ids: [merchant] }
        : { kind: 'payee', name: payee }
    return [{ payee, count: transactions.length, outcome, filter }]
  })
}
