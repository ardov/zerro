import { z } from 'zod'
import { core } from '@/zerro-core/redux'
import { listQuerySchema, resolveListQuery } from './listQuery'
import { defineTool, paginate, ToolError, type ToolContext } from './registry'

type TEntry = core.transactions.TEntry
type TGroup = core.transactions.TGroup

const paging = {
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(100).default(30),
}
const currency = z
  .string()
  .trim()
  .min(1)
  .max(12)
  .optional()
  .describe(
    'Currency for every total. Omit it to keep a single-currency list in its own currency.'
  )
const queryArgs = { query: listQuerySchema, currency }

function evaluate(
  cx: ToolContext,
  query: core.transactions.TTransactionQuery,
  requested?: string
) {
  const { data } = cx.view
  const isKnownCurrency = (code: string) =>
    Object.values(data.instrument).some(
      instrument => instrument.shortTitle === code
    )
  if (requested && !isKnownCurrency(requested))
    throw new ToolError('not_found', 'Unknown display currency.')
  // The list's summary uses the same context, so both show the same totals.
  const gaps = new Set<string>()
  const sum = core.transactions.summarize(
    cx.view.transactions.query(query),
    requested ?? cx.displayCurrency,
    {
      ...cx.summaryContext,
      rate: (from, to, day) => {
        const rate = cx.summaryContext.rate(from, to, day)
        if (!Number.isFinite(rate)) gaps.add(`${from} → ${to} (${day})`)
        return rate
      },
    },
    {
      pinCurrency: !!requested,
      spending: core.transactions.isSpendingQuery(query),
    }
  )
  // A partial total would understate the cost, so any gap voids the totals.
  const amount = (value: number) => (sum.unvalued ? null : value)
  const spending = (entries: readonly TEntry[]) => {
    const totals = core.transactions.getCashTotals(entries)
    return {
      signedCashFlow: amount(totals.cashFlow),
      ...(sum.spending && {
        grossSpending: amount(totals.gross),
        identifiedRefunds: amount(totals.refunds),
        netSpending: amount(totals.net),
      }),
    }
  }
  const totals = {
    count: sum.count,
    currency: sum.currency,
    converted: sum.converted,
    flows: sum.flows.map(f => ({ ...f, value: amount(f.value) })),
    ...spending(sum.entries),
    conversionGaps: [...gaps],
  }
  return {
    sum,
    totals,
    spending,
    // A native row can have an unknown instrument. Only a known currency
    // can be pinned for a later conversion.
    rememberList: () =>
      cx.rememberList({
        query,
        currency:
          requested ??
          (isKnownCurrency(sum.currency) ? sum.currency : undefined),
      }),
    warnings: gaps.size
      ? ['Some exchange rates are unavailable. Affected totals are null.']
      : [],
  }
}

function row(entry: TEntry, { view: { data } }: ToolContext) {
  const tr = entry.transaction
  return {
    id: tr.id,
    date: tr.date,
    viewed: core.transactions.isViewed(tr),
    flow: entry.flow,
    amount: entry.amount,
    currency: entry.currency,
    categoryIds: tr.tag ?? [],
    categories: (tr.tag ?? []).map(id => data.tag[id]?.title ?? id),
    merchant: tr.merchant
      ? (data.merchant[tr.merchant]?.title ?? tr.merchant)
      : tr.payee,
    incomeAccount: data.account[tr.incomeAccount ?? '']?.title ?? null,
    outcomeAccount: data.account[tr.outcomeAccount ?? '']?.title ?? null,
    comment: tr.comment ?? null,
  }
}

function groupName(
  group: TGroup,
  dimension: core.transactions.TDimension,
  { view: { data } }: ToolContext
): { id: string | null; name: string } {
  const { key } = group
  switch (dimension) {
    case 'category':
      return key === 'null'
        ? { id: null, name: '' }
        : { id: key, name: data.tag[key]?.title ?? key }
    case 'place':
      if (key.startsWith('m:')) {
        const id = key.slice(2)
        return {
          id,
          name: data.merchant[id]?.title ?? group.sample.payee ?? '',
        }
      }
      return { id: null, name: key ? (group.sample.payee ?? '') : '' }
    case 'account':
      return key
        ? { id: key, name: data.account[key]?.title ?? key }
        : { id: null, name: '' }
    case 'currency':
      return { id: key, name: key }
  }
}

const search = defineTool(
  'search_transactions',
  'Search by the conditions the person gave. Without a stated date range, search all dates, including advance payments. For trip costs, verify each named extra purchase and refund; use spending with their IDs. Totals cover all matches. When asked to open the list, call open_transaction_list with queryRef even for zero matches.',
  'read-only',
  z.strictObject({ ...queryArgs, ...paging }),
  (input, cx) => {
    const query = resolveListQuery(input.query, cx.view)
    const { sum, totals, rememberList, warnings } = evaluate(
      cx,
      query,
      input.currency
    )
    const page = paginate(sum.entries, input.offset, input.limit)
    return {
      result: {
        query,
        queryRef: rememberList(),
        totals,
        ...page,
        items: page.items.map(item => row(item, cx)),
      },
      warnings,
    }
  }
)

const report = defineTool(
  'report_transaction_activity',
  'Group matching operations by category, place (merchant or payee), account or currency, largest first. The signed movement excludes transfers. A spending expression identifies refunds. Totals cover every match.',
  'read-only',
  z.strictObject({
    ...queryArgs,
    ...paging,
    groupBy: z.enum(['category', 'place', 'account', 'currency']),
  }),
  (input, cx) => {
    const query = resolveListQuery(input.query, cx.view)
    const { sum, totals, spending, rememberList, warnings } = evaluate(
      cx,
      query,
      input.currency
    )
    const rows = core.transactions
      .getBreakdown(sum.entries, input.groupBy)
      .map(group => ({
        ...groupName(group, input.groupBy, cx),
        count: group.count,
        ...spending(group.entries),
      }))
    return {
      result: {
        query,
        queryRef: rememberList(),
        groupBy: input.groupBy,
        totals,
        ...paginate(rows, input.offset, input.limit),
      },
      warnings,
    }
  }
)

const entities = defineTool(
  'find_transaction_entities',
  'Find categories or merchants by partial name. Use id for transactions. Where envelopeId is present, use it to inspect or edit the corresponding budget envelope.',
  'read-only',
  z.strictObject({
    entity: z.enum(['category', 'merchant']),
    name: z.string().max(160),
    ...paging,
  }),
  (input, { view }) => {
    const { data } = view
    const envelopes = view.envelopes.getAll()
    const needle = input.name.toLowerCase()
    const rows = Object.values(
      input.entity === 'category' ? data.tag : data.merchant
    )
      .filter(r => r.title.toLowerCase().includes(needle))
      .map(r => {
        const id = core.envelopes.envId.get(
          input.entity === 'category'
            ? core.envelopes.EnvType.Tag
            : core.envelopes.EnvType.Merchant,
          r.id
        )
        return {
          id: r.id,
          name: r.title,
          ...(envelopes[id] && { envelopeId: id }),
        }
      })
    return { result: paginate(rows, input.offset, input.limit) }
  }
)

const open = defineTool(
  'open_transaction_list',
  'Open a modal list of all operations matching the query over the current screen. To show a previous search or report, pass its queryRef string as query. The 16 most recent references in this session retain the filter and currency. Opening uses current data.',
  'displayed',
  z.strictObject({
    query: z.union([
      z.string().min(1).describe('queryRef from a search or report.'),
      listQuerySchema,
    ]),
    currency,
    title: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe('Heading of the list.'),
  }),
  (input, cx) => {
    if (!cx.showList)
      throw new ToolError('blocked', 'List navigation is unavailable.')
    const list =
      typeof input.query === 'string'
        ? cx.recallList(input.query)
        : {
            query: resolveListQuery(input.query, cx.view),
            currency: input.currency,
          }
    const { query } = list
    const currency = input.currency ?? list.currency
    const { totals, warnings } = evaluate(cx, query, currency)
    cx.showList({ query, currency, title: input.title })
    return { result: { query, totals }, warnings }
  }
)

export const transactionListTools = [search, report, entities, open]
