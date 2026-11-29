import { configureStore } from '@reduxjs/toolkit'
import { describe, it, expect } from 'vitest'
import { rootReducer } from '@/store/rootReducer'
import { makeTestRootState } from '@/store/testing'
import { undoClientCommand } from '@/store/data'
import {
  acceptPushChunk,
  beginPush,
  buildOutboxTransport,
  parseCommandOutbox,
  replayOutbox,
} from '@/zerro-core/replica'
import type { TNormalizedPatch } from '../../types'
import { createOpeningAdjustment } from './entitySettings'
import { createPosting, deleteTransactions } from './commands'
import {
  makeStore,
  makeAccount,
  makeTag,
  makeUser,
} from '../../support/testing/zenmoneyTestData'

describe('posting an opening balance adjustment', () => {
  it.each([120.75, -100.25])(
    'moves %s from the opening balance into one reversible transaction',
    opening => {
      const base = makeStore({
        user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
        account: {
          a: makeAccount({ id: 'a', balance: 300.5, startBalance: opening }),
        },
        tag:
          opening > 0
            ? { original: makeTag({ id: 'original', title: 'Correction' }) }
            : {},
      })
      const store = configureStore({
        reducer: rootReducer,
        preloadedState: makeTestRootState(base),
      })
      const input = {
        accountId: 'a',
        opening,
        instrument: 1,
        category:
          base.tag.original ?? makeTag({ id: 'draft', title: 'Корректировка' }),
        posting: {
          accountId: 'a',
          kind: opening > 0 ? ('income' as const) : ('expense' as const),
          amount: Math.abs(opening),
          tagIds: [opening > 0 ? 'original' : 'draft'],
          date: '2026-11-27' as const,
          comment: 'Edited in the transaction form',
          merchant: { title: 'Test merchant' },
        },
      }
      const receipt = store.dispatch(createOpeningAdjustment(input))!
      const { current, outbox } = store.getState().data
      expect(outbox).toHaveLength(1)
      expect(current.account.a).toMatchObject({
        startBalance: 0,
        balance: 300.5,
      })
      const tag = Object.values(current.tag)
      expect(tag).toHaveLength(1)
      expect(tag[0].title).toBe(opening > 0 ? 'Correction' : 'Корректировка')
      expect(current.transaction[receipt.transactionId]).toMatchObject({
        incomeAccount: 'a',
        outcomeAccount: 'a',
        tag: [tag[0].id],
        date: input.posting.date,
        comment: input.posting.comment,
        merchant: Object.keys(current.merchant)[0],
        income: opening > 0 ? opening : 0,
        outcome: opening < 0 ? -opening : 0,
      })
      expect(store.dispatch(createOpeningAdjustment(input))).toBeUndefined()
      store.dispatch(undoClientCommand())
      expect(store.getState().data.current).toEqual(base)
    }
  )

  it('moves the saved amount against a refreshed balance and only applies once', () => {
    const category = makeTag({ id: 'adjust', title: 'Adjustment' })
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: { a: makeAccount({ id: 'a', startBalance: 100, balance: 135 }) },
      tag: { [category.id]: category },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(base),
    })
    const receipt = store.dispatch(
      createOpeningAdjustment({
        accountId: 'a',
        opening: 100,
        instrument: 1,
        category,
        posting: {
          kind: 'income',
          amount: 100,
          accountId: 'a',
          tagIds: [category.id],
          date: '2026-11-27',
        },
      })
    )!
    const outbox = parseCommandOutbox(
      JSON.parse(JSON.stringify(store.getState().data.outbox))
    )
    const refreshed = {
      ...base,
      account: { a: { ...base.account.a, balance: 185, startBalance: 150 } },
    }
    const result = replayOutbox(refreshed, outbox)
    expect(result.account.a).toMatchObject({ startBalance: 50, balance: 185 })
    expect(result.transaction[receipt.transactionId].income).toBe(100)
    expect(
      buildOutboxTransport(refreshed, outbox, 1000)?.account?.[0].startBalance
    ).toBe(50)
    const withoutCategory = { ...refreshed, tag: {} }
    const withReplacement = replayOutbox(withoutCategory, outbox)
    const [replacement] = Object.values(withReplacement.tag)
    expect(replacement).toMatchObject({ title: category.title })
    expect(replacement.id).not.toBe(category.id)
    expect(withReplacement.transaction[receipt.transactionId].tag).toEqual([
      replacement.id,
    ])
    expect(withReplacement.account.a.balance).toBe(185)
    expect(replayOutbox(result, outbox)).toEqual(result)
    expect(buildOutboxTransport(result, outbox, 1000)).toBeUndefined()
  })

  it('keeps each adjustment together when a partial push stops and resumes', () => {
    const category = makeTag({ id: 'adjust', title: 'Adjustment' })
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: {
        a: makeAccount({ id: 'a', startBalance: 100, balance: 135 }),
        b: makeAccount({ id: 'b', startBalance: 200, balance: 275 }),
      },
      tag: { [category.id]: category },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(base),
    })
    const [firstId, secondId] = ['a', 'b'].map(
      accountId =>
        store.dispatch(
          createOpeningAdjustment({
            accountId,
            opening: base.account[accountId].startBalance,
            instrument: 1,
            category,
            posting: {
              kind: 'income',
              amount: base.account[accountId].startBalance,
              accountId,
              tagIds: [category.id],
              date: '2026-11-27',
            },
          })
        )!.transactionId
    )
    const outbox = store.getState().data.outbox
    const options = {
      maxBytes: 2,
      measure: ({ account, transaction }: TNormalizedPatch) =>
        (account?.length ?? 0) + (transaction?.length ?? 0),
    }
    const first = beginPush({ base, outbox }, 5000, options)!
    expect(first.request.account?.map(row => row.id)).toEqual(['a'])
    expect(first.request.transaction?.map(row => row.id)).toEqual([firstId])

    const accepted = acceptPushChunk({ base, outbox }, first, first.request)
    expect(accepted.next?.request.transaction?.map(row => row.id)).toEqual([
      secondId,
    ])
    const reloaded = parseCommandOutbox(
      JSON.parse(JSON.stringify(accepted.outbox))
    )
    const refreshed = {
      ...accepted.base,
      account: {
        ...accepted.base.account,
        b: { ...accepted.base.account.b, startBalance: 250, balance: 325 },
      },
    }
    expect(replayOutbox(refreshed, reloaded).account.b).toMatchObject({
      startBalance: 50,
      balance: 325,
    })
    const resumed = beginPush({ base: refreshed, outbox: reloaded }, 6000, {
      ...options,
      maxBytes: 1,
    })!
    expect(resumed.request.account).toEqual([
      expect.objectContaining({ id: 'b', startBalance: 50 }),
    ])
    expect(resumed.request.transaction?.map(row => row.id)).toEqual([secondId])

    const finished = acceptPushChunk(
      { base: refreshed, outbox: reloaded },
      resumed,
      resumed.request
    )
    expect(finished.outbox).toEqual([])
  })

  it('omits an unsent posting canceled on the other side of a balance adjustment', () => {
    const category = makeTag({ id: 'adjust', title: 'Adjustment' })
    const base = makeStore({
      user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
      account: { a: makeAccount({ id: 'a', startBalance: 100, balance: 135 }) },
      tag: { [category.id]: category },
    })
    const store = configureStore({
      reducer: rootReducer,
      preloadedState: makeTestRootState(base),
    })
    const discarded = store.dispatch(
      createPosting({
        kind: 'expense',
        accountId: 'a',
        amount: 8,
        date: '2026-11-27',
      })
    )!
    const adjustment = store.dispatch(
      createOpeningAdjustment({
        accountId: 'a',
        opening: 100,
        instrument: 1,
        category,
        posting: {
          kind: 'income',
          amount: 100,
          accountId: 'a',
          tagIds: [category.id],
          date: '2026-11-27',
        },
      })
    )!
    store.dispatch(deleteTransactions([discarded]))
    const outbox = store.getState().data.outbox
    const first = beginPush({ base, outbox }, 5000)!
    expect(first.request.transaction).toBeUndefined()
    const accepted = acceptPushChunk({ base, outbox }, first, first.request)
    expect(accepted.next?.request.transaction?.map(row => row.id)).toEqual([
      adjustment.transactionId,
    ])
  })

  it.each([
    { accountId: 'a', tagId: 'food', expectedTag: 'food', remaining: 100 },
    { accountId: 'b', tagId: 'draft', expectedTag: 'synced', remaining: 100 },
    { accountId: 'a', tagId: 'draft', expectedTag: 'synced', remaining: 60 },
  ])(
    'uses the edited account $accountId and category $tagId',
    ({ accountId, tagId, expectedTag, remaining }) => {
      const base = makeStore({
        user: { 1: makeUser({ id: 1, parent: null, currency: 1 }) },
        account: {
          a: makeAccount({ id: 'a', startBalance: 100 }),
          b: makeAccount({ id: 'b', startBalance: 0 }),
        },
        tag: {
          food: makeTag({ id: 'food', title: 'Food' }),
          synced: makeTag({ id: 'synced', title: 'Correction' }),
        },
      })
      const store = configureStore({
        reducer: rootReducer,
        preloadedState: makeTestRootState(base),
      })
      const receipt = store.dispatch(
        createOpeningAdjustment({
          accountId: 'a',
          opening: 100,
          instrument: 1,
          category: makeTag({ id: 'draft', title: 'Adjustment' }),
          posting: {
            kind: 'income',
            amount: 40,
            accountId,
            tagIds: [tagId],
            date: '2026-11-27',
          },
        })
      )!
      const { current } = store.getState().data
      expect(current.tag).toEqual(base.tag)
      expect(current.account.a.startBalance).toBe(remaining)
      expect(current.account.b.startBalance).toBe(0)
      expect(current.transaction[receipt.transactionId]).toMatchObject({
        incomeAccount: accountId,
        income: 40,
        tag: [expectedTag],
      })
    }
  )
})
