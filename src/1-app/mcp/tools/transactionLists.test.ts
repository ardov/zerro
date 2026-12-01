import { afterEach, expect, it, vi } from 'vitest'
import {
  makeAccount,
  makeTag,
  makeTransaction,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { setCurrency } from '@/store/displayCurrency'
import { makeAgentHarness } from './testing'
import {
  makeTripStore,
  tripQuery,
} from '@/zerro-core/support/testing/tripTransactions'
import { transactionListTools } from './transactionLists'

function fixture(plnRate = 0.25) {
  const data = makeTripStore(plnRate)
  const fixture = makeAgentHarness(data, Date.UTC(2026, 2, 20))
  return { ...fixture.registry(transactionListTools), fixture }
}
const query = tripQuery
afterEach(() => vi.useRealTimers())

it('pages the matched operations while opening and totaling the whole trip', () => {
  const api = fixture()
  const result = api.callTool('search_transactions', {
    query,
    currency: 'USD',
    offset: 2,
    limit: 1,
  })
  expect(result).toMatchObject({
    ok: true,
    result: {
      total: 4,
      items: [expect.anything()],
      nextOffset: 3,
      totals: {
        currency: 'USD',
        count: 4,
        converted: true,
        grossSpending: 220,
        identifiedRefunds: 20,
        netSpending: 200,
        signedCashFlow: -200,
      },
    },
  })
  if (!result.ok) throw new Error(result.error.message)
  const resolved = (result.result as { query: unknown }).query
  expect(
    api.callTool('open_transaction_list', { query: resolved, title: 'Poland' })
  ).toMatchObject({
    ok: true,
    status: 'displayed',
    result: { totals: { netSpending: 200, count: 4 } },
  })
  // The list shows the query as searched; the title names the list only.
  expect(api.fixture.lists).toEqual([
    { query: resolved, title: 'Poland', currency: undefined },
  ])
  expect(api.fixture.commands).toHaveLength(0)
})
it('reopens the filter and currency in the same session, including disjoint periods', () => {
  const api = fixture()
  const found = api.callTool('search_transactions', {
    query: {
      clauses: [
        {
          kind: 'activity',
          scope: 'self',
          mode: 'outcome',
          envelopeIds: ['Poland'],
          month: '2026-01',
        },
        { kind: 'date', from: '2026-03-01', to: '2026-03-31' },
      ],
    },
    currency: 'USD',
  })
  if (!found.ok) throw new Error(found.error.message)
  const { queryRef, query } = found.result as {
    queryRef: string
    query: unknown
  }
  expect(found.result).toMatchObject({ total: 0 })
  expect(
    api.callTool('open_transaction_list', { query: queryRef })
  ).toMatchObject({
    ok: true,
    result: { query, totals: { count: 0, currency: 'USD' } },
  })
  expect(api.fixture.lists).toEqual([{ query, currency: 'USD' }])
  expect(api.callTool('open_transaction_list', { query })).toMatchObject({
    ok: true,
    result: { totals: { count: 0 } },
  })
  expect(
    fixture().callTool('open_transaction_list', { query: queryRef })
  ).toMatchObject({ error: { code: 'stale' } })
})

it.each(['search_transactions', 'report_transaction_activity'])(
  'keeps the original result currency when reopening %s after a preference change',
  name => {
    const api = fixture()
    const args =
      name === 'search_transactions'
        ? { query }
        : { query, groupBy: 'category' }
    const found = api.callTool(name, args)
    if (!found.ok) throw new Error(found.error.message)
    const { queryRef } = found.result as { queryRef: string }
    api.fixture.store.dispatch(setCurrency('PLN'))
    expect(
      api.callTool('open_transaction_list', { query: queryRef })
    ).toMatchObject({
      result: { totals: { currency: 'USD', netSpending: 200 } },
    })
    expect(api.fixture.lists.at(-1)).toMatchObject({ currency: 'USD' })
    expect(
      api.callTool('open_transaction_list', {
        query: queryRef,
        currency: 'PLN',
      })
    ).toMatchObject({
      result: { totals: { currency: 'PLN', netSpending: 800 } },
    })
  }
)

it('reports a missing FX rate without counting the affected amount as zero', () => {
  expect(
    fixture(0).callTool('search_transactions', { query, currency: 'USD' })
  ).toMatchObject({
    ok: true,
    result: {
      totals: {
        netSpending: null,
        conversionGaps: [expect.stringContaining('PLN')],
      },
    },
  })
})
it('returns empty and invalid queries as different outcomes', () => {
  const api = fixture()
  expect(
    api.callTool('open_transaction_list', {
      query: {
        clauses: [
          { kind: 'expression', rule: { kind: 'ids', ids: ['missing'] } },
        ],
      },
    })
  ).toMatchObject({ ok: true, result: { totals: { count: 0 } } })
  expect(
    api.callTool('search_transactions', {
      query: { clauses: [{ kind: 'script', source: 'noop' }] },
    })
  ).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
})

it('accepts an explicit empty set of transaction IDs', () => {
  expect(
    fixture().callTool('search_transactions', {
      query: {
        clauses: [{ kind: 'expression', rule: { kind: 'ids', ids: [] } }],
      },
    })
  ).toMatchObject({ ok: true, result: { total: 0 } })
})

it('publishes the one-clause-per-kind rule and accepts alternatives in one account clause', () => {
  const api = fixture()
  const schema = api
    .listTools()
    .find(tool => tool.name === 'search_transactions')!.inputSchema
  const query = schema.properties?.query
  const clauses =
    typeof query === 'object' ? query.properties?.clauses : undefined
  const ref = typeof clauses === 'object' ? clauses.$ref : undefined
  expect(ref ? schema.$defs?.[ref.split('/').pop()!] : clauses).toMatchObject({
    description: expect.stringContaining('both IDs in one account clause'),
    allOf: expect.arrayContaining([
      {
        contains: { properties: { kind: { const: 'account' } } },
        minContains: 0,
        maxContains: 1,
      },
    ]),
  })
  expect(
    api.callTool('search_transactions', {
      query: { clauses: [{ kind: 'account', ids: ['cash', 'card'] }] },
    })
  ).toMatchObject({ ok: true })
})

it('rejects an unordered date range and a repeated top-level filter kind', () => {
  const api = fixture()
  for (const clauses of [
    [{ kind: 'date', from: '2026-02-01', to: '2026-01-01' }],
    [
      { kind: 'viewed', value: true },
      { kind: 'viewed', value: false },
    ],
  ])
    expect(
      api.callTool('search_transactions', { query: { clauses } })
    ).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
})

it('refines the trip by exclusion and keeps all-match spending totals for the report', () => {
  const refined = {
    clauses: [
      {
        kind: 'expression',
        rule: {
          kind: 'all',
          rules: [
            tripQuery.clauses[0].rule,
            { kind: 'not', rule: { kind: 'ids', ids: ['food'] } },
          ],
        },
      },
    ],
  }
  expect(
    fixture().callTool('report_transaction_activity', {
      query: refined,
      groupBy: 'category',
      currency: 'USD',
      limit: 1,
    })
  ).toMatchObject({
    ok: true,
    result: {
      total: 2,
      nextOffset: 1,
      totals: {
        count: 3,
        grossSpending: 180,
        identifiedRefunds: 20,
        netSpending: 160,
      },
      items: [expect.objectContaining({ netSpending: expect.any(Number) })],
    },
  })
})

it('keeps native single-currency views and honors a requested display currency', () => {
  const api = fixture()
  const query = {
    clauses: [{ kind: 'expression', rule: { kind: 'ids', ids: ['hotel'] } }],
  }
  expect(api.callTool('open_transaction_list', { query })).toMatchObject({
    result: {
      totals: { currency: 'PLN', signedCashFlow: -320, converted: false },
    },
  })
  expect(
    api.callTool('open_transaction_list', { query, currency: 'USD' })
  ).toMatchObject({
    result: {
      totals: { currency: 'USD', signedCashFlow: -80, converted: true },
    },
  })
})

it('uses budget routing for own versus child categories, external accounts and debtors', () => {
  const data = makeTripStore()
  data.tag.child = makeTag({ id: 'child', title: 'Transit', parent: 'trip' })
  data.account.savings = makeAccount({
    id: 'savings',
    title: 'Savings',
    inBalance: false,
  })
  data.transaction.child = makeTransaction({
    id: 'child',
    outcome: 10,
    tag: ['child'],
  })
  data.transaction.save = makeTransaction({
    id: 'save',
    outcome: 60,
    income: 60,
    outcomeAccount: 'card',
    incomeAccount: 'savings',
  })
  data.transaction.loan = makeTransaction({
    id: 'loan',
    outcome: 30,
    income: 30,
    outcomeAccount: 'card',
    incomeAccount: 'debts',
    payee: 'Alex',
  })
  const api = makeAgentHarness(data, Date.UTC(2026, 1, 15)).registry(
    transactionListTools
  )
  const activity = (envelope: string, scope: 'self' | 'tree') => {
    const found = api.callTool('search_transactions', {
      query: {
        clauses: [
          {
            kind: 'activity',
            envelopeIds: [envelope],
            mode: 'outcome',
            scope,
            month: '2026-01',
          },
        ],
      },
    })
    if (!found.ok) throw new Error(found.error.message)
    return (found.result as { items: { id: string }[] }).items
      .map(row => row.id)
      .sort()
  }
  expect(activity('Poland', 'self')).toEqual(['train'])
  expect(activity('Poland', 'tree')).toEqual(['child', 'train'])
  expect(activity('Savings', 'self')).toEqual(['save'])
  expect(activity('Alex', 'self')).toEqual(['loan'])
})
