import 'fake-indexeddb/auto'
import { configureStore } from '@reduxjs/toolkit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TNormalizedPatch, TUser } from '@/6-shared/types'
import { captureError, captureDataWarnings } from '@/6-shared/diagnostics'
import { replicaStorage } from '@/6-shared/api/replicaStorage'
import { rootReducer } from '@/store/rootReducer'
import { setToken } from '@/store/token'
import {
  hydrateRecoveryOutbox,
  redoClientCommand,
  undoClientCommand,
} from '@/store/data'
import {
  replicaPersistenceMiddleware,
  resetReplicaPersistenceForTests,
  waitForPersistedReplica,
} from '@/store/data/replicaPersistence'
import { applyPatch } from '@/zerro-core/replica'
import { testOperations } from '@/zerro-core/support/testing/commandTestData'
import {
  makeAccount,
  makeBudget,
  makeInstrument,
  makeMerchant,
  makeStore,
  makeTag,
  makeTransaction,
  makeUser,
} from '@/zerro-core/support/testing/zenmoneyTestData'
import {
  discardCorruptOutbox,
  loadLocalData,
  retryDictionariesOnline,
} from './localData'
import { refreshData, reloadData, syncData } from './sync'

const { syncMock, fetchDictionary } = vi.hoisted(() => ({
  syncMock: vi.fn(),
  fetchDictionary: vi.fn(),
}))
vi.mock('@/6-shared/api/syncDiff', () => ({ sync: syncMock, fetchDictionary }))
vi.mock('@/6-shared/analytics', () => ({ track: vi.fn() }))
vi.mock('@/6-shared/diagnostics', () => ({
  captureError: vi.fn(),
  captureDataWarnings: vi.fn(),
}))
vi.mock('@/6-shared/api/replicaStorage', async importOriginal => {
  const actual =
    await importOriginal<typeof import('@/6-shared/api/replicaStorage')>()
  return {
    ...actual,
    replicaStorage: actual.createReplicaStorage('replica-recovery-test'),
  }
})

beforeEach(async () => {
  resetReplicaPersistenceForTests()
  vi.clearAllMocks()
  await replicaStorage.clear()
})

afterEach(async () => {
  await waitForPersistedReplica()
  vi.restoreAllMocks()
})

function newApp() {
  return configureStore({
    reducer: rootReducer,
    middleware: getDefault => getDefault().concat(replicaPersistenceMiddleware),
  })
}

function familyResponse(country: TUser['country']): TNormalizedPatch {
  return {
    serverTimestamp: 100_000,
    instrument: [makeInstrument({ id: 1 })],
    country: [{ id: 1, title: 'United States', currency: 1, domain: null }],
    user: [
      makeUser({
        id: 7,
        parent: null,
        currency: 1,
        country,
        countryCode: 'GB',
      }),
      makeUser({ id: 8, parent: 7, currency: 1, country, countryCode: 'BY' }),
    ],
    account: [
      makeAccount({ id: 'cash', user: 7, title: 'Cash' }),
      makeAccount({ id: 'debt', user: 7, type: 'debt' }),
    ],
  }
}

const company = {
  id: 12,
  changed: 150_000,
  title: 'Bank',
  fullTitle: null,
  www: null,
  country: 999,
  countryCode: null,
  deleted: false,
}

const pending = {
  issuedAt: 10,
  operations: testOperations({ account: [{ id: 'cash', title: 'Wallet' }] }),
}

async function seed(country: TUser['country'], outbox = [pending]) {
  const base = applyPatch(makeStore(), familyResponse(country))
  await replicaStorage.commitCanonical({
    before: base,
    after: base,
    outbox: [],
    pushed: false,
    checkpointReason: 'full-sync',
  })
  await replicaStorage.saveOutbox(7, outbox)
  return base
}

describe('dictionary recovery during hydration', () => {
  const country = { id: 999, title: 'Country', currency: 1, domain: null }
  const queuedCurrency = {
    issuedAt: 42,
    operations: testOperations({ account: [{ id: 'cash', instrument: 777 }] }),
  }
  function connectedApp() {
    const app = newApp()
    app.dispatch(setToken('test-token'))
    return app
  }

  it('repairs a persisted category and its parent before hydration and reopens offline with local edits', async () => {
    const before = await seed(1)
    const after = applyPatch(before, {
      transaction: [
        makeTransaction({
          user: 7,
          incomeAccount: 'cash',
          outcomeAccount: 'cash',
          tag: ['fruit'],
        }),
      ],
    })
    await replicaStorage.commitCanonical({
      before,
      after,
      outbox: [pending],
      pushed: false,
    })
    const app = connectedApp()
    const fruit = makeTag({ id: 'fruit', user: 7, parent: 'food' })
    const food = makeTag({ id: 'food', user: 7 })
    fetchDictionary.mockResolvedValueOnce({
      serverTimestamp: 200_000,
      tag: [fruit, food],
    })
    await app.dispatch(loadLocalData())
    expect(fetchDictionary.mock.calls.map(call => call[2])).toEqual(['tag'])
    expect(app.getState().data).toMatchObject({
      base: { tag: { fruit, food }, serverTimestamp: 100_000 },
      outbox: [pending],
      current: { account: { cash: { title: 'Wallet' } } },
      journalRecoveryRequired: false,
    })
    expect(captureError).not.toHaveBeenCalled()
    expect(syncMock).not.toHaveBeenCalled()
    const reopened = newApp()
    await reopened.dispatch(loadLocalData())
    expect(reopened.getState().data.current).toEqual(
      app.getState().data.current
    )
    reopened.dispatch(undoClientCommand())
    expect(reopened.getState().data.current.account.cash.title).toBe('Cash')
    expect(
      (await replicaStorage.listHistory({ limit: 1 })).entries[0]
    ).toMatchObject({ kind: 'checkpoint', reason: 'recovery' })
  })

  it('does not reintroduce a deleted budget category from a forced response after a restart', async () => {
    await seed(1)
    const app = connectedApp()
    await app.dispatch(loadLocalData())
    const deletion = { object: 'tag', id: 'old', stamp: 150_000, user: 7 }
    syncMock.mockResolvedValueOnce({
      data: {
        serverTimestamp: 150_000,
        deletion: [deletion],
        budget: [makeBudget({ id: '2026-01-01#old', user: 7, tag: 'old' })],
      },
    })
    await app.dispatch(syncData())
    expect((await replicaStorage.loadCurrent())?.deletedTagIds).toEqual(['old'])
    const reopened = connectedApp()
    await reopened.dispatch(loadLocalData())
    await vi.waitFor(() =>
      expect(reopened.getState().sync.status.kind).toBe('idle')
    )
    expect(fetchDictionary).not.toHaveBeenCalled()
    expect(reopened.getState().data.base.tag.old).toBeUndefined()
    const old = makeTag({ id: 'old', user: 7 })
    syncMock.mockResolvedValueOnce({
      data: { serverTimestamp: 160_000, tag: [old] },
    })
    await reopened.dispatch(refreshData())
    expect(reopened.getState().data.base.tag.old).toEqual(old)
    expect((await replicaStorage.loadCurrent())?.deletedTagIds).toBeUndefined()
  })

  it('lists only the repaired push and reopens with its acknowledged commands retired', async () => {
    await seed(1)
    const app = connectedApp()
    await app.dispatch(loadLocalData())
    const payment = makeTransaction({
      user: 7,
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      tag: ['fruit'],
    })
    const fruit = makeTag({ id: 'fruit', user: 7 })
    syncMock.mockResolvedValueOnce({
      data: {
        serverTimestamp: 150_000,
        account: [makeAccount({ id: 'cash', user: 7, title: 'Wallet' })],
        transaction: [payment],
      },
    })
    let visibleBeforeRepair: number[] = []
    fetchDictionary.mockImplementationOnce(async () => {
      visibleBeforeRepair = (
        await replicaStorage.listHistory({ limit: 10 })
      ).entries.map(e => e.sequence)
      return { tag: [fruit] }
    })
    await app.dispatch(syncData())
    expect(visibleBeforeRepair).toEqual([1])
    const page = await replicaStorage.listHistory({ limit: 1 })
    expect(page.entries).toMatchObject([
      {
        sequence: 3,
        pushed: true,
        transition: {
          upsert: {
            account: [{ id: 'cash' }],
            transaction: [{ id: payment.id }],
            tag: [{ id: 'fruit' }],
          },
        },
      },
    ])
    expect(
      (await replicaStorage.listHistory({ limit: 10 })).entries.map(
        e => e.sequence
      )
    ).toEqual([3, 1])
    const reopened = newApp()
    await reopened.dispatch(loadLocalData())
    expect(reopened.getState().data).toMatchObject({
      outbox: [],
      journalRecoveryRequired: false,
      current: { tag: { fruit }, transaction: { tr: payment } },
    })
    expect(await replicaStorage.loadHistoricalState(3)).toEqual(
      reopened.getState().data.base
    )
    expect(syncMock).toHaveBeenCalledOnce()
  })

  async function openWithMissingCountry() {
    const before = await seed(1)
    const after = applyPatch(before, { company: [company] })
    await replicaStorage.commitCanonical({
      before,
      after,
      outbox: [pending],
      pushed: false,
    })
    const app = connectedApp()
    const response = Promise.withResolvers<TNormalizedPatch>()
    fetchDictionary.mockReturnValueOnce(response.promise)
    await app.dispatch(loadLocalData())
    return { app, response }
  }

  it.each(['outbox', 'owner', 'cursor'])(
    'drops background enrichment if another tab changes the %s',
    async change => {
      const { app, response } = await openWithMissingCountry()
      const before = app.getState().data.base
      if (change === 'outbox') await replicaStorage.saveOutbox(7, [])
      if (change === 'cursor')
        await replicaStorage.commitCanonical({
          before,
          after: { ...before, serverTimestamp: 500_000 },
          outbox: [pending],
          pushed: false,
        })
      if (change === 'owner') {
        const after = applyPatch(makeStore(), {
          ...familyResponse(1),
          user: [makeUser({ id: 9, parent: null, currency: 1 })],
          account: [makeAccount({ id: 'debt', type: 'debt', user: 9 })],
        })
        await replicaStorage.commitCanonical({
          before,
          after,
          outbox: [],
          pushed: false,
        })
      }
      const latest = await replicaStorage.loadCurrent()
      response.resolve({ country: [country] })
      await vi.waitFor(() =>
        expect(app.getState().sync.status.kind).toBe('idle')
      )
      expect(await replicaStorage.loadCurrent()).toEqual(latest)
      expect(app.getState().data.base).toBe(before)
      expect(app.getState().data.persistenceWarning).toBeNull()
    }
  )

  it('opens the bank immediately and preserves edits while its country loads in the background', async () => {
    const { app, response } = await openWithMissingCountry()
    app.dispatch(undoClientCommand())
    expect(app.getState().data.current.company[company.id]).toEqual(company)
    expect(app.getState().data.journalRecoveryRequired).toBe(false)
    expect(app.getState().data.base.country[country.id]).toBeUndefined()
    response.resolve({ country: [country] })
    await vi.waitFor(() => expect(app.getState().sync.status.kind).toBe('idle'))
    const stored = await replicaStorage.loadCurrent()
    expect(stored?.base.country[country.id]).toEqual(country)
    expect(stored?.outbox).toEqual({ status: 'ready', commands: [] })
    app.dispatch(redoClientCommand())
    expect(app.getState().data.current.account.cash.title).toBe('Wallet')
    expect(captureError).not.toHaveBeenCalled()
  })

  it('coalesces concurrent startup reads and repairs a blocked offline startup once on reconnect', async () => {
    await seed(999)
    const app = connectedApp()
    fetchDictionary.mockRejectedValueOnce(new TypeError('Network unavailable'))
    await Promise.all([
      app.dispatch(loadLocalData()),
      app.dispatch(loadLocalData()),
    ])
    expect(fetchDictionary).toHaveBeenCalledOnce()
    expect(app.getState().data.journalRecoveryRequired).toBe(true)
    fetchDictionary.mockResolvedValueOnce({ country: [country] })
    await app.dispatch(retryDictionariesOnline())
    await app.dispatch(retryDictionariesOnline())
    expect(fetchDictionary).toHaveBeenCalledTimes(2)
    expect(app.getState().sync.status.kind).toBe('idle')
    expect(app.getState().data).toMatchObject({
      base: { country: { 999: country } },
      journalRecoveryRequired: false,
      outbox: [pending],
    })
    expect(syncMock).not.toHaveBeenCalled()
  })

  it('repairs a reference introduced only by a pending command without acknowledging it', async () => {
    await seed(1, [queuedCurrency])
    const app = connectedApp()
    fetchDictionary.mockResolvedValueOnce({
      instrument: [makeInstrument({ id: 777 })],
    })
    await app.dispatch(loadLocalData())
    expect(app.getState().data).toMatchObject({
      outbox: [queuedCurrency],
      outboxRecoveryReason: null,
      journalRecoveryRequired: false,
      base: { account: { cash: { instrument: 1 } } },
      current: { account: { cash: { instrument: 777 } } },
    })
    expect((await replicaStorage.loadCurrent())?.outbox).toEqual({
      status: 'ready',
      commands: [queuedCurrency],
    })
  })

  it('does not quarantine pending commands or write a checkpoint when Zenmoney cannot supply their reference', async () => {
    await seed(1, [queuedCurrency])
    const app = connectedApp()
    fetchDictionary.mockResolvedValueOnce({ instrument: [] })
    await app.dispatch(loadLocalData())
    expect(app.getState().data).toMatchObject({
      outbox: [queuedCurrency],
      outboxRecoveryReason: null,
      journalRecoveryRequired: true,
    })
    expect(
      (await replicaStorage.listHistory({ limit: 2 })).entries
    ).toHaveLength(1)
    expect(captureError).toHaveBeenCalledOnce()
  })

  it('re-reads a concurrently edited queue and reuses the fetched rows without another request', async () => {
    await seed(999, [])
    const app = connectedApp()
    fetchDictionary.mockImplementationOnce(async () => {
      await replicaStorage.saveOutbox(7, [pending])
      return { country: [country] }
    })
    await app.dispatch(loadLocalData())
    expect(fetchDictionary).toHaveBeenCalledOnce()
    expect(app.getState().data.current.account.cash.title).toBe('Wallet')
    expect((await replicaStorage.loadCurrent())?.outbox).toEqual({
      status: 'ready',
      commands: [pending],
    })
  })

  it('ignores a late response from a previous login', async () => {
    await seed(999)
    const app = connectedApp()
    fetchDictionary.mockImplementationOnce(async () => {
      app.dispatch(setToken('different-token'))
      return { country: [country] }
    })
    await app.dispatch(loadLocalData())
    expect(app.getState().data.rootUserId).toBeNull()
    expect(
      (await replicaStorage.listHistory({ limit: 2 })).entries
    ).toHaveLength(1)
    expect(captureError).not.toHaveBeenCalled()
  })

  it('leaves the repair unaccepted when its checkpoint cannot be saved', async () => {
    await seed(999)
    const app = connectedApp()
    fetchDictionary.mockResolvedValueOnce({ country: [country] })
    vi.spyOn(replicaStorage, 'commitCanonical').mockRejectedValueOnce(
      new Error('quota exceeded')
    )
    await app.dispatch(loadLocalData())
    expect(app.getState().data).toMatchObject({
      base: { serverTimestamp: 0 },
      outbox: [pending],
      persistenceWarning: 'quota exceeded',
      journalRecoveryRequired: true,
    })
    expect(fetchDictionary).toHaveBeenCalledOnce()
  })

  it('does not start a repair while the command envelope is corrupt', async () => {
    await seed(999)
    await replicaStorage.saveOutbox(7, [{ broken: true } as never])
    const app = connectedApp()
    await app.dispatch(loadLocalData())
    expect(fetchDictionary).not.toHaveBeenCalled()
    expect(app.getState().data.outboxRecoveryReason).toBeTruthy()
    expect(app.getState().data.journalRecoveryRequired).toBe(true)
  })
})

describe('replica recovery across persisted reloads', () => {
  it('shows the failing transaction locally and updates the reason after a full reload', async () => {
    const transaction = makeTransaction({
      id: 'purchase',
      user: 7,
      incomeAccount: 'cash',
      outcomeAccount: 'cash',
      opOutcomeInstrument: -1,
    })
    const response = { ...familyResponse(null), transaction: [transaction] }
    const base = applyPatch(makeStore(), response)
    await replicaStorage.commitCanonical({
      before: base,
      after: base,
      outbox: [],
      pushed: false,
      checkpointReason: 'full-sync',
    })
    const app = newApp()
    await app.dispatch(loadLocalData())
    const path = 'transaction[0].opOutcomeInstrument'
    const invalidId = `${path} has type number (expected non-negative integer)`
    expect(app.getState().data.journalRecoveryReason).toBe(
      `${invalidId} (row.id="purchase", opOutcomeInstrument=-1, target=instrument.id)`
    )
    expect(captureError).toHaveBeenCalledWith(
      new Error(`Local journal recovery required: ${invalidId}`)
    )

    Reflect.deleteProperty(transaction, 'opOutcomeInstrument')
    syncMock.mockResolvedValueOnce({ data: response })
    await app.dispatch(reloadData())
    expect(app.getState().sync.lastResult?.reloadFailure).toBe('validation')
    expect(app.getState().data.journalRecoveryReason).toBe(
      `${path} is missing (expected number) (row.id="purchase", opOutcomeInstrument=<missing>, target=instrument.id)`
    )
    expect(captureError).toHaveBeenCalledWith(
      new Error(
        `Full reload journal recovery required: ${path} is missing (expected number)`
      )
    )
  })

  it.each([undefined, null, 999])(
    'preserves a merchant with user %s through local load, recovery, pull and push',
    async user => {
      const merchant = makeMerchant({ id: 'shop', user, title: 'Shop' })
      if (user === undefined) delete merchant.user
      const response = {
        ...familyResponse(null),
        merchant: [merchant],
        transaction: [
          makeTransaction({
            id: 'purchase',
            user: 7,
            merchant: 'shop',
            incomeAccount: 'cash',
            outcomeAccount: 'cash',
            outcome: 10,
          }),
        ],
      }
      const base = applyPatch(makeStore(), response)
      await replicaStorage.commitCanonical({
        before: base,
        after: base,
        outbox: [],
        pushed: false,
        checkpointReason: 'full-sync',
      })
      await replicaStorage.saveOutbox(7, [pending])
      const app = newApp()
      await app.dispatch(loadLocalData())
      expect(app.getState().data).toMatchObject({
        journalRecoveryRequired: false,
        outboxRecoveryReason: null,
        outbox: [pending],
        current: {
          merchant: { shop: merchant },
          transaction: { purchase: { merchant: 'shop' } },
          account: { cash: { title: 'Wallet' } },
        },
      })
      expect(captureDataWarnings).toHaveBeenCalledWith(base, 'local')
      app.dispatch(undoClientCommand())
      expect(app.getState().data.current.account.cash.title).toBe('Cash')
      app.dispatch(redoClientCommand())
      expect(app.getState().data.current.account.cash.title).toBe('Wallet')

      app.dispatch(
        hydrateRecoveryOutbox({
          rootUserId: 7,
          outbox: [pending],
          reason: 'previous merchant owner validation',
        })
      )
      syncMock.mockResolvedValueOnce({ data: response })
      await app.dispatch(reloadData())
      await waitForPersistedReplica()
      expect(app.getState().sync.lastResult?.isSuccessful).toBe(true)
      expect(captureDataWarnings).toHaveBeenCalledWith(base, 'full-reload')
      const reopened = newApp()
      await reopened.dispatch(loadLocalData())
      expect(reopened.getState().data.current.merchant.shop).toEqual(merchant)
      expect(
        reopened.getState().data.current.transaction.purchase.merchant
      ).toBe('shop')
      expect(reopened.getState().data.outbox).toEqual([pending])

      syncMock.mockResolvedValueOnce({ data: { serverTimestamp: 200_000 } })
      await reopened.dispatch(refreshData())
      expect(captureDataWarnings).toHaveBeenCalledWith(
        reopened.getState().data.base,
        'pull',
        expect.anything()
      )
      syncMock.mockImplementationOnce(async (_token, _endpoint, patch) => ({
        data: { ...patch, serverTimestamp: 300_000 },
      }))
      await reopened.dispatch(syncData())
      await waitForPersistedReplica()
      expect(reopened.getState().sync.lastResult?.isSuccessful).toBe(true)
      expect(reopened.getState().data.outbox).toEqual([])
      expect(reopened.getState().data.current.merchant.shop).toEqual(merchant)
      expect(captureDataWarnings).toHaveBeenCalledWith(
        reopened.getState().data.base,
        'push',
        expect.anything()
      )
      expect(captureError).not.toHaveBeenCalled()
    }
  )

  it('keeps an unknown company country across a pull, restart and full reload', async () => {
    const patch = { serverTimestamp: 200_000, company: [company] }
    await seed(1)
    const app = newApp()
    await app.dispatch(loadLocalData())
    syncMock.mockResolvedValueOnce({ data: patch })
    await app.dispatch(refreshData())
    await waitForPersistedReplica()

    const reopened = newApp()
    await reopened.dispatch(loadLocalData())
    expect(reopened.getState().data).toMatchObject({
      journalRecoveryRequired: false,
      current: {
        company: { 12: company },
        account: { cash: { title: 'Wallet' } },
      },
    })

    syncMock.mockResolvedValueOnce({ data: { ...familyResponse(1), ...patch } })
    await reopened.dispatch(reloadData())
    expect(reopened.getState().sync.lastResult?.isSuccessful).toBe(true)
    expect(reopened.getState().data.base.company[12]).toEqual(company)
    expect(reopened.getState().data.outbox).toEqual([pending])
  })

  it('loads a family with null countries and preserves pending edits through reload and undo/redo', async () => {
    await seed(null)
    const app = newApp()
    await app.dispatch(loadLocalData())
    expect(app.getState().data).toMatchObject({
      journalRecoveryRequired: false,
      outboxRecoveryReason: null,
      outbox: [pending],
      current: {
        user: { 7: { country: null }, 8: { country: null, parent: 7 } },
        account: { cash: { title: 'Wallet' } },
      },
    })
    app.dispatch(undoClientCommand())
    expect(app.getState().data.current.account.cash.title).toBe('Cash')
    app.dispatch(redoClientCommand())
    expect(app.getState().data.current.account.cash.title).toBe('Wallet')

    syncMock.mockResolvedValueOnce({ data: familyResponse(null) })
    await app.dispatch(reloadData())
    await waitForPersistedReplica()
    const reopened = newApp()
    await reopened.dispatch(loadLocalData())
    expect(reopened.getState().data).toMatchObject({
      journalRecoveryRequired: false,
      outboxRecoveryReason: null,
      outbox: [pending],
      current: { account: { cash: { title: 'Wallet' } } },
    })
    expect(captureError).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'rejects an invalid full snapshot without overwriting data or blaming the outbox (recovering: %s)',
    async recovering => {
      const base = await seed(1)
      const historyBefore = await replicaStorage.listHistory({ limit: 10 })
      const app = newApp()
      await app.dispatch(loadLocalData())
      if (recovering) {
        app.dispatch(
          hydrateRecoveryOutbox({
            rootUserId: 7,
            outbox: [pending],
            reason: 'previous invalid snapshot',
          })
        )
      }
      syncMock.mockResolvedValueOnce({
        data: { ...familyResponse(999), serverTimestamp: 200_000 },
      })

      await app.dispatch(reloadData())
      await waitForPersistedReplica()
      expect(app.getState().data).toMatchObject({
        base,
        outbox: [pending],
        journalRecoveryRequired: true,
        journalRecoveryReason:
          'user[0].country references a missing entity (row.id=7, country=999, target=country.id)',
        outboxRecoveryReason: null,
      })
      expect(app.getState().sync.lastResult?.isSuccessful).toBe(false)
      expect(captureError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(
            'user[0].country references a missing entity'
          ),
        })
      )
      expect(await replicaStorage.listHistory({ limit: 10 })).toEqual(
        historyBefore
      )
      expect(await replicaStorage.loadCurrent()).toMatchObject({
        base,
        outbox: { status: 'ready', commands: [pending] },
      })

      syncMock.mockResolvedValueOnce({ data: familyResponse(1) })
      await app.dispatch(reloadData())
      await waitForPersistedReplica()
      expect(app.getState().sync.lastResult?.isSuccessful).toBe(true)
      const reopened = newApp()
      await reopened.dispatch(loadLocalData())
      expect(reopened.getState().data).toMatchObject({
        journalRecoveryRequired: false,
        outboxRecoveryReason: null,
        outbox: [pending],
        current: { account: { cash: { title: 'Wallet' } } },
      })
    }
  )

  it('quarantines only the outbox when its replay is invalid and persists the valid family snapshot after explicit discard', async () => {
    const broken = {
      issuedAt: 10,
      operations: testOperations({
        account: [{ id: 'cash', instrument: 999 }],
      }),
    }
    await seed(1, [broken])
    const app = newApp()
    app.dispatch(
      hydrateRecoveryOutbox({
        rootUserId: 7,
        outbox: [broken],
        reason: 'broken checkpoint',
      })
    )
    syncMock.mockResolvedValueOnce({ data: familyResponse(null) })
    await app.dispatch(reloadData())
    await waitForPersistedReplica()
    expect(app.getState().data).toMatchObject({
      journalRecoveryRequired: true,
      outboxRecoveryReason:
        'account[0].instrument references a missing entity (row.id="cash", instrument=999, target=instrument.id)',
      outbox: [],
      current: { account: { cash: { instrument: 1 } } },
    })
    expect(app.getState().sync.lastResult?.isSuccessful).toBe(false)
    expect(await replicaStorage.loadOutboxForRecovery()).toMatchObject({
      outbox: { status: 'ready', commands: [broken] },
    })
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'account[0].instrument references a missing entity'
        ),
      })
    )

    await app.dispatch(discardCorruptOutbox())
    const reopened = newApp()
    await reopened.dispatch(loadLocalData())
    expect(reopened.getState().data).toMatchObject({
      journalRecoveryRequired: false,
      outboxRecoveryReason: null,
      outbox: [],
      current: { user: { 7: { country: null }, 8: { country: null } } },
    })
  })
})
