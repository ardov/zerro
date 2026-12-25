import { configureStore } from '@reduxjs/toolkit'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { rootReducer } from '@/store/rootReducer'
import { appendClientCommand, applyServerPatch, resetData } from '@/store/data'
import { syncReset } from '@/store/sync'
import { setToken } from '@/store/token'
import { captureError } from '@/6-shared/diagnostics'
import { fetchDictionary, sync } from '@/6-shared/api/syncDiff'
import { DiffRequestError } from '@/6-shared/api/zenmoney/fetchDiff'
import {
  makeAccount,
  makeBudget,
  makeInstrument,
  makeTag,
  makeTransaction,
  makeUser,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import { testOperations } from '@/zerro-core/support/testing/commandTestData'
import { refreshData, reloadData, syncData } from './sync'
import { cancelDictionaryRecovery } from './dictionaryRecovery'
vi.mock('@/6-shared/api/syncDiff', () => ({
  sync: vi.fn(),
  fetchDictionary: vi.fn(),
}))
vi.mock('@/6-shared/analytics', () => ({ track: vi.fn() }))
vi.mock('@/6-shared/diagnostics', () => ({
  captureError: vi.fn(),
  captureDataWarnings: vi.fn(),
  captureReloadFailure: vi.fn(),
}))

const fetchRows = vi.mocked(fetchDictionary)
const exchange = vi.mocked(sync)
beforeEach(() => vi.resetAllMocks())
afterEach(() => vi.useRealTimers())
const initial = {
  serverTimestamp: 100_000,
  user: [makeUser({ id: 1, parent: null, currency: 1, country: null })],
  account: [
    makeAccount({ id: 'cash' }),
    makeAccount({ id: 'debt', type: 'debt' }),
  ],
  instrument: [makeInstrument({ id: 1 })],
}
const payment = makeTransaction({ tag: ['child'], outcomeAccount: 'cash' })
const child = makeTag({ id: 'child', parent: 'parent' })
const parent = makeTag({ id: 'parent' })
const company = {
  id: 2,
  changed: 5,
  title: 'Bank',
  www: null,
  fullTitle: null,
  deleted: false,
  countryCode: null,
  country: 3,
}
const country = { id: 3, title: 'Country', currency: 4, domain: null }
function app(seed = true) {
  const store = configureStore({ reducer: rootReducer })
  store.dispatch(setToken('test'))
  if (seed) store.dispatch(applyServerPatch(initial))
  return store
}
function edit(title: string) {
  return appendClientCommand({
    issuedAt: 42,
    operations: testOperations({ account: [{ id: 'cash', title }] }),
  })
}

it('loads a bank, its country, currency and category ancestors once during first login', async () => {
  const store = app(false)
  exchange.mockResolvedValueOnce({
    data: {
      ...initial,
      account: [makeAccount({ id: 'cash', company: 2 }), initial.account[1]],
      transaction: [payment],
    },
  })
  fetchRows.mockImplementation(
    async (_token, _endpoint, key) =>
      ({
        company: { company: [company] },
        country: { country: [country] },
        instrument: { instrument: [makeInstrument({ id: 4 })] },
        tag: { tag: [parent, child, makeTag({ id: 'unused' })] },
      })[key]
  )
  await store.dispatch(refreshData())
  expect(fetchRows.mock.calls.map(args => args[2]).sort()).toEqual([
    'company',
    'country',
    'instrument',
    'tag',
  ])
  expect(store.getState().data.base).toMatchObject({
    serverTimestamp: 100_000,
    company: { 2: company },
    country: { 3: country },
    instrument: { 4: { id: 4 } },
    transaction: { tr: payment },
  })
  expect(store.getState().data.base.tag).toEqual({ child, parent })
  expect(captureError).not.toHaveBeenCalled()
  expect(store.getState().sync.lastResult?.isSuccessful).toBe(true)
})

it('preserves local edits during a read and only advances the cursor of the ordinary exchange', async () => {
  const store = app()
  exchange
    .mockResolvedValueOnce({
      data: { serverTimestamp: 120_000, transaction: [payment] },
    })
    .mockResolvedValueOnce({ data: { serverTimestamp: 140_000 } })
  fetchRows.mockImplementationOnce(async () => {
    store.dispatch(edit('Saved'))
    return { serverTimestamp: 135_000, tag: [parent, child] }
  })
  await store.dispatch(refreshData())
  expect(store.getState().data.current.account.cash.title).toBe('Saved')
  expect(store.getState().data.base.account.cash.title).not.toBe('Saved')
  expect(store.getState().data.outbox).toHaveLength(1)
  const accountMap = store.getState().data.current.account
  await store.dispatch(refreshData())
  expect(store.getState().data.current.account).toBe(accountMap)
  expect(exchange.mock.calls[1][2]).toEqual({ serverTimestamp: 119_000 })
  expect(fetchRows).toHaveBeenCalledOnce()
})

it('rejects a mandatory unresolved reference without publishing the partial diff or losing commands, then reloads', async () => {
  const store = app()
  store.dispatch(edit('Kept'))
  const before = store.getState().data
  exchange.mockResolvedValueOnce({
    data: { serverTimestamp: 120_000, transaction: [payment] },
  })
  fetchRows.mockResolvedValueOnce({ tag: [] })
  await store.dispatch(refreshData())
  expect(store.getState().data.base).toBe(before.base)
  expect(store.getState().data.journalRecoveryRequired).toBe(true)
  expect(store.getState().data.outbox).toEqual(before.outbox)
  expect(captureError).toHaveBeenCalledOnce()
  expect(vi.mocked(captureError).mock.calls[0][0].message).not.toContain(
    'child'
  )
  exchange.mockResolvedValueOnce({
    data: { ...initial, transaction: [payment] },
  })
  fetchRows.mockResolvedValueOnce({ tag: [child, parent] })
  await store.dispatch(reloadData())
  expect(store.getState().data.journalRecoveryRequired).toBe(false)
  expect(store.getState().data.current.account.cash.title).toBe('Kept')
  expect(store.getState().data.base.tag.child).toEqual(child)
})

it('keeps an optional miss usable and suppresses repeated reads and warnings until expiry', async () => {
  const store = app()
  exchange.mockResolvedValue({
    data: { serverTimestamp: 120_000, company: [company] },
  })
  fetchRows.mockResolvedValue({ country: [] })
  await store.dispatch(refreshData())
  expect(store.getState().data.base.company[2]).toEqual(company)
  expect(store.getState().sync.dictionaryWarning).toBe('country')
  expect(store.getState().data.journalRecoveryRequired).toBe(false)
  await store.dispatch(refreshData())
  expect(fetchRows).toHaveBeenCalledOnce()
  expect(captureError).toHaveBeenCalledOnce()
})

it('honours Retry-After even for a manual reload, then retries', async () => {
  vi.useFakeTimers()
  const store = app()
  exchange.mockResolvedValue({ data: { ...initial, transaction: [payment] } })
  fetchRows
    .mockRejectedValueOnce(new DiffRequestError('busy', 429, 120_000))
    .mockResolvedValueOnce({ tag: [child, parent] })
  await store.dispatch(reloadData())
  expect(store.getState().sync.lastResult?.reloadFailure).toBe('busy')
  await store.dispatch(reloadData())
  expect(exchange).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(120_000)
  await store.dispatch(reloadData())
  expect(store.getState().data.base.tag.child).toEqual(child)
})

it('ignores a stale response after a session reset', async () => {
  const store = app()
  exchange.mockResolvedValueOnce({
    data: { serverTimestamp: 120_000, transaction: [payment] },
  })
  fetchRows.mockImplementationOnce(async () => {
    store.dispatch((_, getState) => cancelDictionaryRecovery(getState))
    store.dispatch(resetData())
    store.dispatch(setToken(null))
    return { tag: [child, parent] }
  })
  await store.dispatch(refreshData())
  expect(store.getState().data.base.serverTimestamp).toBe(0)
  expect(store.getState().data.base.tag).toEqual({})
})

it.each([true, false])(
  'retires accepted commands before dictionary reads and never resends them (found=%s)',
  async found => {
    const store = app()
    store.dispatch(edit('Sent'))
    exchange.mockResolvedValueOnce({
      data: {
        serverTimestamp: 120_000,
        transaction: [payment],
        account: [makeAccount({ id: 'cash', title: 'Sent' })],
      },
    })
    fetchRows.mockImplementationOnce(async () => {
      expect(store.getState().data.outbox).toHaveLength(0)
      expect(store.getState().data.current.transaction.tr).toBeUndefined()
      return { tag: found ? [child, parent] : [] }
    })
    await store.dispatch(syncData())
    expect(fetchRows).toHaveBeenCalledOnce()
    expect(exchange).toHaveBeenCalledOnce()
    expect(store.getState().data.outbox).toHaveLength(0)
    expect(store.getState().data.journalRecoveryRequired).toBe(!found)
    expect(store.getState().sync.status.kind).toBe('idle')
    expect(store.getState().data.current.transaction.tr).toEqual(
      found ? payment : undefined
    )
  }
)

it('respects explicit category deletions in the last push and later enrichment', async () => {
  const store = app()
  store.dispatch(
    applyServerPatch({
      tag: [parent],
      budget: [makeBudget({ id: '2026-01-01#parent', tag: 'parent' })],
    })
  )
  store.dispatch(edit('Saved'))
  exchange.mockResolvedValueOnce({
    data: {
      serverTimestamp: 120_000,
      deletion: [{ object: 'tag', id: 'parent', stamp: 120_000, user: 1 }],
    },
  })
  fetchRows.mockResolvedValue({ tag: [parent] })
  await store.dispatch(syncData())
  expect(fetchRows).not.toHaveBeenCalled()
  exchange.mockResolvedValueOnce({ data: { serverTimestamp: 125_000 } })
  await store.dispatch(refreshData())
  expect(store.getState().data.base.tag.parent).toBeUndefined()
  expect(fetchRows).not.toHaveBeenCalled()
})

it('does not re-enter pushing when a retry sleep finishes after logout', async () => {
  const store = app()
  store.dispatch(edit('Sent'))
  exchange.mockResolvedValueOnce({ error: 'offline', status: 503 })
  await store.dispatch(
    syncData({
      sleep: async () => {
        store.dispatch((_, getState) => cancelDictionaryRecovery(getState))
        store.dispatch(syncReset())
        store.dispatch(resetData())
        store.dispatch(setToken(null))
      },
    })
  )
  expect(store.getState().sync.status.kind).toBe('idle')
  expect(exchange).toHaveBeenCalledOnce()
})

it('does not treat a temporary failure during a mandatory read as corruption', async () => {
  const store = app()
  exchange.mockResolvedValue({
    data: { serverTimestamp: 123_000, transaction: [payment] },
  })
  fetchRows.mockRejectedValueOnce(new DiffRequestError('busy', 503))
  await store.dispatch(refreshData())
  expect(store.getState().data.journalRecoveryRequired).toBe(false)
  expect(store.getState().data.base.serverTimestamp).toBe(100_000)
  await store.dispatch(refreshData())
  expect(exchange).toHaveBeenCalledOnce()
})

it('does not let denied optional lookups stop ordinary pulls', async () => {
  const store = app()
  exchange
    .mockResolvedValueOnce({
      data: { serverTimestamp: 101_000, company: [company] },
    })
    .mockResolvedValueOnce({ data: { serverTimestamp: 125_000 } })
  fetchRows.mockRejectedValueOnce(new DiffRequestError('access', 403))
  await store.dispatch(refreshData())
  await store.dispatch(refreshData())
  expect(store.getState().data.base.serverTimestamp).toBe(125_000)
  expect(fetchRows).toHaveBeenCalledOnce()
})

it('clears the warning on delivery and respects a later explicit deletion', async () => {
  const store = app()
  exchange
    .mockResolvedValueOnce({
      data: { serverTimestamp: 101_000, company: [company] },
    })
    .mockResolvedValueOnce({
      data: {
        serverTimestamp: 113_000,
        country: [{ ...country, currency: 1 }],
      },
    })
    .mockResolvedValueOnce({
      data: {
        serverTimestamp: 120_000,
        deletion: [{ object: 'country', id: 3, stamp: 120_000, user: 1 }],
      },
    })
  fetchRows.mockResolvedValueOnce({ country: [] })
  await store.dispatch(refreshData())
  await store.dispatch(refreshData())
  expect(store.getState().sync.dictionaryWarning).toBeUndefined()
  await store.dispatch(refreshData())
  expect(fetchRows).toHaveBeenCalledOnce()
})

it('bounds a stalled request and releases the active status', async () => {
  vi.useFakeTimers()
  const store = app()
  exchange.mockResolvedValueOnce({
    data: { ...initial, transaction: [payment] },
  })
  fetchRows.mockImplementationOnce(
    (_token, _endpoint, _key, _cursor, signal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason))
      )
  )
  const request = store.dispatch(reloadData())
  await vi.advanceTimersByTimeAsync(10_001)
  await request
  expect(store.getState().sync.lastResult?.reloadFailure).toBe('connection')
  expect(store.getState().sync.status.kind).toBe('idle')
})

it('replans only the unsent prefix and reuses a category read after the last chunk', async () => {
  const store = app()
  store.dispatch(
    appendClientCommand({
      issuedAt: 42,
      operations: testOperations({
        account: [
          { id: 'cash', title: 'Sent' },
          { id: 'debt', title: 'Debt' },
        ],
      }),
    })
  )
  const extra = makeTag({ id: 'extra' })
  const sent: string[] = []
  exchange.mockImplementation(async (_token, _endpoint, request) => {
    const rows = request.account ?? []
    sent.push(...rows.map(row => row.id))
    if (sent.length === 1) {
      store.dispatch(edit('Later'))
      return {
        data: { ...request, serverTimestamp: 120_000, transaction: [payment] },
      }
    }
    return {
      data: {
        ...request,
        serverTimestamp: 130_000,
        budget: [makeBudget({ id: '2026-01-01#extra', tag: 'extra' })],
      },
    }
  })
  fetchRows.mockResolvedValue({ tag: [parent, child, extra] })
  await store.dispatch(syncData({ maxBytes: 1 }))
  expect(sent.sort()).toEqual(['cash', 'debt'])
  expect(exchange).toHaveBeenCalledTimes(2)
  expect(fetchRows).toHaveBeenCalledOnce()
  expect(store.getState().data.base.tag).toEqual({ child, parent, extra })
  expect(store.getState().data.outbox).toHaveLength(1)
  expect(store.getState().data.base.account.cash.title).toBe('Sent')
  expect(store.getState().data.current.account.cash.title).toBe('Later')
})

it('preserves working data during a rate-limited optional lookup followed by a required one', async () => {
  const store = app()
  exchange
    .mockResolvedValueOnce({
      data: { serverTimestamp: 110_000, company: [company] },
    })
    .mockResolvedValueOnce({
      data: { serverTimestamp: 120_000, transaction: [payment] },
    })
  fetchRows.mockRejectedValueOnce(new TypeError('offline'))
  await store.dispatch(refreshData())
  await store.dispatch(refreshData())
  expect(store.getState().data.base.serverTimestamp).toBe(110_000)
  expect(store.getState().data.journalRecoveryRequired).toBe(false)
  expect(store.getState().sync.lastResult?.reloadFailure).toBe('connection')
})

it.each([403, 200])(
  'shows a definitive missing-category error for HTTP %s and accepts an ordinary full retry',
  async status => {
    const store = app()
    exchange
      .mockResolvedValueOnce({
        data: { serverTimestamp: 120_000, transaction: [payment] },
      })
      .mockResolvedValueOnce({
        data: { ...initial, transaction: [payment], tag: [parent, child] },
      })
    fetchRows.mockRejectedValueOnce(new DiffRequestError('rejected', status))
    await store.dispatch(refreshData())
    expect(store.getState().data.journalRecoveryRequired).toBe(true)
    expect(store.getState().sync.lastResult?.reloadFailure).toBe(
      status === 403 ? 'access' : 'response'
    )
    await store.dispatch(reloadData())
    expect(store.getState().data.journalRecoveryRequired).toBe(false)
    expect(store.getState().data.base.tag.child).toEqual(child)
    expect(fetchRows).toHaveBeenCalledOnce()
  }
)
