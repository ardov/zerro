import { describe, expect, it, vi } from 'vitest'

import {
  applyPatch,
  collectDictionaryGaps,
  replayOutbox,
  resolveDictionaries,
  validateDataStore,
  type TDictionary,
} from '../../../replica'
import {
  makeAccount,
  makeBudget,
  makeInstrument,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '../../../support/testing/zenmoneyTestData'
import {
  AccountType,
  globalBudgetTagId,
  type TNormalizedPatch,
} from '../../domain/zenmoney'

function snapshot() {
  return makeStore({
    serverTimestamp: 10_000,
    user: { 1: makeUser({ id: 1, currency: 1, country: null, parent: null }) },
    account: {
      debt: makeAccount({ id: 'debt', type: AccountType.Debt }),
      cash: makeAccount({ id: 'cash' }),
    },
    instrument: { 1: makeInstrument({ id: 1 }) },
    transaction: { tr: makeTransaction({ outcomeAccount: 'cash' }) },
  })
}

function bank(id: number, country: number) {
  return {
    id,
    country,
    title: 'Bank',
    changed: 1,
    fullTitle: null,
    deleted: false,
    www: null,
    countryCode: null,
  }
}
function country(id: number, currency = 1) {
  return { id, currency, title: 'Country', domain: null }
}

describe('dictionary recovery', () => {
  it('resolves many tolerated bank gaps with one additive read and keeps the accepted cursor', async () => {
    const before = snapshot()
    const base = applyPatch(before, {
      company: Array.from({ length: 14 }, (_, id) => bank(id, id % 3)),
    })
    expect(validateDataStore(base)).toEqual({ ok: true })
    const read = vi.fn(async () => ({
      country: [country(0), country(1), country(2), country(3)],
      serverTimestamp: 25_000,
      instrument: [makeInstrument({ id: 1, rate: 2 })],
      transaction: [makeTransaction({ id: 'later' })],
    }))
    const { additions, remaining } = await resolveDictionaries(
      { base, outbox: [], previous: before },
      read
    )
    expect(read).toHaveBeenCalledTimes(1)
    expect(remaining).toEqual([])
    expect(additions).toEqual({ country: [country(0), country(1), country(2)] })
    const accepted = applyPatch(base, additions)
    expect(accepted.serverTimestamp).toBe(base.serverTimestamp)
    expect(collectDictionaryGaps(accepted, [])).toEqual([])
    expect(Object.keys(base.country)).toHaveLength(0)
  })

  it('follows company, country and currency dependencies and reuses an earlier instrument read', async () => {
    const base = snapshot()
    base.account.cash.company = 8
    base.account.cash.instrument = 2
    const answers: Partial<Record<TDictionary, TNormalizedPatch>> = {
      company: { company: [bank(8, 3)] },
      country: { country: [country(3, 4)] },
      instrument: {
        instrument: [makeInstrument({ id: 2 }), makeInstrument({ id: 4 })],
      },
    }
    const read = vi.fn(async (key: TDictionary) => answers[key] ?? null)
    const result = await resolveDictionaries({ base, outbox: [] }, read)
    expect(read.mock.calls.map(([key]) => key)).toEqual([
      'company',
      'instrument',
      'country',
    ])
    expect(result.remaining).toEqual([])
    expect(validateDataStore(applyPatch(base, result.additions))).toEqual({
      ok: true,
    })
  })

  it('drops incomplete optional additions, retains independent repairs and keeps mandatory gaps blocking', async () => {
    const base = applyPatch(snapshot(), { company: [bank(1, 1), bank(2, 2)] })
    const read = vi.fn(async (key: TDictionary) =>
      key === 'country' ? { country: [country(1), country(2, 9)] } : null
    )
    const result = await resolveDictionaries({ base, outbox: [] }, read)
    expect(result.additions).toEqual({ country: [country(1)] })
    expect(result.remaining).toMatchObject([
      { required: false, from: 'company', targetId: 2 },
    ])
    base.user[1].country = 2
    const retry = await resolveDictionaries({ base, outbox: [] }, read)
    expect(retry.remaining).toContainEqual(
      expect.objectContaining({ required: true, from: 'user', targetId: 2 })
    )
  })

  it('does not fetch an optional original currency, reserved budget id or malformed reference', async () => {
    const base = snapshot()
    base.transaction.tr.opIncomeInstrument = 42
    base.transaction.tr.opOutcomeInstrument = 43
    base.budget['2026-01-01#global'] = makeBudget({
      id: '2026-01-01#global',
      tag: globalBudgetTagId,
    })
    base.account.cash.company = -2
    base.transaction.tr.tag = ['', '__proto__']
    const read = vi.fn(async () => null)
    await resolveDictionaries({ base, outbox: [] }, read)
    expect(read).not.toHaveBeenCalled()
    expect(
      validateDataStore(base, { onDictionaryGap: () => undefined }).ok
    ).toBe(false)
  })

  it('diverts only repairable misses during validation and still rejects other defects', () => {
    const base = snapshot()
    base.transaction.tr.tag = ['a', 'b']
    const onDictionaryGap = vi.fn()
    expect(validateDataStore(base).ok).toBe(false)
    expect(validateDataStore(base, { onDictionaryGap })).toEqual({ ok: true })
    expect(onDictionaryGap.mock.calls.map(([gap]) => gap.targetId)).toEqual([
      'a',
      'b',
    ])
    base.transaction.tr.merchant = 'missing'
    expect(validateDataStore(base, { onDictionaryGap })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('merchant'),
    })
  })

  it('adds only referenced categories and complete ancestors, without clobbering canonical or local edits', async () => {
    const base = snapshot()
    base.tag.keep = makeTag({ id: 'keep', title: 'Saved' })
    const outbox = [
      {
        issuedAt: 42,
        operations: [
          {
            type: 'tag.patch' as const,
            value: { id: 'keep', title: 'Edited' },
          },
          {
            type: 'transaction.patch' as const,
            value: { id: 'tr', tag: ['food', 'keep'] },
          },
        ],
      },
    ]
    expect(collectDictionaryGaps(base, outbox)).toEqual([
      {
        from: 'transaction',
        sourceId: 'tr',
        field: 'tag',
        target: 'tag',
        targetId: 'food',
        required: true,
        origin: 'current',
      },
    ])
    const food = makeTag({ id: 'food', parent: 'parent' })
    const parent = makeTag({ id: 'parent', parent: 'keep' })
    const { additions, remaining } = await resolveDictionaries(
      { base, outbox },
      async () => ({
        tag: [
          parent,
          food,
          makeTag({ id: 'keep', title: 'Remote' }),
          makeTag({ id: 'unrelated' }),
        ],
      })
    )
    expect(additions).toEqual({ tag: [food, parent] })
    expect(remaining).toEqual([])
    const next = applyPatch(base, additions)
    expect(next.tag.keep.title).toBe('Saved')
    const current = replayOutbox(next, outbox)
    expect(current.tag.keep.title).toBe('Edited')
    expect(current.transaction.tr.tag).toEqual(['food', 'keep'])
  })

  it('replays a pending reparenting when the referenced category becomes available', async () => {
    const base = snapshot()
    base.transaction.tr.tag = ['food']
    const outbox = [
      {
        issuedAt: 1,
        operations: [
          { type: 'tag.patch' as const, value: { id: 'food', parent: 'new' } },
        ],
      },
    ]
    const read = vi.fn(async () => ({
      tag: [
        makeTag({ id: 'food', parent: 'old' }),
        makeTag({ id: 'old' }),
        makeTag({ id: 'new' }),
      ],
    }))
    const { additions, remaining } = await resolveDictionaries(
      { base, outbox },
      read
    )
    expect(remaining).toEqual([])
    expect(read).toHaveBeenCalledTimes(1)
    const next = applyPatch(base, additions)
    expect(next.tag.food.parent).toBe('old')
    expect(validateDataStore(next).ok).toBe(true)
    const current = replayOutbox(next, outbox)
    expect(current.tag.food.parent).toBe('new')
    expect(validateDataStore(current).ok).toBe(true)
  })

  it('rejects a cycle through existing or locally reparented rows and ignores unknown owners and incomplete trees', async () => {
    const base = snapshot()
    base.tag.a = makeTag({ id: 'a', parent: 'b' })
    base.tag.c = makeTag({ id: 'c' })
    base.transaction.tr.tag = ['foreign', 'incomplete', 'ok']
    const outbox = [
      {
        issuedAt: 1,
        operations: [
          { type: 'tag.patch' as const, value: { id: 'c', parent: 'd' } },
        ],
      },
    ]
    const read = vi.fn(async () => ({
      tag: [
        makeTag({ id: 'b', parent: 'a' }),
        makeTag({ id: 'd', parent: 'c' }),
        makeTag({ id: 'foreign', user: 90 }),
        makeTag({ id: 'incomplete', parent: 'missing' }),
        makeTag({ id: 'ok' }),
      ],
    }))
    const { additions, remaining } = await resolveDictionaries(
      { base, outbox },
      read
    )
    expect(read).toHaveBeenCalledTimes(1)
    expect(additions).toEqual({ tag: [makeTag({ id: 'ok' })] })
    expect(new Set(remaining.map(gap => gap.targetId))).toEqual(
      new Set(['b', 'd', 'foreign', 'incomplete'])
    )
  })

  it('never restores categories removed by the ordinary diff or pending commands', async () => {
    const base = snapshot()
    base.transaction.tr.tag = ['removed', 'pending', 'child']
    const outbox = [
      {
        issuedAt: 1,
        operations: [
          {
            type: 'entity.delete' as const,
            entity: 'tag' as const,
            id: 'pending',
          },
        ],
      },
    ]
    const deletion = [
      { object: 'tag' as const, id: 'removed', stamp: 123, user: 1 },
    ]
    const result = await resolveDictionaries(
      { base, outbox, deletion },
      async () => ({
        tag: [
          makeTag({ id: 'removed' }),
          makeTag({ id: 'pending' }),
          makeTag({ id: 'child', parent: 'removed' }),
        ],
      })
    )
    expect(result.additions).toEqual({})
    expect(result.remaining).toHaveLength(3)
  })

  it('continues past an exhausted hard gap and treats a budget-only category as optional', async () => {
    const base = snapshot()
    base.budget['2026-01-01#food'] = makeBudget({ id: '2026-01-01#food' })
    base.account.cash.company = 12
    const read = vi.fn(async (key: TDictionary) =>
      key === 'tag' ? { tag: [makeTag({ id: 'food' })] } : { company: [] }
    )
    const result = await resolveDictionaries({ base, outbox: [] }, read)
    expect(read.mock.calls.map(([key]) => key)).toEqual(['company', 'tag'])
    expect(result.additions.tag?.map(row => row.id)).toEqual(['food'])
    expect(result.remaining).toMatchObject([
      { required: true, target: 'company' },
    ])
    base.account.cash.company = null
    expect(collectDictionaryGaps(base, [])).toMatchObject([
      { required: false, target: 'tag' },
    ])
  })
})
