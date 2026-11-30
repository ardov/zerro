import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeAgentHarness } from './testing'
import {
  makeAccount,
  makeInstrument,
  makeMerchant,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { replayOutbox, undoOutbox } from '@/zerro-core/replica'
import { transactionWriteTools } from './transactionWrites'

// Created transactions get predictable IDs: new-1, new-2…
const ids = vi.hoisted(() => ({ next: 1 }))
vi.mock('uuid', () => ({ v1: () => `new-${ids.next++}` }))
afterEach(() => vi.useRealTimers())

function fixture(
  extraAccounts: Record<string, ReturnType<typeof makeAccount>> = {}
) {
  ids.next = 1
  const data = makeStore({
    user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
    account: {
      card: makeAccount({ id: 'card', title: 'Card', instrument: 1 }),
      euros: makeAccount({ id: 'euros', title: 'Euros', instrument: 2 }),
      debt: makeAccount({ id: 'debt', title: 'Debt', type: 'debt' }),
      ...extraAccounts,
    },
    instrument: {
      1: makeInstrument({ id: 1, shortTitle: 'USD' }),
      2: makeInstrument({ id: 2, shortTitle: 'EUR' }),
    },
    tag: {
      groceries: makeTag({ id: 'groceries', title: 'Groceries' }),
      other: makeTag({ id: 'other', title: 'Groceries' }),
    },
    merchant: { shop: makeMerchant({ id: 'shop', title: 'Market' }) },
    transaction: {
      first: makeTransaction({
        id: 'first',
        incomeAccount: 'card',
        outcomeAccount: 'card',
        outcome: 25,
        opOutcome: 15,
        opOutcomeInstrument: 2,
        comment: 'old note',
      }),
      second: makeTransaction({
        id: 'second',
        incomeAccount: 'card',
        outcomeAccount: 'card',
        outcome: 8,
        comment: 'new note',
      }),
    },
  })
  const host = makeAgentHarness(data, '2026-11-01T13:00:00Z')
  const registry = host.registry(transactionWriteTools)
  return { host, call: registry.callTool, list: registry.listTools, data }
}

describe('agent transaction writes on the fixture replica', () => {
  it('keeps one transaction when the create response is lost and the caller reconnects', () => {
    const { call, host } = fixture()
    const requestId = 'c3adc3c4-99f9-42eb-8524-decb7a61fd55'
    const args = {
      requestId,
      date: '2026-11-01',
      entry: { kind: 'expense', account: 'Card', amount: 12 },
    }
    expect(call('create_transaction', args)).toMatchObject({
      result: { transactionId: requestId },
    })
    const fresh = host.registry(transactionWriteTools)
    for (const amount of [12, 50])
      expect(
        fresh.callTool('create_transaction', {
          ...args,
          entry: { ...args.entry, amount },
        })
      ).toMatchObject({
        error: {
          code: 'already_exists',
          details: { transactionId: requestId },
        },
      })
    expect(host.commands).toHaveLength(1)
    expect(host.data.transaction[requestId]).toMatchObject({ outcome: 12 })
  })

  it('requires an account ID when payment titles differ only by case or whitespace', () => {
    const { call, host } = fixture({
      other: makeAccount({ id: 'other', title: ' CARD ', instrument: 1 }),
    })
    const date = '2026-11-01'
    for (const entry of [
      { kind: 'expense', account: 'Card', amount: 12 },
      { kind: 'income', account: ' CARD ', amount: 12 },
      {
        kind: 'transfer',
        fromAccount: 'Card',
        toAccount: 'euros',
        sent: 12,
        received: 10,
      },
      {
        kind: 'transfer',
        fromAccount: 'euros',
        toAccount: 'Card',
        sent: 10,
        received: 12,
      },
    ])
      expect(call('create_transaction', { date, entry })).toMatchObject({
        error: {
          code: 'ambiguous',
          details: { candidates: [{ id: 'card' }, { id: 'other' }] },
        },
      })
    expect(host.commands).toHaveLength(0)
    expect(
      call('create_transaction', {
        date,
        entry: { kind: 'expense', account: 'other', amount: 12 },
      })
    ).toMatchObject({ status: 'staged' })
    expect(host.data.transaction['new-1'].outcomeAccount).toBe('other')
  })

  it('stages a created posting by resolved IDs and exposes its receipt', () => {
    const { host, call, data } = fixture()
    const entry = {
      kind: 'expense',
      account: 'Card',
      amount: 12,
      categories: ['tag#groceries'],
      merchant: 'market',
    }
    expect(
      call('create_transaction', { date: '2026-11-01', entry })
    ).toMatchObject({
      ok: true,
      status: 'staged',
      result: { transactionId: 'new-1', kind: 'expense', viewed: false },
    })
    expect(host.data.transaction['new-1']).toMatchObject({
      outcome: 12,
      income: 0,
      tag: ['groceries'],
      merchant: 'shop',
      payee: 'Market',
      date: '2026-11-01',
      viewed: false,
    })
    expect(host.commands[0].label).toMatchObject({
      verb: 'transaction-created',
      origin: 'agent',
    })
    expect(replayOutbox(data, undoOutbox(host.commands, []).outbox)).toEqual(
      data
    )
  })

  it('publishes the review default and keeps agent-created rows in Only new until reviewed', () => {
    const { host, call, list } = fixture()
    expect(
      list().find(tool => tool.name === 'create_transaction')
    ).toMatchObject({
      inputSchema: {
        properties: {
          viewed: {
            default: false,
            description: expect.stringContaining('New'),
          },
        },
      },
    })
    const incoming = { kind: 'income', account: 'card', amount: 10 }
    const day = '2026-11-01'
    call('create_transaction', { date: day, entry: incoming })
    expect(
      call('create_transaction', { date: day, entry: incoming, viewed: true })
    ).toMatchObject({
      result: { transactionId: 'new-2', viewed: true },
    })
    const newIds = () =>
      host
        .view()
        .transactions.query({
          clauses: [{ kind: 'viewed', value: false }],
        })
        .map(row => row.id)
    expect(newIds()).toContain('new-1')
    expect(newIds()).not.toContain('new-2')
    call('edit_transactions', {
      ids: ['new-1'],
      changes: { comment: 'edited' },
    })
    expect(newIds()).toContain('new-1')
    call('edit_transactions', { ids: ['new-1'], changes: { viewed: true } })
    expect(newIds()).not.toContain('new-1')
  })

  it('requires both transfer amounts across currencies and keeps the two valuations', () => {
    const { host, call } = fixture()
    const entry = {
      kind: 'transfer',
      fromAccount: 'card',
      toAccount: 'euros',
      sent: 15,
    }
    expect(
      call('create_transaction', { date: '2026-11-01', entry })
    ).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
    expect(host.commands).toHaveLength(0)
    call('create_transaction', {
      date: '2026-11-01',
      entry: { ...entry, received: 13 },
    })
    expect(host.data.transaction['new-1']).toMatchObject({
      outcome: 15,
      income: 13,
      incomeInstrument: 2,
      outcomeInstrument: 1,
      viewed: false,
    })
  })

  it('supports a debt with a free-text counterparty and rejects clearing it', () => {
    const { host, call } = fixture()
    const entry = {
      kind: 'lent',
      account: 'card',
      amount: 16,
      counterparty: { payee: 'Jane' },
    }
    expect(
      call('create_transaction', { date: '2026-11-01', entry })
    ).toMatchObject({ ok: true })
    expect(host.data.transaction['new-1']).toMatchObject({
      outcomeAccount: 'card',
      incomeAccount: 'debt',
      payee: 'Jane',
      viewed: false,
    })
    expect(
      call('edit_transactions', { ids: ['new-1'], changes: { merchant: null } })
    ).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
    expect(host.commands).toHaveLength(1)
  })

  it.each([
    { date: '2026-12-01' },
    { account: 'euros' },
    { amount: 15 },
    {
      transfer: {
        fromAccount: 'card',
        toAccount: 'euros',
        sent: 15,
        received: 13,
      },
    },
  ])(
    'rejects edits outside the four supported fields atomically: %o',
    field => {
      const { host, call, data } = fixture()
      const changes = { comment: 'would change', ...field }
      expect(
        call('edit_transactions', { ids: ['first'], changes })
      ).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      })
      expect(
        call('edit_transactions', { ids: ['first', 'second'], changes })
      ).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      })
      expect(host.commands).toHaveLength(0)
      expect(host.data.transaction).toEqual(data.transaction)
    }
  )

  it('sets metadata while preserving the original payment and its currency', () => {
    const { host, call } = fixture()
    const changes = {
      categories: ['tag#groceries'],
      merchant: 'Market',
      comment: 'receipt',
      viewed: true,
    }
    expect(
      call('edit_transactions', { ids: ['first'], changes })
    ).toMatchObject({
      status: 'staged',
    })
    expect(host.data.transaction.first).toMatchObject({
      tag: ['groceries'],
      merchant: 'shop',
      payee: 'Market',
      comment: 'receipt',
      viewed: true,
      outcome: 25,
      outcomeAccount: 'card',
      opOutcome: 15,
      opOutcomeInstrument: 2,
    })
    expect(
      call('edit_transactions', { ids: ['first'], changes })
    ).toMatchObject({
      ok: false,
      error: { code: 'no_change' },
    })
    expect(host.commands).toHaveLength(1)
    expect(host.commands[0].label).toEqual({
      verb: 'transaction-edited',
      origin: 'agent',
      args: { id: 'first' },
    })
  })

  it('accepts a category envelope ID from a budget read', () => {
    const { host, call } = fixture()
    expect(
      call('edit_transactions', {
        ids: ['second'],
        changes: { categories: ['tag#groceries'] },
      })
    ).toMatchObject({ ok: true })
    expect(host.data.transaction.second.tag).toEqual(['groceries'])
  })

  it('rejects an ambiguous target or missing row without changing a valid row from the same batch', () => {
    const { host, call } = fixture()
    expect(
      call('edit_transactions', {
        ids: ['first', 'second'],
        changes: { categories: ['groceries'.toUpperCase()] },
      })
    ).toMatchObject({
      ok: false,
      error: { code: 'ambiguous', details: { candidates: expect.any(Array) } },
    })
    expect(
      call('edit_transactions', {
        ids: ['first', 'missing'],
        changes: { viewed: true },
      })
    ).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(host.commands).toHaveLength(0)
    expect(host.data.transaction.first.viewed).toBe(false)
  })

  it('stages only changed selected rows and undoes a batch in one step', () => {
    const { host, call, data } = fixture()
    const ids = ['first', 'first', 'second']
    const changes = { comment: '$& pictured', viewed: true }
    expect(call('edit_transactions', { ids, changes })).toMatchObject({
      ok: true,
      result: { count: 2, transactionIds: ['first', 'second'] },
    })
    expect(host.data.transaction.second.comment).toBe('$& pictured')
    expect(host.commands).toHaveLength(1)
    expect(host.commands[0].label).toMatchObject({
      verb: 'transactions-bulk-edited',
      origin: 'agent',
    })
    expect(replayOutbox(data, undoOutbox(host.commands, []).outbox)).toEqual(
      data
    )
  })
})
