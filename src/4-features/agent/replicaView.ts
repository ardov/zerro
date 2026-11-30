import type { RootState } from '@/store'
import { selectDisplayedData } from '@/store/history'
import { toISOMonth } from '@/6-shared/helpers/date'
import { core } from '@/zerro-core/redux'
import type { TZerroSession } from '@/zerro-core/headless'

/** The reads tools use, in the shape of a Core session. Backed by the app's
 * selectors it shares the UI's memoized projections, and shows what the
 * person sees: the displayed History point. A Core session over simulated
 * data fits the same shape, for previews. */
export type ReplicaView = Pick<TZerroSession, 'data'> & {
  calendar: Pick<TZerroSession['calendar'], 'getCurrentMonth'>
  months: Pick<TZerroSession['months'], 'getList' | 'getTotals'>
  envelopes: Pick<TZerroSession['envelopes'], 'getAll' | 'getMetrics'>
  goals: Pick<TZerroSession['goals'], 'getAll'>
  activity: Pick<TZerroSession['activity'], 'getSorted'>
  debtors: Pick<TZerroSession['debtors'], 'getAll'>
  fx: Pick<TZerroSession['fx'], 'getGetter' | 'getCurrentRates'>
  transactions: Pick<TZerroSession['transactions'], 'query'>
}

export function viewOf(state: RootState): ReplicaView {
  const read =
    <T>(select: (state: RootState) => T) =>
    () =>
      select(state)
  return {
    data: selectDisplayedData(state),
    calendar: {
      getCurrentMonth: () => toISOMonth(new Date()),
    },
    months: {
      getList: read(core.months.selectList),
      getTotals: read(core.months.selectTotals),
    },
    envelopes: {
      getAll: read(core.envelopes.selectDomain),
      getMetrics: read(core.activity.selectEnvelopeMetrics),
    },
    goals: { getAll: read(core.goals.selectAll) },
    activity: { getSorted: read(core.activity.selectSorted) },
    debtors: { getAll: read(core.debtors.selectAll) },
    fx: {
      getGetter: read(core.fxRates.selectGetter),
      getCurrentRates: read(core.fxRates.selectCurrent),
    },
    transactions: {
      query: query => {
        const matches = core.transactions.compileQuery(
          query,
          core.transactions.selectQueryContext(state),
          Date.now()
        )
        return core.transactions.selectSorted(state).filter(matches)
      },
    },
  }
}
