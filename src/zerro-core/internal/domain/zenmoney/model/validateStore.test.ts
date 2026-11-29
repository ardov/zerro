import { describe, expect, it } from 'vitest'
import {
  makeAccount,
  makeBudget,
  makeInstrument,
  makeReminderMarker,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '../../../../support/testing/zenmoneyTestData'
import { AccountType } from '../entities/accounts'
import { reportableRecoveryReason } from './entityGraph'
import { validateDataStore } from './validateStore'

describe('validateDataStore', () => {
  it('accepts a complete server snapshot', () => {
    const store = makeStore({
      serverTimestamp: 100,
      instrument: {
        1: makeInstrument({ id: 1 }),
      },
      country: {
        1: { id: 1, title: 'United States', currency: 1, domain: null },
      },
      user: {
        1: makeUser({ id: 1, parent: null, currency: 1 }),
      },
      account: {
        cash: makeAccount({ id: 'cash', type: AccountType.Cash }),
        debt: makeAccount({ id: 'debt', type: AccountType.Debt }),
      },
      tag: {
        food: makeTag({ id: 'food', parent: null }),
      },
      budget: {
        '2026-01-01#food': {
          id: '2026-01-01#food',
          changed: 1,
          user: 1,
          date: '2026-01-01',
          tag: 'food',
          income: 0,
          incomeLock: true,
          isIncomeForecast: false,
          outcome: 0,
          outcomeLock: true,
          isOutcomeForecast: false,
        },
      },
    })

    expect(validateDataStore(store)).toEqual({ ok: true })
  })

  it('rejects missing or duplicate debt accounts', () => {
    const base = makeStore({
      serverTimestamp: 100,
      instrument: { 1: makeInstrument({ id: 1 }) },
      country: {
        1: { id: 1, title: 'United States', currency: 1, domain: null },
      },
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        cash: makeAccount({ id: 'cash', type: AccountType.Cash }),
      },
    })

    expect(validateDataStore(base)).toMatchObject({
      ok: false,
      reason: expect.stringContaining('exactly one debt account'),
    })
    expect(
      validateDataStore({
        ...base,
        account: {
          ...base.account,
          debt1: makeAccount({ id: 'debt1', type: AccountType.Debt }),
          debt2: makeAccount({ id: 'debt2', type: AccountType.Debt }),
        },
      })
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining('exactly one debt account'),
    })
  })

  it('rejects dangling references and tag cycles', () => {
    const store = makeStore({
      serverTimestamp: 100,
      instrument: { 1: makeInstrument({ id: 1 }) },
      country: {
        1: { id: 1, title: 'United States', currency: 1, domain: null },
      },
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        cash: makeAccount({ id: 'cash', type: AccountType.Cash }),
        debt: makeAccount({ id: 'debt', type: AccountType.Debt }),
      },
      tag: {
        a: makeTag({ id: 'a', parent: 'b' }),
        b: makeTag({ id: 'b', parent: 'a' }),
      },
    })

    const cycle = validateDataStore(store)
    if (cycle.ok) throw new Error('Expected tag cycle')
    expect(cycle.reason).toContain('row.id="a"')
    expect(reportableRecoveryReason(cycle.reason)).toBe('tag parent cycle')

    expect(
      validateDataStore({
        ...store,
        tag: { a: makeTag({ id: 'a', parent: null }) },
        account: {
          cash: makeAccount({ id: 'cash', type: AccountType.Cash }),
          debt: makeAccount({
            id: 'debt',
            type: AccountType.Debt,
            instrument: 999,
          }),
        },
      })
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining('account[1].instrument'),
    })
  })

  it.each([
    {
      tag: ['known', 'missing-tag'],
      summary: 'transaction[0].tag[1] references a missing entity',
      detail: 'tag[1]="missing-tag", target=tag.id',
    },
    {
      tag: { comment: 'private row contents' },
      summary: 'transaction[0].tag has type object (expected array)',
      detail: 'tag=<object>, target=tag.id[]',
    },
  ])(
    'identifies the source row and expected target for $detail',
    ({ tag, summary, detail }) => {
      const store = makeStore({
        instrument: { 1: makeInstrument({ id: 1 }) },
        user: {
          1: makeUser({ id: 1, parent: null, currency: 1, country: null }),
        },
        account: { debt: makeAccount({ id: 'debt', type: AccountType.Debt }) },
        tag: { known: makeTag({ id: 'known' }) },
        transaction: {
          purchase: makeTransaction({
            id: 'purchase',
            incomeAccount: 'debt',
            outcomeAccount: 'debt',
            tag: tag as string[],
          }),
        },
      })
      const result = validateDataStore(store)
      expect(result).toEqual({
        ok: false,
        reason: `${summary} (row.id="purchase", ${detail})`,
      })
    }
  )

  it.each([
    [null, 'transaction[0] is invalid'],
    [{ id: 'private-row' }, 'transaction[0].id is invalid'],
  ] as const)('keeps record keys local for %j', (row, summary) => {
    const result = validateDataStore(
      makeStore({
        transaction: { 'private-key': row as never },
      })
    )
    if (result.ok) throw new Error('Expected invalid transaction')
    expect(result.reason).toContain('private-key')
    expect(reportableRecoveryReason(result.reason)).toBe(summary)
  })

  it('accepts a stringified currency ID only when the currency exists', () => {
    const store = makeStore({
      instrument: { 1: makeInstrument({ id: 1 }) },
      user: {
        1: makeUser({
          id: 1,
          parent: null,
          currency: '1' as never,
          country: null,
        }),
      },
      account: { debt: makeAccount({ id: 'debt', type: AccountType.Debt }) },
    })
    expect(validateDataStore(store)).toEqual({ ok: true })
    store.user[1].currency = 'missing-id' as never
    expect(validateDataStore(store)).toEqual({
      ok: false,
      reason:
        'user[0].currency has type string (expected number) (row.id=1, currency="missing-id", target=instrument.id)',
    })
  })

  it('accepts server-retained orphans and future semantic values', () => {
    const store = makeStore({
      serverTimestamp: 100,
      instrument: { 1: makeInstrument({ id: 1 }) },
      country: {
        1: { id: 1, title: 'United States', currency: 1, domain: null },
      },
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        future: makeAccount({ id: 'future', type: 'future-type' }),
        debt: makeAccount({ id: 'debt', type: AccountType.Debt }),
      },
      budget: {
        '2026-01-01#deleted-tag': makeBudget({
          id: '2026-01-01#deleted-tag',
          tag: 'deleted-tag',
        }),
      },
      reminderMarker: {
        marker: makeReminderMarker({
          id: 'marker',
          reminder: 'deleted-reminder',
          incomeInstrument: 1,
          incomeAccount: 'future',
          outcomeInstrument: 1,
          outcomeAccount: 'future',
          state: 'future-state',
        }),
      },
    })

    expect(validateDataStore(store)).toEqual({ ok: true })
  })

  // A deleted debt row with one null leg is durable server data; rejecting it can trap a replica in recovery.
  it('accepts a null account leg only on a soft-deleted transaction', () => {
    const base = makeStore({
      serverTimestamp: 100,
      instrument: { 1: makeInstrument({ id: 1 }) },
      country: {
        1: { id: 1, title: 'United States', currency: 1, domain: null },
      },
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        cash: makeAccount({ id: 'cash', type: AccountType.Cash }),
        debt: makeAccount({ id: 'debt', type: AccountType.Debt }),
      },
    })

    const nullOutcomeLeg = (patch: Parameters<typeof makeTransaction>[0]) =>
      ({
        ...makeTransaction({ incomeAccount: 'debt', ...patch }),
        outcomeAccount: null,
      }) as unknown as ReturnType<typeof makeTransaction>

    expect(
      validateDataStore({
        ...base,
        transaction: { tr: nullOutcomeLeg({ id: 'tr', deleted: true }) },
      })
    ).toMatchObject({ ok: true })

    expect(
      validateDataStore({
        ...base,
        transaction: { tr: nullOutcomeLeg({ id: 'tr', deleted: false }) },
      })
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining('transaction[0].outcomeAccount'),
    })
  })
})
