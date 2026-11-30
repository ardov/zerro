import type { TAccountId } from '../../zenmoney/entities/accounts'
import type { TFxCode } from '../../zenmoney/entities/instruments'
import type { TISODate } from '../../zenmoney/primitives'
import {
  getTransactionType,
  TrType,
  type TTransaction,
} from '../../zenmoney/entities/transactions'
import { normalizePayee } from '../../zenmoney/entities/merchants'
import { round } from '../../foundation/numbers'

/** Money in, money out, a debt either way, or a move between own accounts. */
export type TFlow = 'income' | 'outcome' | 'debt' | 'transfer'
/** What a breakdown or a timeline is about. Debts and transfers have none. */
export type TSide = 'income' | 'outcome'
export type TSummaryContext = {
  debtAccountId: TAccountId | undefined
  currencyOf: (instrument: number) => TFxCode
  /** What one unit of `from` is worth in `to` on that date. */
  rate: (from: TFxCode, to: TFxCode, date: TISODate) => number
}

export type TEntry = {
  transaction: TTransaction
  flow: TFlow
  /** Signed, in its own currency. A transfer carries what left, unsigned. */
  amount: number
  currency: TFxCode
  /** The same amount in the summary's currency. NaN when no rate is known. */
  value: number
}

export type TFlowTotal = {
  flow: TFlow
  value: number
  /** Exact sums, one per currency, largest first. */
  native: { currency: TFxCode; amount: number }[]
}

/** Money totals of a set of entries, in the summary currency. */
export type TCashTotals = {
  /** Income, outcome and debts, signed. Transfers never count. */
  cashFlow: number
  /** What was spent, positive. */
  gross: number
  /** Income identified as refunds, positive. */
  refunds: number
  /** Spending after refunds. */
  net: number
}

export type TSummaryOptions = {
  /** Convert into the target currency even when only one other currency is met. */
  pinCurrency?: boolean
  /** The entries are purchases and their refunds: report net spending. */
  spending?: boolean
}

export type TSummary = {
  count: number
  range: { from: TISODate; to: TISODate } | null
  /** Every currency met, most used first. */
  currencies: TFxCode[]
  /** The currency values are in: the only one met, or the one asked for. */
  currency: TFxCode
  /** Several currencies were met, so values are an estimate at past rates. */
  converted: boolean
  /** Entries left out of every total because no rate could value them. */
  unvalued: number
  flows: TFlowTotal[]
  /** Income, outcome and debts together. Null when only one of them is here;
   * transfers move money between own accounts and never count. */
  net: number | null
  /** Sides present. Spending is what a summary is most often read for. */
  sides: TSide[]
  /** Net spending, when asked for and every entry is a purchase or a refund. */
  spending: TCashTotals | null
  entries: TEntry[]
}

const flowOrder: TFlow[] = ['income', 'outcome', 'debt', 'transfer']

/** Counts exactly the given transactions, by their own type. */
export function summarize(
  transactions: readonly TTransaction[],
  target: TFxCode,
  ctx: TSummaryContext,
  { pinCurrency = false, spending = false }: TSummaryOptions = {}
): TSummary {
  const raw = transactions.map(transaction => {
    const type = getTransactionType(transaction, ctx.debtAccountId)
    const incoming = type === TrType.Income || type === TrType.IncomeDebt
    const flow: TFlow =
      type === TrType.Transfer
        ? 'transfer'
        : type === TrType.Income
          ? 'income'
          : type === TrType.Outcome
            ? 'outcome'
            : 'debt'
    return {
      transaction,
      flow,
      amount:
        flow === 'transfer'
          ? transaction.outcome
          : incoming
            ? transaction.income
            : -transaction.outcome,
      currency: ctx.currencyOf(
        incoming ? transaction.incomeInstrument : transaction.outcomeInstrument
      ),
    }
  })

  const usage = new Map<TFxCode, number>()
  raw.forEach(({ currency }) =>
    usage.set(currency, (usage.get(currency) ?? 0) + 1)
  )
  const currencies = [...usage.keys()].sort(
    (a, b) => usage.get(b)! - usage.get(a)!
  )
  const converted =
    currencies.length > 1 ||
    (pinCurrency && currencies.some(code => code !== target))
  const currency = converted ? target : (currencies[0] ?? target)

  const entries: TEntry[] = raw.map(entry => ({
    ...entry,
    value: converted
      ? entry.amount *
        ctx.rate(entry.currency, currency, entry.transaction.date)
      : entry.amount,
  }))

  const flows = flowOrder
    .map(flow => entries.filter(entry => entry.flow === flow))
    .filter(group => group.length)
    .map(group => {
      const native = new Map<TFxCode, number>()
      group.forEach(entry =>
        native.set(
          entry.currency,
          (native.get(entry.currency) ?? 0) + entry.amount
        )
      )
      return {
        flow: group[0].flow,
        value: sum(group),
        native: [...native]
          .map(([currency, amount]) => ({ currency, amount: round(amount) }))
          .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
      }
    })

  const money = flows.filter(total => total.flow !== 'transfer')
  const dates = transactions.map(transaction => transaction.date).sort()
  return {
    count: transactions.length,
    range: dates.length ? { from: dates[0], to: dates.at(-1)! } : null,
    currencies,
    currency,
    converted,
    unvalued: entries.filter(entry => !Number.isFinite(entry.value)).length,
    flows,
    net:
      money.length > 1
        ? round(money.reduce((total, flow) => total + flow.value, 0))
        : null,
    sides: (['outcome', 'income'] as const).filter(side =>
      flows.some(total => total.flow === side)
    ),
    spending:
      spending &&
      entries.every(
        entry => entry.flow === 'income' || entry.flow === 'outcome'
      )
        ? getCashTotals(entries)
        : null,
    entries,
  }
}

/** Totals of any subset of a summary's entries: the whole list or one group. */
export function getCashTotals(entries: readonly TEntry[]): TCashTotals {
  let cashFlow = 0
  let gross = 0
  let refunds = 0
  for (const entry of entries) {
    if (entry.flow === 'transfer' || !Number.isFinite(entry.value)) continue
    cashFlow += entry.value
    if (entry.flow === 'outcome') gross -= entry.value
    if (entry.flow === 'income') refunds += entry.value
  }
  return {
    cashFlow: round(cashFlow),
    gross: round(gross),
    refunds: round(refunds),
    net: round(gross - refunds),
  }
}

/** How entries can be grouped. A place is a merchant or a typed payee. */
export type TDimension = 'category' | 'place' | 'account' | 'currency'

export type TGroup = {
  /** Stable within its dimension. A category is its tag ID or `null`; a place
   * is `m:<merchant id>` or `p:<normalized payee>`; empty when there is none. */
  key: string
  /** Signed sum of the members' values. */
  value: number
  count: number
  /** Any member, for what the key alone cannot name: a payee as it was typed. */
  sample: TTransaction
  entries: TEntry[]
}

export function getGroupKey(entry: TEntry, dimension: TDimension): string {
  const { transaction } = entry
  switch (dimension) {
    case 'category':
      return transaction.tag?.[0] ?? 'null'
    case 'place': {
      if (transaction.merchant) return `m:${transaction.merchant}`
      const payee = normalizePayee(transaction.payee)
      return payee ? `p:${payee}` : ''
    }
    case 'account':
      return (
        (entry.amount > 0
          ? transaction.incomeAccount
          : transaction.outcomeAccount) ?? ''
      )
    case 'currency':
      return entry.currency
  }
}

/** Entries grouped by one dimension, the largest absolute value first. */
export function getBreakdown(
  entries: readonly TEntry[],
  dimension: TDimension
): TGroup[] {
  const groups = new Map<string, TEntry[]>()
  for (const entry of entries) {
    const key = getGroupKey(entry, dimension)
    const members = groups.get(key)
    if (members) members.push(entry)
    else groups.set(key, [entry])
  }
  return [...groups]
    .map(([key, members]) => ({
      key,
      value: sum(members),
      count: members.length,
      sample: members[0].transaction,
      entries: members,
    }))
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
}

const dimensions: TDimension[] = ['category', 'place', 'account', 'currency']

/** A dimension is worth offering when it splits at least one of the lists.
 * Each side is a list: what splits spending is offered for income too, so the
 * choice does not come and go with the side being looked at. */
export function getDimensions(...lists: (readonly TEntry[])[]): TDimension[] {
  return dimensions.filter(dimension =>
    lists.some(entries => {
      const first = entries[0] && getGroupKey(entries[0], dimension)
      return entries.some(entry => getGroupKey(entry, dimension) !== first)
    })
  )
}

/** Sums the values that could be converted. */
function sum(entries: readonly TEntry[]) {
  return round(
    entries.reduce(
      (total, entry) =>
        Number.isFinite(entry.value) ? total + entry.value : total,
      0
    )
  )
}
