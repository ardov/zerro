import { addDays, addMonths, addYears } from 'date-fns'
import type { TISODate } from '@/6-shared/types'
import { parseDate, toISODate } from '@/6-shared/helpers/date'
import { round } from '@/6-shared/helpers/money/currencyHelpers'
import { core } from '@/zerro-core/redux'

export const summarize = core.transactions.summarize
export type TFlow = core.transactions.TFlow
export type TSide = core.transactions.TSide
export type TEntry = core.transactions.TEntry
export type TSummary = core.transactions.TSummary
export type TSummaryContext = core.transactions.TSummaryContext
export type TFlowTotal = core.transactions.TFlowTotal
export type TDimension = core.transactions.TDimension
export const getDimensions = core.transactions.getDimensions

export type TStep = 'day' | 'week' | 'month' | 'year'

/** The summary choice survives history; recheck it against the options the current data supports. */
export type TSummaryChoices = Partial<
  Record<'side' | 'dimension' | 'step' | 'currency', string>
> &
  Pick<core.transactions.TSummaryOptions, 'pinCurrency'>

/** One side's group: its value is the side's size, without a sign. */
export type TGroup = core.transactions.TGroup

export function getBreakdown(
  entries: readonly TEntry[],
  dimension: TDimension
): TGroup[] {
  return core.transactions
    .getBreakdown(entries, dimension)
    .map(group => ({ ...group, value: Math.abs(group.value) }))
}

export type TBucket = {
  from: TISODate
  to: TISODate
  value: number
  count: number
  ongoing: boolean
}

const steps: TStep[] = ['day', 'week', 'month', 'year']
const MAX_BUCKETS = 60
const COMFORTABLE_BUCKETS = 31

function bucketStart(date: TISODate, step: TStep): TISODate {
  if (step === 'year') return `${date.slice(0, 4)}-01-01` as TISODate
  if (step === 'month') return `${date.slice(0, 7)}-01` as TISODate
  if (step === 'day') return date
  const day = parseDate(date)
  // Weeks start on Monday.
  return toISODate(addDays(day, -((day.getDay() + 6) % 7)))
}

function nextBucket(start: TISODate, step: TStep): TISODate {
  const date = parseDate(start)
  if (step === 'year') return toISODate(addYears(date, 1))
  if (step === 'month') return toISODate(addMonths(date, 1))
  return toISODate(addDays(date, step === 'week' ? 7 : 1))
}

/** Keep empty periods and use the span of both sides so switching sides preserves the axis. */
export function getTimeline(
  entries: readonly TEntry[],
  step: TStep,
  span: readonly TEntry[] = entries,
  today?: TISODate
): TBucket[] {
  if (!span.length) return []
  const totals = new Map<TISODate, { value: number; count: number }>()
  entries.forEach(entry => {
    const start = bucketStart(entry.transaction.date, step)
    const total = totals.get(start) ?? { value: 0, count: 0 }
    total.value += entry.value
    total.count++
    totals.set(start, total)
  })
  let first = span[0].transaction.date
  let last = first
  span.forEach(({ transaction: { date } }) => {
    if (date < first) first = date
    if (date > last) last = date
  })
  const end = bucketStart(last, step)
  const buckets: TBucket[] = []
  let start = bucketStart(first, step)
  while (start <= end && buckets.length <= MAX_BUCKETS) {
    const next = nextBucket(start, step)
    const total = totals.get(start)
    const until = toISODate(addDays(parseDate(next), -1))
    buckets.push({
      // Cut to the days the span covers: choosing a period only ever narrows
      // a list, even when a week or a month reaches past its dates.
      from: start < first ? first : start,
      to: until > last ? last : until,
      value: Math.abs(round(total?.value ?? 0)),
      count: total?.count ?? 0,
      ongoing: today !== undefined && start <= today && today < until,
    })
    start = next
  }
  return buckets
}

export function getSteps(span: readonly TEntry[]): {
  available: TStep[]
  initial: TStep
} {
  const sizes = steps.map(step => getTimeline(span, step).length)
  const available = steps.filter(
    (_, index) => sizes[index] >= 2 && sizes[index] <= MAX_BUCKETS
  )
  if (!available.length) return { available: ['day'], initial: 'day' }
  const initial =
    available.find(step => sizes[steps.indexOf(step)] <= COMFORTABLE_BUCKETS) ??
    available.at(-1)!
  return { available, initial }
}

const MIN_FILLED = 3

/** Test chart eligibility at the finest step; choosing a coarser step must not hide it. */
export function isSpreadOverTime(span: readonly TEntry[]): boolean {
  const finest = getSteps(span).available[0]
  const filled = getTimeline(span, finest).filter(bucket => bucket.count)
  return filled.length >= MIN_FILLED
}
