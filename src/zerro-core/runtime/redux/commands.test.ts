import {
  patchAccountSettings,
  removeAccount,
  removeCategory,
} from './entitySettings'
import {
  acceptPushChunk,
  beginPush,
  buildOutboxTransport,
  parseCommandOutbox,
  replayOutbox,
  validateDataStore,
} from '@/zerro-core/replica'
import { convertDiff } from '@/6-shared/api/zm-adapter/converters'
import { operationPatch } from '@/zerro-core/support/testing/commandTestData'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configureStore } from '@reduxjs/toolkit'
import type { RootState } from '@/store'
import { redoClientCommand, undoClientCommand } from '@/store/data'
import { rootReducer } from '@/store/rootReducer'
import { makeTestRootState } from '@/store/testing'
import {
  makeAccount,
  makeInstrument,
  makeReminder,
  makeReminderMarker,
  makeMerchant,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '../../support/testing/zenmoneyTestData'
import { EnvType, envId } from '../../internal/domain/zerro'
import {
  applyChangesToTransaction,
  bulkEditTransactions,
  createPosting,
  renameEnvelope,
  setTransactionsViewed,
} from './commands'

const NOW = Date.parse('2026-07-29T12:00:00Z')
const UUID = 'redux-created-transaction'

vi.mock('uuid', () => ({ v1: () => UUID }))

afterEach(() => vi.restoreAllMocks())

function makeStoreWithState(preloadedState: RootState) {
  return configureStore({ reducer: rootReducer, preloadedState })
}

describe('Redux semantic commands', () => {
  it('changes historical amounts to the account currency locally without converting or sending transaction edits', () => {
    const payment = makeTransaction({
      id: 'payment',
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      outcome: 25,
      opOutcome: 100,
      opOutcomeInstrument: 4,
    })
    const transfer = makeTransaction({
      id: 'transfer',
      incomeAccount: 'cash',
      outcomeAccount: 'card',
      outcomeInstrument: 3,
      income: 100,
      outcome: 2500,
    })
    const base = makeStore({
      account: {
        cash: makeAccount({ id: 'cash', instrument: 1, balance: 75 }),
        card: makeAccount({ id: 'card', instrument: 3, balance: 5000 }),
      },
      transaction: { payment, transfer },
    })
    const store = makeStoreWithState(makeTestRootState(base))
    store.dispatch(patchAccountSettings('cash', { instrument: 2 }))
    const { current, outbox } = store.getState().data
    expect(current.transaction).toEqual({
      payment: { ...payment, incomeInstrument: 2, outcomeInstrument: 2 },
      transfer: { ...transfer, incomeInstrument: 2 },
    })
    expect(current.account.cash).toMatchObject({ instrument: 2, balance: 75 })
    expect(current.account.card).toEqual(base.account.card)

    const pending = [...outbox]
    const nextPayment = makeTransaction({ ...payment, id: 'nextPayment' })
    const replayed = replayOutbox(
      { ...base, transaction: { ...base.transaction, nextPayment } },
      pending
    )
    expect(replayed.transaction.nextPayment).toEqual({
      ...nextPayment,
      incomeInstrument: 2,
      outcomeInstrument: 2,
    })
    const transport = buildOutboxTransport(base, pending, NOW)
    expect(transport?.account).toEqual([
      expect.objectContaining({ id: 'cash', instrument: 2 }),
    ])
    expect(transport?.transaction).toBeUndefined()

    store.dispatch(undoClientCommand())
    expect(store.getState().data.current).toEqual(base)
    store.dispatch(redoClientCommand())
    expect(store.getState().data.current).toEqual(current)

    store.dispatch(
      applyChangesToTransaction({ id: 'payment', comment: 'Updated' })
    )
    expect(
      buildOutboxTransport(base, store.getState().data.outbox, NOW)?.transaction
    ).toEqual([
      expect.objectContaining({
        id: 'payment',
        comment: 'Updated',
        incomeInstrument: 2,
        outcomeInstrument: 2,
      }),
    ])
  })

  it('keeps a legacy correction mode local and sends the effective or selected mode', () => {
    const current = makeStore({
      account: {
        cash: makeAccount({
          id: 'cash',
          balance: 100,
          startBalance: 40,
          balanceCorrectionType: null,
          enableCorrection: true,
        }),
      },
    })
    const store = makeStoreWithState(makeTestRootState(current))
    const wireAccount = () => {
      const { outbox } = store.getState().data
      const transport = buildOutboxTransport(current, outbox, 2000)!
      return convertDiff.toServer(transport).account?.[0]
    }

    store.dispatch(patchAccountSettings('cash', { title: 'New title' }))
    expect(operationPatch(store.getState().data.outbox[0])).toEqual({
      account: [{ id: 'cash', title: 'New title' }],
    })
    expect(store.getState().data.current.account.cash).toMatchObject({
      title: 'New title',
      balance: 100,
      balanceCorrectionType: null,
    })
    expect(wireAccount()).toMatchObject({
      title: 'New title',
      balance: 100,
      balanceCorrectionType: 'request',
    })

    store.dispatch(
      patchAccountSettings('cash', { balanceCorrectionType: 'updateBalance' })
    )
    expect(wireAccount()).toMatchObject({
      title: 'New title',
      balanceCorrectionType: 'updateBalance',
    })

    store.dispatch(undoClientCommand())
    expect(wireAccount()).toMatchObject({ balanceCorrectionType: 'request' })
    store.dispatch(undoClientCommand())
    expect(store.getState().data.current).toEqual(current)
  })

  it('sends the effective correction mode when an envelope renames a legacy account', () => {
    const current = makeStore({
      account: {
        cash: makeAccount({
          id: 'cash',
          title: 'Cash',
          balanceCorrectionType: null,
          enableCorrection: false,
        }),
      },
    })
    const store = makeStoreWithState(makeTestRootState(current))
    store.dispatch(renameEnvelope(envId.get(EnvType.Account, 'cash'), 'Wallet'))
    expect(operationPatch(store.getState().data.outbox[0])).toEqual({
      account: [{ id: 'cash', title: 'Wallet' }],
    })
    const transport = buildOutboxTransport(
      current,
      store.getState().data.outbox,
      2000
    )!
    expect(convertDiff.toServer(transport).account).toEqual([
      expect.objectContaining({
        id: 'cash',
        title: 'Wallet',
        balanceCorrectionType: 'disabled',
      }),
    ])
  })

  it('loads a pending account deletion with schedules and trash rows from disk', () => {
    const legs = {
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      incomeInstrument: 1,
      outcomeInstrument: 1,
    }
    const base = makeStore({
      user: {
        1: makeUser({ id: 1, parent: null, currency: 1, country: null }),
      },
      instrument: { 1: makeInstrument({ id: 1 }) },
      account: {
        cash: makeAccount({ id: 'cash' }),
        other: makeAccount({ id: 'other' }),
        debt: makeAccount({ id: 'debt', type: 'debt' }),
      },
      reminder: { monthly: makeReminder({ id: 'monthly', ...legs }) },
      reminderMarker: {
        planned: makeReminderMarker({
          id: 'planned',
          reminder: 'monthly',
          ...legs,
        }),
      },
      transaction: {
        trashed: makeTransaction({
          id: 'trashed',
          ...legs,
          outcome: 12,
          deleted: true,
        }),
        moved: makeTransaction({
          id: 'moved',
          ...legs,
          incomeAccount: 'other',
          outcomeAccount: 'other',
          outcome: 8,
          reminderMarker: 'planned',
        }),
      },
    })
    expect(validateDataStore(base)).toEqual({ ok: true })
    const store = makeStoreWithState(makeTestRootState(base))
    store.dispatch(removeAccount('cash'))
    const outbox = parseCommandOutbox(
      JSON.parse(JSON.stringify(store.getState().data.outbox))
    )
    const reloaded = replayOutbox(base, outbox)
    expect(validateDataStore(reloaded)).toEqual({ ok: true })
    expect(reloaded.reminder).toEqual({})
    expect(reloaded.reminderMarker).toEqual({})
    expect(reloaded.transaction.moved.reminderMarker).toBeNull()
    expect(reloaded.transaction.trashed).toMatchObject({
      deleted: true,
      incomeAccount: null,
      outcomeAccount: null,
    })
  })

  it('removes a category with its replacement as one undoable command', () => {
    const current = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      tag: { old: makeTag({ id: 'old' }), new: makeTag({ id: 'new' }) },
      transaction: {
        one: makeTransaction({
          id: 'one',
          incomeAccount: 'cash',
          outcomeAccount: 'cash',
          outcome: 20,
          tag: ['new', 'old'],
        }),
      },
    })
    const store = makeStoreWithState(makeTestRootState(current))
    store.dispatch(removeCategory('old', 'new'))
    const { outbox, current: result } = store.getState().data
    expect(outbox).toHaveLength(1)
    expect(result.tag.old).toBeUndefined()
    expect(result.transaction.one.tag).toEqual(['new'])
    expect(
      buildOutboxTransport(current, outbox, 2000)?.transaction?.[0].tag
    ).toEqual(['new'])
    const restored = parseCommandOutbox(JSON.parse(JSON.stringify(outbox)))
    const refreshed = {
      ...current,
      tag: { ...current.tag, extra: makeTag({ id: 'extra' }) },
      transaction: {
        one: { ...current.transaction.one, tag: ['old', 'extra'] },
        two: { ...current.transaction.one, id: 'two', tag: ['old'] },
      },
    }
    const latest = replayOutbox(refreshed, restored)
    expect(latest.transaction.one.tag).toEqual(['new', 'extra'])
    expect(latest.transaction.two.tag).toEqual(['new'])
    expect(
      buildOutboxTransport(refreshed, restored, 2000)?.transaction?.map(
        row => row.tag
      )
    ).toEqual([['new', 'extra'], ['new']])
    store.dispatch(undoClientCommand())
    expect(store.getState().data.current.tag.old).toEqual(current.tag.old)
    expect(store.getState().data.current.transaction.one.tag).toEqual([
      'new',
      'old',
    ])
  })
  it('updates transactions received during a replacement push before deleting the category', () => {
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: { cash: makeAccount({ id: 'cash' }) },
      tag: {
        old: makeTag({ id: 'old' }),
        replacement: makeTag({ id: 'replacement' }),
        extra: makeTag({ id: 'extra' }),
      },
      transaction: {
        first: makeTransaction({
          id: 'first',
          incomeAccount: 'cash',
          outcomeAccount: 'cash',
          outcome: 12,
          tag: ['old'],
        }),
      },
    })
    const store = makeStoreWithState(makeTestRootState(base))
    store.dispatch(removeCategory('old', 'replacement'))
    const outbox = store.getState().data.outbox
    const first = beginPush({ base, outbox }, NOW)!
    const newlyPulled = {
      ...base.transaction.first,
      id: 'second',
      tag: ['extra', 'old'],
    }
    const accepted = acceptPushChunk({ base, outbox }, first, {
      ...first.request,
      transaction: [...first.request.transaction!, newlyPulled],
    })
    expect(accepted.next?.request.transaction).toEqual([
      expect.objectContaining({ id: 'second', tag: ['extra', 'replacement'] }),
    ])
    const reloaded = parseCommandOutbox(
      JSON.parse(JSON.stringify(accepted.outbox))
    )
    const second = beginPush({ base: accepted.base, outbox: reloaded }, NOW)!
    const doneUpdating = acceptPushChunk(
      { base: accepted.base, outbox: reloaded },
      second,
      second.request
    )
    expect(doneUpdating.next?.request.deletion).toEqual([
      expect.objectContaining({ object: 'tag', id: 'old' }),
    ])
  })

  it('creates a transaction through the public wrapper and returns its id', () => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const current = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        cash: makeAccount({ id: 'cash', instrument: 1 }),
      },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(current),
      middleware: getDefaultMiddleware =>
        getDefaultMiddleware({
          immutableCheck: false,
          serializableCheck: false,
        }),
    })

    const transactionId = store.dispatch(
      createPosting({
        kind: 'expense',
        accountId: 'cash',
        amount: 12.5,
        date: '2026-07-29',
        comment: 'Lunch',
      })
    )

    expect(transactionId).toBe(UUID)
    expect(store.getState().data.outbox).toHaveLength(1)
    expect(
      operationPatch(store.getState().data.outbox[0]).transaction?.[0]
    ).toMatchObject({
      id: UUID,
      date: '2026-07-29',
      outcome: 12.5,
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      comment: 'Lunch',
    })
    expect(store.getState().data.current.transaction[UUID]).toMatchObject({
      id: UUID,
      user: 1,
      changed: NOW,
      created: NOW,
      income: 0,
      outcome: 12.5,
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      incomeInstrument: 1,
      outcomeInstrument: 1,
      comment: 'Lunch',
      viewed: true,
    })
  })

  it('creates a merchant and transaction together and undoes both', () => {
    const current = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: { cash: makeAccount({ id: 'cash', instrument: 1 }) },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(current),
      middleware: getDefaultMiddleware =>
        getDefaultMiddleware({
          immutableCheck: false,
          serializableCheck: false,
        }),
    })
    const id = store.dispatch(
      createPosting({
        kind: 'expense',
        accountId: 'cash',
        amount: 25,
        date: '2026-07-29',
        payee: 'New shop',
        merchant: { title: 'New shop' },
      })
    )
    const state = store.getState().data
    expect(state.outbox).toHaveLength(1)
    const merchantId = state.current.transaction[id].merchant!
    expect(state.current.merchant[merchantId].title).toBe('New shop')
    store.dispatch(undoClientCommand())
    expect(store.getState().data.current.transaction[id]).toBeUndefined()
    expect(store.getState().data.current.merchant[merchantId]).toBeUndefined()
  })

  it('includes a cash account in the balance as an undoable change', () => {
    const account = makeAccount({ id: 'cash', inBalance: false })
    const store = makeStoreWithState(
      makeTestRootState(makeStore({ account: { cash: account } }))
    )
    store.dispatch(patchAccountSettings('cash', { inBalance: true }))

    expect(store.getState().data.current.account.cash.inBalance).toBe(true)
    expect(operationPatch(store.getState().data.outbox[0])).toEqual({
      account: [{ id: 'cash', inBalance: true }],
    })

    store.dispatch(undoClientCommand())
    expect(store.getState().data.current.account.cash).toEqual(account)
  })

  it.each([
    {
      source: 'outbox',
      recovery: { outboxRecoveryReason: 'outbox[0] is invalid' },
    },
    {
      source: 'journal',
      recovery: {
        journalRecoveryRequired: true,
        journalRecoveryReason: 'broken checkpoint',
      },
    },
  ])(
    'blocks account changes while the $source awaits recovery',
    ({ recovery }) => {
      const account = makeAccount({ id: 'cash', inBalance: false })
      const state = makeTestRootState(makeStore({ account: { cash: account } }))
      state.data = { ...state.data, ...recovery }
      const store = makeStoreWithState(state)

      store.dispatch(patchAccountSettings('cash', { inBalance: true }))

      expect(store.getState().data.current.account.cash).toEqual(account)
      expect(store.getState().data.outbox).toEqual([])
    }
  )

  describe.each(['Edited', 'Edited $&'])(
    'bulk categories with comment %s',
    comment => {
      it.each([
        { tags: ['a', 'null', 'b', 'a', 'b'], expected: ['a', 'b'] },
        { tags: [], expected: [] },
        { tags: undefined, expected: ['original'] },
      ])(
        'normalizes $tags without changing omission semantics',
        ({ tags, expected }) => {
          const store = configureStore({
            reducer: rootReducer,
            preloadedState: makeTestRootState(
              makeStore({
                transaction: {
                  tr: makeTransaction({
                    id: 'tr',
                    tag: ['original'],
                    comment: 'Lunch',
                  }),
                },
              })
            ),
            middleware: getDefaultMiddleware =>
              getDefaultMiddleware({
                immutableCheck: false,
                serializableCheck: false,
              }),
          })
          store.dispatch(bulkEditTransactions(['tr'], { tags, comment }))
          expect(store.getState().data.current.transaction.tr.tag).toEqual(
            expected
          )
        }
      )
    }
  )

  it.each([undefined, {}])(
    'clears a bulk comment and supports undo with tagsById %s',
    tagsById => {
      const store = configureStore({
        reducer: rootReducer,
        preloadedState: makeTestRootState(
          makeStore({
            transaction: {
              first: makeTransaction({ id: 'first', comment: 'Lunch' }),
              second: makeTransaction({ id: 'second', comment: 'Dinner' }),
            },
          })
        ),
        middleware: getDefaultMiddleware =>
          getDefaultMiddleware({
            immutableCheck: false,
            serializableCheck: false,
          }),
      })
      store.dispatch(
        bulkEditTransactions(
          ['first', 'second'],
          tagsById ? { tagsById, comment: '' } : { comment: '' }
        )
      )
      expect(store.getState().data.current.transaction.first.comment).toBe('')
      expect(store.getState().data.current.transaction.second.comment).toBe('')
      store.dispatch(undoClientCommand())
      expect(store.getState().data.current.transaction.first.comment).toBe(
        'Lunch'
      )
      expect(store.getState().data.current.transaction.second.comment).toBe(
        'Dinner'
      )
    }
  )

  it.each([
    undefined,
    null,
    { id: 'shop', title: 'Shop' },
    { title: 'New shop' },
  ])('applies bulk merchant intent %j as one undoable command', merchant => {
    const first = makeTransaction({
      id: 'first',
      payee: 'Legacy',
      originalPayee: 'Bank text',
    })
    const second = makeTransaction({
      id: 'second',
      merchant: 'old',
      payee: 'Old',
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(
        makeStore({
          user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
          merchant: { shop: makeMerchant({ id: 'shop', title: 'Shop' }) },
          transaction: { first, second },
        })
      ),
      middleware: getDefaultMiddleware =>
        getDefaultMiddleware({
          immutableCheck: false,
          serializableCheck: false,
        }),
    })
    store.dispatch(
      bulkEditTransactions(['first', 'second'], { merchant, comment: 'Shared' })
    )
    const data = store.getState().data.current
    for (const original of [first, second]) {
      expect(data.transaction[original.id]).toMatchObject({
        merchant:
          merchant === undefined
            ? original.merchant
            : (merchant?.id ?? (merchant ? UUID : null)),
        payee:
          merchant === undefined ? original.payee : (merchant?.title ?? null),
        originalPayee: original.originalPayee,
        comment: 'Shared',
      })
    }
    if (merchant && !merchant.id)
      expect(data.merchant[UUID].title).toBe('New shop')
    expect(store.getState().data.outbox).toHaveLength(1)
    store.dispatch(undoClientCommand())
    expect(store.getState().data.current.transaction.first).toMatchObject(first)
    expect(store.getState().data.current.transaction.second).toMatchObject(
      second
    )
    expect(store.getState().data.current.merchant[UUID]).toBeUndefined()
  })

  it('saves individual category drafts as one undoable bulk command', () => {
    const current = makeStore({
      transaction: {
        first: makeTransaction({ id: 'first', tag: ['food', 'trip'] }),
        second: makeTransaction({ id: 'second', tag: ['food', 'work'] }),
      },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(current),
      middleware: getDefaultMiddleware =>
        getDefaultMiddleware({
          immutableCheck: false,
          serializableCheck: false,
        }),
    })
    store.dispatch(
      bulkEditTransactions(['first', 'second'], {
        tagsById: { first: ['cafe', 'trip'], second: ['cafe', 'work'] },
      })
    )
    expect(store.getState().data.current.transaction.first.tag).toEqual([
      'cafe',
      'trip',
    ])
    expect(store.getState().data.current.transaction.second.tag).toEqual([
      'cafe',
      'work',
    ])
    expect(store.getState().data.outbox).toHaveLength(1)
    store.dispatch(undoClientCommand())
    expect(store.getState().data.current.transaction.first.tag).toEqual([
      'food',
      'trip',
    ])
    expect(store.getState().data.current.transaction.second.tag).toEqual([
      'food',
      'work',
    ])
  })

  it('marks the selected transactions viewed without changing other fields', () => {
    const first = makeTransaction({ id: 'first', outcome: 10, viewed: false })
    const second = makeTransaction({ id: 'second', outcome: 10, viewed: false })
    const third = makeTransaction({ id: 'third', outcome: 10, viewed: false })
    const store = makeStoreWithState(
      makeTestRootState(makeStore({ transaction: { first, second, third } }))
    )
    const getTransactions = () => store.getState().data.current.transaction

    store.dispatch(setTransactionsViewed(['first', 'second'], true))

    expect(getTransactions().first).toMatchObject({ viewed: true, outcome: 10 })
    expect(getTransactions().second).toMatchObject({
      viewed: true,
      outcome: 10,
    })
    expect(getTransactions().third).toBe(third)

    store.dispatch(undoClientCommand())
    expect(getTransactions()).toEqual({ first, second, third })
  })

  it('creates or reuses a named merchant when editing a transaction', () => {
    const store = makeStoreWithState(
      makeTestRootState(
        makeStore({
          user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
          transaction: { first: makeTransaction({ id: 'first', outcome: 10 }) },
          merchant: { shop: makeMerchant({ id: 'shop', title: 'Shop' }) },
        })
      )
    )
    const getCurrent = () => store.getState().data.current

    store.dispatch(
      applyChangesToTransaction({ id: 'first', payee: 'Kiosk' }, 'Kiosk')
    )
    expect(getCurrent().merchant[UUID].title).toBe('Kiosk')
    expect(getCurrent().transaction.first).toMatchObject({
      payee: 'Kiosk',
      merchant: UUID,
    })

    store.dispatch(
      applyChangesToTransaction({ id: 'first', payee: 'Shop' }, 'Shop')
    )
    expect(Object.keys(getCurrent().merchant).sort()).toEqual([UUID, 'shop'])
    expect(getCurrent().transaction.first).toMatchObject({
      payee: 'Shop',
      merchant: 'shop',
    })

    store.dispatch(undoClientCommand())
    expect(getCurrent().transaction.first.merchant).toBe(UUID)
    store.dispatch(undoClientCommand())
    expect(getCurrent().transaction.first.merchant).toBeNull()
    expect(getCurrent().merchant[UUID]).toBeUndefined()
  })
})
