import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyPatch } from '@/zerro-core/internal/domain/zenmoney/model/applyPatch'
import { compileSetBudget } from '@/zerro-core/internal/domain/zerro/budgets/commands'
import { compilePatchEnvelopeMeta } from '@/zerro-core/internal/domain/zerro/envelope-meta'
import {
  compileSetGoal,
  goalType,
} from '@/zerro-core/internal/domain/zerro/goals'
import {
  replayOutbox,
  undoOutbox,
} from '@/zerro-core/internal/operations/replication/outbox'
import { materializeTestInput } from '@/zerro-core/support/testing/commandTestData'
import {
  makeAccount,
  makeInstrument,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { makeAgentHarness } from './testing'
import { budgetTools } from './budgetTools'

afterEach(() => vi.useRealTimers())

function setup(duplicateNames = false) {
  let next = 0
  const ctx = {
    now: () => Date.parse('2026-07-02T12:00:00Z'),
    uuid: () => `budget-tool-${++next}`,
  }
  let data = makeStore({
    user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
    instrument: {
      1: makeInstrument({ id: 1, shortTitle: 'USD', rate: 1 }),
      2: makeInstrument({ id: 2, shortTitle: 'EUR', rate: 2 }),
    },
    account: {
      cash: makeAccount({
        id: 'cash',
        title: 'Cash',
        inBalance: true,
        balance: 300,
      }),
    },
    tag: {
      food: makeTag({ id: 'food', title: 'Food' }),
      cafe: makeTag({ id: 'cafe', title: 'Café', parent: 'food' }),
      reserve: makeTag({ id: 'reserve', title: 'Savings' }),
      ...(duplicateNames && {
        second: makeTag({ id: 'second', title: 'Café', parent: 'reserve' }),
      }),
    },
    transaction: {
      buy: makeTransaction({
        id: 'buy',
        date: '2026-07-01',
        incomeAccount: 'cash',
        outcomeAccount: 'cash',
        outcome: 25,
        tag: ['cafe'],
      }),
    },
  })
  for (const compiled of [
    () =>
      compileSetBudget(
        data,
        [
          { id: 'tag#food', month: '2026-07', value: 100 },
          { id: 'tag#reserve', month: '2026-08', value: 40 },
        ],
        ctx
      ),
    () =>
      compileSetGoal(
        data,
        '2026-07',
        'tag#reserve',
        { type: goalType.TARGET_BALANCE, amount: 2000, end: '2027-04-01' },
        ctx
      ),
    () =>
      compilePatchEnvelopeMeta(
        data,
        { id: 'tag#reserve', currency: 'EUR' },
        ctx
      ),
  ])
    data = applyPatch(data, materializeTestInput(data, compiled(), ctx.now()))
  const host = makeAgentHarness(data, ctx.now())
  const { callTool } = host.registry(budgetTools)
  function preview(assignments: object[], month = 'current') {
    const args = { assignments, month }
    const output = callTool('preview_budget_assignments', args)
    expect(output).toMatchObject({ ok: true, status: 'read-only' })
    if (!output.ok) throw new Error(output.error.message)
    const { planToken, ...comparison } = output.result as {
      planToken: string
      before: object
      after: object
      envelopes: object[]
    }
    return {
      comparison,
      stage: () => callTool('stage_budget_assignments', { ...args, planToken }),
    }
  }
  return { host, callTool, preview, base: data }
}
const set = (envelope: string, amount: number, currency = 'USD') => ({
  action: 'set',
  envelope,
  amount,
  currency,
})

describe('budget tools', () => {
  it('answers a fresh nested-overspending question from a live snapshot and the guide', () => {
    const { host, callTool } = setup()
    expect(callTool('get_envelope', { envelope: 'café' })).toMatchObject({
      result: {
        id: 'tag#cafe',
        parentId: 'tag#food',
        items: [
          {
            month: '2026-07',
            currency: 'USD',
            own: { available: -25, assigned: 0 },
            guideTopic: 'nested-overspending',
            transactionQueries: {
              own: {
                clauses: [
                  {
                    kind: 'activity',
                    envelopeIds: ['tag#cafe'],
                    mode: 'envelope',
                    scope: 'self',
                  },
                  { kind: 'date', from: '2026-07-01', to: '2026-07-31' },
                ],
              },
            },
          },
        ],
      },
    })
    expect(callTool('get_envelope', { envelope: 'tag#food' })).toMatchObject({
      result: {
        items: [
          {
            tree: { available: 75, assigned: 100 },
            own: { available: 75, activity: 0 },
          },
        ],
      },
    })
    expect(
      callTool('get_budget_guide', { topic: 'nested-overspending' })
    ).toMatchObject({
      result: { explanation: expect.stringContaining('parent') },
    })
    const month = { month: 'current', limit: 1 }
    const first = callTool('get_budget_month', month)
    const last = callTool('get_budget_month', { ...month, offset: 3 })
    for (const page of [first, last])
      expect(page).toMatchObject({
        result: {
          month: '2026-07',
          overspending: 0,
          assignedInFuture: 80,
          toBeAssigned: 145,
        },
      })
    expect(first).toMatchObject({ result: { envelopes: { nextOffset: 1 } } })
    expect(last).toMatchObject({ result: { envelopes: { nextOffset: null } } })
    expect(callTool('get_budget_month', { month: '2028-05' })).toMatchObject({
      error: { code: 'invalid_input', details: { lastMonth: '2026-09' } },
    })
    expect(
      callTool('get_budget_months', { from: 'current', to: 'next' })
    ).toMatchObject({ result: { total: 2 } })
    expect(callTool('get_budget_goals', { month: 'next' })).toMatchObject({
      result: {
        month: '2026-08',
        items: [{ currency: 'EUR', deadline: '2027-04-01' }],
      },
    })
    expect(host.commands).toHaveLength(0)
  })

  it('compares independent plans, applies child totals first and stages exactly one undoable change', () => {
    const { host, callTool, preview, base } = setup()
    const option = preview([
      set('Food', 150),
      set('Café', 50),
      set('Savings', 20, 'EUR'),
    ])
    preview([set('Food', 175)])
    expect(host.commands).toHaveLength(0)
    expect(option.stage()).toMatchObject({
      status: 'staged',
      result: option.comparison,
    })
    expect(host.commands).toHaveLength(1)
    expect(host.commands[0].label).toMatchObject({
      origin: 'agent',
      verb: 'budget-set',
    })
    expect(callTool('get_envelope', { envelope: 'Food' })).toMatchObject({
      result: { items: [{ own: { assigned: 100 }, tree: { assigned: 150 } }] },
    })
    expect(callTool('get_envelope', { envelope: 'Savings' })).toMatchObject({
      result: {
        items: [
          {
            tree: { assigned: 20 },
            display: { currency: 'USD', assigned: 40 },
          },
        ],
      },
    })
    expect(option.stage()).toMatchObject({ error: { code: 'no_change' } })
    expect(replayOutbox(base, undoOutbox(host.commands, []).outbox)).toEqual(
      base
    )
  })

  it('previews a next-month April savings goal without changing the goal or staging a shortfall', () => {
    const { host, preview, callTool } = setup()
    const goal = callTool('get_budget_goals', { month: 'next' })
    expect(goal).toMatchObject({
      result: {
        month: '2026-08',
        items: [
          {
            envelopeId: 'tag#reserve',
            currency: 'EUR',
            amount: 2000,
            deadline: '2027-04-01',
            needNow: 182.22,
          },
        ],
      },
    })
    const full = preview([set('Savings', 222.22, 'EUR')], 'next')
    expect(full.comparison).toMatchObject({
      before: { toBeAssigned: 145 },
      after: { toBeAssigned: -219.44 },
      envelopes: [{ id: 'tag#reserve', after: { goalNeed: 0 } }],
    })
    const flexible = preview([set('Savings', 100, 'EUR')], 'next')
    expect(flexible.comparison).toMatchObject({
      after: { toBeAssigned: 25 },
      envelopes: [{ id: 'tag#reserve', after: { goalNeed: 122.22 } }],
    })
    expect(host.commands).toHaveLength(0)
    expect(callTool('get_budget_goals', { month: 'next' })).toEqual(goal)
  })

  it('reports native and display balances for debt repayments in different currencies', () => {
    const { host } = setup()
    const { data } = host
    const accounts = {
      ...data.account,
      debt: makeAccount({ id: 'debt', type: 'debt' }),
      euro: makeAccount({ id: 'euro', instrument: 2 }),
    }
    const debts = {
      lend: makeTransaction({
        id: 'lend',
        date: '2026-07-01',
        income: 50,
        outcome: 50,
        incomeAccount: 'debt',
        outcomeAccount: 'cash',
        payee: 'Ali',
      }),
      repay: makeTransaction({
        id: 'repay',
        date: '2026-07-02',
        income: 20,
        outcome: 20,
        incomeInstrument: 2,
        outcomeInstrument: 2,
        incomeAccount: 'euro',
        outcomeAccount: 'debt',
        payee: 'Ali',
      }),
    }
    const fixture = makeAgentHarness({
      ...data,
      account: accounts,
      transaction: { ...data.transaction, ...debts },
    })
    const { callTool } = fixture.registry(budgetTools)
    expect(callTool('get_debtors', {})).toMatchObject({
      result: {
        month: '2026-07',
        displayCurrency: 'USD',
        items: [
          { name: 'Ali', balances: { USD: 50, EUR: -20 }, displayBalance: 10 },
        ],
      },
    })
    expect(fixture.commands).toHaveLength(0)
  })

  it('rejects a changed funding decision and every invalid batch without staging any of it', () => {
    const { host, callTool, preview } = setup()
    const first = preview([set('Food', 150)])
    expect(preview([set('Savings', 10, 'EUR')]).stage()).toMatchObject({
      ok: true,
    })
    expect(first.stage()).toMatchObject({
      error: { code: 'stale', details: { before: { toBeAssigned: 125 } } },
    })
    expect(
      callTool('preview_budget_assignments', {
        month: 'current',
        assignments: [set('Food', 200), set('tag#food', 60)],
      })
    ).toMatchObject({ error: { code: 'invalid_input' } })
    expect(
      callTool('preview_budget_assignments', {
        month: 'current',
        assignments: [set('Food', 200), set('Other', 60)],
      })
    ).toMatchObject({ error: { code: 'not_found' } })
    expect(host.commands).toHaveLength(1)
  })

  it('exposes a parent deficit even when its tree has a positive balance', () => {
    const { callTool, preview } = setup()
    expect(preview([set('Food', 35), set('Café', 55)]).stage()).toMatchObject({
      ok: true,
    })
    expect(callTool('get_envelope', { envelope: 'Food' })).toMatchObject({
      result: {
        items: [
          {
            own: { available: -20 },
            tree: { available: 10 },
            guideTopic: 'nested-overspending',
          },
        ],
      },
    })
    expect(callTool('get_budget_month', {})).toMatchObject({
      result: { overspending: -20 },
    })
  })

  it('returns disambiguating parents and reports a missing exchange quote without overwriting native amounts', () => {
    const { callTool, host } = setup(true)
    expect(callTool('get_envelope', { envelope: 'Café' })).toMatchObject({
      error: {
        code: 'ambiguous',
        details: {
          candidates: expect.arrayContaining([
            expect.objectContaining({ parentName: 'Food' }),
            expect.objectContaining({ parentName: 'Savings' }),
          ]),
        },
      },
    })
    expect(
      callTool('get_envelope', { envelope: 'tag#food', currency: 'N/A' })
    ).toMatchObject({
      result: {
        items: [{ own: { available: 75 }, display: { available: null } }],
      },
      warnings: [expect.stringContaining('N/A')],
    })
    expect(
      callTool('preview_budget_assignments', {
        month: 'current',
        currency: 'N/A',
        assignments: [set('Food', 200)],
      })
    ).toMatchObject({ error: { code: 'blocked' } })
    expect(callTool('get_budget_guide', {})).toMatchObject({
      result: {
        topics: expect.arrayContaining([
          expect.objectContaining({
            question: 'Which balances carry into the next month?',
          }),
        ]),
      },
    })
    expect(host.commands).toHaveLength(0)
  })

  it('distinguishes clearing a parent from setting its displayed total to zero', () => {
    const { callTool, preview } = setup()
    expect(preview([set('Food', 150), set('Café', 50)]).stage()).toMatchObject({
      ok: true,
    })
    expect(
      preview([{ action: 'clear', envelope: 'Food' }]).stage()
    ).toMatchObject({ ok: true })
    expect(callTool('get_envelope', { envelope: 'Food' })).toMatchObject({
      result: { items: [{ own: { assigned: 0 }, tree: { assigned: 50 } }] },
    })
    expect(preview([set('Food', 0)]).stage()).toMatchObject({ ok: true })
    expect(callTool('get_envelope', { envelope: 'Food' })).toMatchObject({
      result: { items: [{ own: { assigned: -50 }, tree: { assigned: 0 } }] },
    })
  })
})
