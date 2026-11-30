import type { TISODate, TISOMonth } from '@/6-shared/types'
import { parseDate, toISODate } from '@/6-shared/helpers/date'
import type { core } from '@/zerro-core/redux'
import type {
  TTransactionQueryInput,
  TTransactionRuleInput,
  TTransactionLeafInput,
} from './querySchema'
import type { ReplicaView } from './replicaView'
import { createReferences } from './references'

type TTransactionExpression = core.transactions.TTransactionExpression
type TTransactionFilterClause = core.transactions.TTransactionFilterClause
type TTransactionQuery = core.transactions.TTransactionQuery
type TEnvelopeId = core.envelopes.TEnvelopeId

export { transactionQuerySchema as listQuerySchema } from './querySchema'

type Leaf = Exclude<
  TTransactionExpression,
  { kind: 'all' | 'any' | 'ids' | 'not' | 'spending' }
>

/** Replace names in a parsed query with the IDs they unambiguously identify. */
export function resolveListQuery(
  input: TTransactionQueryInput,
  view: ReplicaView
): TTransactionQuery {
  const refs = createReferences(view)

  function leaf(part: TTransactionLeafInput): Leaf {
    switch (part.kind) {
      case 'tag':
        return { ...part, ids: part.ids.map(refs.tag) }
      case 'merchant':
        return {
          ...part,
          ids: part.ids.map(id => (id === null ? id : refs.merchant(id).id)),
        }
      case 'account':
        return { ...part, ids: part.ids.map(id => refs.account(id).id) }
      case 'debtor':
        return { ...part, ids: part.ids.map(id => refs.debtor(id).id) }
      case 'activity':
        return {
          ...part,
          envelopeIds: part.envelopeIds.map(
            id => refs.envelope(id).id as TEnvelopeId
          ),
          month: part.month as TISOMonth | undefined,
        }
      case 'date':
        return {
          ...part,
          from: part.from as TISODate | undefined,
          to: part.to as TISODate | undefined,
        }
      default:
        return part
    }
  }
  function rule(part: TTransactionRuleInput): TTransactionExpression {
    switch (part.kind) {
      case 'all':
      case 'any':
        return { ...part, rules: part.rules.map(rule) }
      case 'not':
        return { ...part, rule: rule(part.rule) }
      case 'spending':
        return {
          ...part,
          expenses: rule(part.expenses),
          refunds: part.refunds && rule(part.refunds),
        }
      case 'ids':
        return part
      default:
        return leaf(part)
    }
  }
  return monthAsDate(
    input.clauses.map((item): TTransactionFilterClause => {
      if (item.kind === 'expression') return { ...item, rule: rule(item.rule) }
      if (item.kind === 'deleted') return item
      return leaf(item)
    })
  )
}

/** A list shows a budget month as its date chip, the way the app opens one.
 * The month narrows any date range already given, so the matches stay the
 * same and the list shows exactly what the search returned. */
function monthAsDate(clauses: TTransactionFilterClause[]): TTransactionQuery {
  const activity = clauses.find(clause => clause.kind === 'activity')
  if (!activity?.month) return { clauses }
  const { month, ...envelope } = activity
  const start = parseDate(month)
  const first = toISODate(start)
  const last = toISODate(new Date(start.getFullYear(), start.getMonth() + 1, 0))
  const date = clauses.find(clause => clause.kind === 'date')
  const range = {
    kind: 'date' as const,
    from: date?.from && date.from > first ? date.from : first,
    to: date?.to && date.to < last ? date.to : last,
  }
  // Disjoint periods still have two valid predicates. Keep both for reopening.
  if (range.from > range.to) return { clauses }
  return {
    clauses: [
      ...clauses
        .filter(clause => clause !== date)
        .map(clause => (clause === activity ? envelope : clause)),
      range,
    ],
  }
}
