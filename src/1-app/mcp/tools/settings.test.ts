import { afterEach, expect, it, vi } from 'vitest'
import { core } from '@/zerro-core/redux'
import { syncStarted, syncStatusChanged } from '@/store/sync'
import { makeTripStore } from '@/zerro-core/support/testing/tripTransactions'
import { makeAccount } from '@/zerro-core/support/testing/zenmoneyTestData'
import { returnToCurrent, selectHistoryPoint } from '@/store/history'
import { createAgentRegistry } from './index'
import { makeAgentHarness } from './testing'

afterEach(() => vi.useRealTimers())
const categoryId = 'c3adc3c4-99f9-42eb-8524-decb7a61fd55'
function setup() {
  const data = makeTripStore()
  data.account.loan = makeAccount({ id: 'loan', title: 'Loan', type: 'loan' })
  const host = makeAgentHarness(data, '2026-03-12T12:00:00Z')
  const call = createAgentRegistry(host.store).callTool
  const edit = (changes: object, envelope = 'tag#trip') =>
    call('edit_envelope', { envelope, changes })
  const goal = (goal: object | null) =>
    call('set_budget_goal', { envelope: 'tag#trip', month: 'current', goal })
  return { host, call, edit, goal }
}
function staged(
  reply: ReturnType<ReturnType<typeof createAgentRegistry>['callTool']>
) {
  expect(reply).toMatchObject({
    ok: true,
    status: 'staged',
    undoToken: expect.any(String),
  })
  if (!reply.ok || !reply.undoToken) throw Error('Expected undo token')
  return reply.undoToken
}

it('uses account form controls and changes linked balances in one undoable command', () => {
  const { call, host } = setup()
  const before = host.data.account.card
  const undoToken = staged(
    call('edit_account', {
      account: 'card',
      changes: { name: 'Spending', currentBalance: before.balance + 20 },
    })
  )
  expect(host.data.account.card).toMatchObject({
    title: 'Spending',
    balance: before.balance + 20,
    startBalance: before.startBalance + 20,
  })
  expect(call('get_accounts', { includeSettings: true })).toMatchObject({
    result: {
      items: expect.arrayContaining([
        expect.objectContaining({
          id: 'card',
          settings: expect.objectContaining({
            openingBalance: before.startBalance + 20,
          }),
        }),
      ]),
    },
  })
  for (const changes of [
    { savings: true },
    { openingBalance: 3 },
    { creditLimit: 5 },
    { type: 'cash' },
    { syncID: ['private'] },
  ])
    expect(call('edit_account', { account: 'loan', changes })).toMatchObject({
      error: { code: 'invalid_input' },
    })
  expect(
    call('edit_account', {
      account: 'card',
      changes: { currency: { from: 'EUR', to: 'PLN' } },
    })
  ).toMatchObject({ error: { code: 'stale' } })
  expect(call('undo_agent_change', { undoToken })).toMatchObject({
    status: 'undone',
  })
  expect(host.data.account.card).toEqual(before)
})

it('creates categories once and applies allowed envelope, appearance and category fields atomically', () => {
  const { call, host, edit } = setup()
  const create = { requestId: categoryId, name: 'Travel' }
  staged(call('create_category', create))
  expect(call('create_category', create)).toMatchObject({
    error: { code: 'no_change', details: { categoryId } },
  })
  const envelope = 'tag#' + categoryId
  const undoToken = staged(
    edit(
      {
        name: 'Trips',
        color: '#336699',
        icon: 'Groceries',
        comment: 'weekends',
        keepIncome: true,
        visibility: 'hidden',
        showIncome: true,
        archive: 'archive',
      },
      envelope
    )
  )
  expect(host.data.tag[categoryId]).toMatchObject({
    title: 'Trips',
    icon: '1001_bunch_ingredients',
    showIncome: true,
    archive: true,
  })
  expect(call('get_envelope', { envelope })).toMatchObject({
    result: {
      settings: {
        comment: 'weekends',
        keepIncome: true,
        visibility: 'hidden',
        archived: true,
      },
    },
  })
  for (const changes of [
    { carryNegatives: true, name: 'Rejected' },
    { currency: 'XXX' },
  ])
    expect(edit(changes, envelope)).toMatchObject({
      error: { code: 'invalid_input' },
    })
  for (const changes of [
    { name: 'Oops' },
    { showOutcome: true },
    { color: '#112233' },
  ])
    expect(edit(changes, 'tag#null')).toMatchObject({
      error: { code: 'invalid_input' },
    })
  expect(host.commands).toHaveLength(2)
  expect(call('undo_agent_change', { undoToken })).toMatchObject({
    status: 'undone',
  })
  expect(host.data.tag[categoryId]).toMatchObject({
    title: 'Travel',
    icon: null,
    archive: false,
  })
})

it('creates, changes and stops a goal with the same effective dates and units as the form', () => {
  const { call, goal, host } = setup()
  staged(goal({ type: 'targetBalance', amount: 250, deadlineMonth: '2026-08' }))
  expect(goal({ deadlineMonth: '2026-02' })).toMatchObject({
    error: { code: 'invalid_input' },
  })
  staged(goal({ amount: 300 }))
  const read = () => call('get_envelope', { envelope: 'tag#trip' })
  expect(read()).toMatchObject({
    result: {
      items: [
        {
          goal: { type: 'targetBalance', amount: 300, deadline: '2026-08-01' },
        },
      ],
    },
  })
  expect(goal({ type: 'incomePercent', amount: 15 })).toMatchObject({
    error: { code: 'invalid_input' },
  })
  const changed = goal({ type: 'incomePercent', percent: 7.1 })
  staged(changed)
  expect(changed).toMatchObject({
    result: {
      goal: { type: 'incomePercent', percent: 7.1 },
      amountUnit: 'percent',
    },
  })
  const target = { type: 'incomePercent', percent: 7.1, amountUnit: 'percent' }
  expect(read()).toMatchObject({ result: { items: [{ goal: target }] } })
  const goals = call('get_budget_goals', {})
  expect(goals).toMatchObject({
    result: {
      items: expect.arrayContaining([expect.objectContaining(target)]),
    },
  })
  expect(call('get_budget_month', {})).toMatchObject({
    result: {
      envelopes: {
        items: expect.arrayContaining([
          expect.objectContaining({
            id: 'tag#trip',
            goal: expect.objectContaining(target),
          }),
        ]),
      },
    },
  })
  if (!changed.ok) throw new Error(changed.error.message)
  const returnedGoal = (
    changed.result as { goal: { type: string; percent: number } }
  ).goal
  expect(goal(returnedGoal)).toMatchObject({ error: { code: 'no_change' } })
  const undoToken = staged(goal(null))
  expect(read()).toMatchObject({ result: { items: [{ goal: null }] } })
  expect(call('undo_agent_change', { undoToken })).toMatchObject({
    status: 'undone',
  })
  expect(host.commands).toHaveLength(3)
})

it('targets only the specified unsent command from this session and leaves later edits alone', async () => {
  const { call, host, edit } = setup()
  const undo = (undoToken: string) => call('undo_agent_change', { undoToken })
  const first = staged(edit({ comment: 'first' }))
  const second = staged(call('create_merchant', { name: 'Corner Shop' }))
  expect(call('create_merchant', { name: 'Corner-shop' })).toMatchObject({
    error: { code: 'no_change' },
  })
  expect(undo(first)).toMatchObject({ error: { code: 'stale' } })
  expect(
    createAgentRegistry(host.store).callTool('undo_agent_change', {
      undoToken: second,
    })
  ).toMatchObject({ error: { code: 'stale' } })
  await host.store.dispatch(selectHistoryPoint({ kind: 'local', index: 0 }))
  expect(undo(second)).toMatchObject({ error: { code: 'blocked' } })
  host.store.dispatch(returnToCurrent())
  host.store.dispatch(syncStarted())
  expect(undo(second)).toMatchObject({ error: { code: 'blocked' } })
  host.store.dispatch(syncStatusChanged({ status: { kind: 'idle' } }))
  expect(undo(second)).toMatchObject({ status: 'undone' })
  expect(undo(second)).toMatchObject({ error: { code: 'stale' } })
  host.store.dispatch(core.accounts.update('card', { title: 'Human edit' }))
  expect(undo(first)).toMatchObject({ error: { code: 'stale' } })
  expect(host.data.account.card.title).toBe('Human edit')
  expect(host.commands).toHaveLength(2)
})
