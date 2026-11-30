export {
  applyChangesToTransaction as update,
  bulkEditTransactions as bulkEdit,
  combineTransactionsToIncome as combineToIncome,
  combineTransactionsToOutcome as combineToOutcome,
  createPosting,
  createTransfer,
  deleteTransactions as remove,
  deleteTransactionsPermanently as removePermanently,
  mergeTransactionsAsTransfer as mergeAsTransfer,
  recreateTransaction as recreate,
  restoreTransaction as restore,
  setTransactionsViewed as setViewed,
} from './commands'
export type {
  TCreateMerchantReference,
  TCreatePostingInput,
  TCreateTransferInput,
  TOriginalAmount,
} from '../../internal/domain/zenmoney/entities/transactions'
import { useCallback } from 'react'
import { createSelector } from '@reduxjs/toolkit'
import type { TDataStore } from '../../internal/domain/zenmoney/model/store'
import { entityOperations } from '../../internal/domain/zenmoney/operations'
import type { TTransactionEditablePatch } from '../../internal/domain/zenmoney/entities/transactions'
import type { TSummaryContext } from '../../internal/domain/zerro/transactions/summary'
import { selectCodeMap } from './instruments'
import { selectConvertFx } from './fxRates'
import { useAppSelector } from '@/store'
import type { RootState } from '@/store'
import { getTransactionType } from '../../internal/domain/zenmoney/entities/transactions'
import { fromGraph, graph } from './graph'
import { selectData } from './state'
import * as accounts from './accounts'

export const selectAll = (state: RootState) => selectData(state).transaction
export const selectIds = fromGraph(graph.transactionIds)
export const selectHistory = fromGraph(graph.transactionsHistory)
/** Every transaction, deleted ones included, newest first: what a query filters. */
export const selectSorted = fromGraph(graph.sortedTransactions)
export const selectHistoryStart = fromGraph(graph.historyStart)
export const selectQueryContext = fromGraph(graph.transactionQueryContext)
export const useType = () => {
  const debtAccountId = useAppSelector(accounts.selectDebtAccountId)
  return useCallback(
    (transaction: Parameters<typeof getTransactionType>[0]) =>
      getTransactionType(transaction, debtAccountId),
    [debtAccountId]
  )
}
export {
  compareTransactionDates,
  getTransactionType as getType,
  isTransactionViewed as isViewed,
  TrType,
} from '../../internal/domain/zenmoney/entities/transactions'
export {
  compileTransactionQuery as compileQuery,
  normalizeDateFilter,
  isSpendingQuery,
  transactionQuerySchema as querySchema,
  type TTransactionQueryInput,
  type TTransactionRuleInput,
  type TTransactionLeafInput,
  changedPeriods,
  type TChangedPeriod,
  TrFilterMode,
  TrFilterType,
  type TTransactionFilterClause,
  type TTransactionExpression,
  type TTransactionQuery,
  type TTransactionQueryContext,
} from '../../internal/domain/zerro'

export { getTransactionCombination as getCombination } from '../../internal/domain/zenmoney/entities/transactions/combination'

export {
  summarize,
  getBreakdown,
  getDimensions,
  getCashTotals,
  type TCashTotals,
  type TDimension,
  type TGroup,
  type TSummaryOptions,
  type TSummary,
  type TSummaryContext,
  type TFlow,
  type TSide,
  type TEntry,
  type TFlowTotal,
} from '../../internal/domain/zerro/transactions/summary'

export {
  compileCreatePosting,
  compileCreateTransfer,
  normalizeTransactionTags as normalizeTags,
  type TTransactionEditablePatch,
} from '../../internal/domain/zenmoney/entities/transactions'

/** Operations that patch existing transactions, as one command. */
export function compilePatch(
  data: TDataStore,
  updates: (TTransactionEditablePatch & { id: string })[]
) {
  return { operations: entityOperations(data, { transaction: updates }) }
}

/** What `summarize` needs from the replica. Rates are looked up once per month. */
export const selectSummaryContext = createSelector(
  [accounts.selectDebtAccountId, selectCodeMap, selectConvertFx],
  (debtAccountId, codes, convert): TSummaryContext => {
    const rates = new Map<string, number>()
    return {
      debtAccountId,
      currencyOf: instrument => codes[instrument] ?? '?',
      rate: (from, to, date) => {
        if (from === to) return 1
        const key = `${from}|${to}|${date.slice(0, 7)}`
        let rate = rates.get(key)
        if (rate === undefined) {
          rate = convert({ [from]: 1 }, to, date, 'unrounded')
          rates.set(key, rate)
        }
        return rate
      },
    }
  }
)
