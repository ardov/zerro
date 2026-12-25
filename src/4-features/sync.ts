import {
  canReadDictionaries,
  createDictionaryRun,
  dictionaryRetryBlocked,
  hasPendingDictionaries,
  scheduleDictionaryRecovery,
} from './dictionaryRecovery'
import { dictionaryRecoveryRequired } from '@/store/data/slice'
import { getSyncCursor } from '@/store/data/selectors'
import { getToken } from '@/store/token'
import { track } from '@/6-shared/analytics'
import {
  captureError,
  captureDataWarnings,
  captureReloadFailure,
} from '@/6-shared/diagnostics'
import {
  dictionaryWarningChanged,
  syncFinished,
  syncStarted,
  syncStatusChanged,
  type TLastSyncResult,
  type TSyncStatus,
} from '@/store/sync'
import { formatDate } from '@/6-shared/helpers/date'
import type { AppThunk, RootState } from '@/store'
import { sync } from '@/6-shared/api/syncDiff'
import {
  applyPushChunk,
  applyServerPatch,
  prepareClientSync,
  waitForPersistedReplica,
} from '@/store/data'
import type { TDataStore, TNormalizedPatch } from '@/6-shared/types'
import { measureRequestBytes } from '@/6-shared/api/zm-adapter'
import { zmPreferenceStorage } from '@/6-shared/api/zmPreferenceStorage'
import { refreshSelectedHistoryPoint } from '@/store/history'
import {
  beginPush,
  collectDictionaryGaps,
  isCursorOnly,
  getRootUserId,
  validateDataStore,
  applyPatch,
  reportableRecoveryReason,
  DEFAULT_PUSH_MAX_BYTES,
  drivePush,
  type TPushDriverPorts,
  type TPushEvent,
  type TPushOutcome,
  type TPushProgressRow,
} from '@/zerro-core/replica'

import { createEmptyDataStore } from '@/zerro-core/headless'

type TSyncRuntime = {
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
  /** Carried across a stop by the stopped state; halved by an HTTP 413. */
  maxBytes?: number
}

export const syncData =
  (runtime: TSyncRuntime = {}): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    if (syncIsBlocked(getState()) || dictionaryRetryBlocked(getState, true))
      return
    const sentAt = now(runtime)
    const maxBytes = runtime.maxBytes ?? DEFAULT_PUSH_MAX_BYTES
    let prepared: ReturnType<typeof beginPush>
    try {
      dispatch(prepareClientSync())
      prepared = beginPush(getState().data, sentAt, {
        maxBytes,
        measure: measureRequestBytes,
      })
    } catch (error) {
      console.error('Preparing sync failed', error)
      captureError(
        error instanceof Error ? error : new Error(getErrorMessage(error))
      )
      dispatch(syncFinished(failedResult(sentAt, getErrorMessage(error))))
      return
    }

    // An empty Outbox still performs the existing explicit refresh. This is
    // how a freshly authenticated replica gets its first canonical snapshot.
    if (!prepared) {
      if (getState().data.outbox.length) {
        dispatch(
          syncFinished(
            failedResult(sentAt, 'Pending changes produced no request')
          )
        )
        return
      }
      await dispatch(exchangeWithoutPush({ runtime }))
      return
    }

    dispatch(
      syncStatusChanged({
        status: sendingStatus(prepared.progress),
        openDetails: prepared.run.multiChunk,
      })
    )

    const dictionaries = createDictionaryRun(getState, true, 'push')
    let owned = getState().sync.status
    let enrich = false
    let outcome: TPushOutcome
    try {
      outcome = await drivePush(
        prepared,
        pushPorts(dispatch, getState, runtime, dictionaries, {
          enrich: () => {
            enrich = true
          },
          progress: status => {
            dispatch(syncStatusChanged({ status }))
            owned = getState().sync.status
          },
        })
      )
    } catch (error) {
      if (!dictionaries.isCurrent()) return
      // Nothing may leave the slice mid-push: a status that never returns to
      // rest blocks every later sync until the page is reloaded.
      console.error('Syncing failed', error)
      dispatch(syncFinished(failedResult(now(runtime), getErrorMessage(error))))
      return
    } finally {
      if (!dictionaries.isCurrent() && getState().sync.status === owned) {
        if (getState().data.checkingReceipt)
          dispatch(dictionaryRecoveryRequired('Replica changed'))
        dispatch(syncStatusChanged({ status: { kind: 'idle' } }))
      }
    }

    if (!dictionaries.isCurrent()) return
    if (outcome.kind === 'recovery') {
      dispatch(dictionaryRecoveryRequired(outcome.message))
      dispatch(
        syncFinished(
          failedResult(
            now(runtime),
            outcome.message,
            dictionaries.failure ?? 'validation'
          )
        )
      )
      return
    }
    if (outcome.kind === 'done') {
      track('sync_completed', { mode: 'update' })
      console.log(`✅ Data synced ${formatDate(new Date(), 'HH:mm:ss')}`)
      dispatch(syncFinished(successResult(now(runtime))))
      if (enrich) await dispatch(scheduleDictionaryRecovery(dictionaries))
      return
    }
    if (outcome.kind === 'abandoned') {
      console.warn('Syncing failed', outcome.message)
      dispatch(syncFinished(failedResult(now(runtime), outcome.message)))
      return
    }
    console.warn('Syncing failed', outcome.message)

    // An offline push with no delivery stays at rest; marking it stopped would disable undo, redo, and background pull.
    if (!outcome.multiChunk && !outcome.acceptedChunks) {
      dispatch(syncFinished(failedResult(now(runtime), stopMessage(outcome))))
      return
    }

    // A stop is the one state that needs the user, so it always shows itself,
    // including after a 413 turned a one-request run into a multi-Chunk one.
    dispatch(
      syncStatusChanged({
        openDetails: true,
        status: {
          kind: 'stopped',
          rows: outcome.progress,
          errorMessage: stopMessage(outcome),
          errorStatus: outcome.status ?? null,
          maxBytes: outcome.maxBytes,
        },
      })
    )
  }

function stopMessage(outcome: Extract<TPushOutcome, { kind: 'stopped' }>) {
  return outcome.itemTooLarge
    ? 'One sync item is too large for Zenmoney'
    : outcome.message
}

/** Retry the remaining outbox as a new push, carrying the reduced byte limit from HTTP 413. */
export const retryStoppedSync =
  (runtime: TSyncRuntime = {}): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    const status = getState().sync.status
    if (status.kind !== 'stopped') return
    await dispatch(syncData({ ...runtime, maxBytes: status.maxBytes }))
  }

export const continueSyncLater =
  (runtime: TSyncRuntime = {}): AppThunk =>
  (dispatch, getState) => {
    const status = getState().sync.status
    const message =
      status.kind === 'stopped' ? status.errorMessage : 'Sync stopped'
    dispatch(syncFinished(failedResult(now(runtime), message)))
  }

/** Background pulls update the replica without acknowledging local commands. */
export const refreshData = (): AppThunk =>
  exchangeWithoutPush({ fullReload: false })

export const reloadData = (): AppThunk =>
  exchangeWithoutPush({ fullReload: true })

function pushPorts(
  dispatch: Parameters<AppThunk>[0],
  getState: Parameters<AppThunk>[1],
  runtime: TSyncRuntime,
  dictionaries: ReturnType<typeof createDictionaryRun>,
  callbacks: { enrich: () => void; progress: (status: TSyncStatus) => void }
): TPushDriverPorts {
  return {
    now: () => now(runtime),
    sleep: milliseconds => sleep(runtime, milliseconds),
    readReplica: () => getState().data,
    send: async request => {
      if (!dictionaries.isCurrent())
        return { ok: false, message: 'Session changed', retryable: false }
      const response = await sync(
        getToken(getState()) || '',
        zmPreferenceStorage.get(),
        request
      )
      if (response.data) return { ok: true, patch: response.data }
      return {
        ok: false,
        message: response.error,
        status: response.status,
        retryAfterMs: response.retryAfterMs,
      }
    },
    commit: async ({ accepted, canonicalPatch }) => {
      if (!dictionaries.isCurrent())
        return { ok: false, message: 'Session changed' }
      dictionaries.observe(canonicalPatch)
      const previous = getState().data.base
      const gaps = canReadDictionaries(getState())
        ? collectDictionaryGaps(accepted.base, accepted.outbox, previous)
        : []
      const required = gaps.some(g => g.required)
      dispatch(applyPushChunk(accepted, required, canonicalPatch.deletion))
      await waitForPersistedReplica()
      if (getState().data.persistenceWarning) {
        return {
          ok: false,
          message: 'Accepted sync data could not be stored',
          recovery: required,
        }
      }
      if (!dictionaries.isCurrent())
        return { ok: false, message: 'Session changed' }
      if (required) {
        try {
          const result = await dictionaries.resolve(
            accepted.base,
            getState().data.outbox,
            previous
          )
          if (result.cancelled || result.required)
            return {
              ok: false,
              recovery: true,
              message: result.required ?? 'Replica changed',
            }
          dispatch(applyServerPatch(result.additions))
          await waitForPersistedReplica()
          if (!dictionaries.isCurrent() || getState().data.persistenceWarning)
            return {
              ok: false,
              message: 'Accepted sync data could not be stored',
              recovery: true,
            }
          if (result.warning) dispatch(dictionaryWarningChanged(result.warning))
        } catch {
          return {
            ok: false,
            recovery: true,
            message: 'Dictionary recovery failed',
          }
        }
      } else if (gaps.length) callbacks.enrich()
      captureDataWarnings(getState().data.base, 'push', previous)
      await dispatch(refreshSelectedHistoryPoint())
      return { ok: true, repaired: required }
    },
    report: event => {
      if (event.type !== 'done' && dictionaries.isCurrent())
        callbacks.progress(statusOfEvent(event))
    },
  }
}

function statusOfEvent(
  event: Exclude<TPushEvent, { type: 'done' }>
): TSyncStatus {
  if (event.type === 'sending') return sendingStatus(event.progress)
  if (event.type === 'waiting') {
    return {
      kind: 'pushing',
      phase: 'waiting',
      rows: event.progress,
      retryAt: event.retryAt,
      errorMessage: event.message,
      errorStatus: event.status ?? null,
    }
  }
  // A stop is decided by the outcome, which knows whether a retry is on
  // offer; the event only says the driver stopped sending.
  return sendingStatus(event.progress)
}

function sendingStatus(rows: TPushProgressRow[]): TSyncStatus {
  return {
    kind: 'pushing',
    phase: 'sending',
    rows,
    retryAt: null,
    errorMessage: null,
    errorStatus: null,
  }
}

function exchangeWithoutPush(
  options: { fullReload?: boolean; runtime?: TSyncRuntime } = {}
): AppThunk<Promise<void>> {
  return async (dispatch, getState) => {
    const runtime = options.runtime ?? {}
    const fullReload = options.fullReload ?? false
    const state = getState()
    const { journalRecoveryRequired, outboxRecoveryReason } = state.data
    if (
      state.sync.status.kind !== 'idle' ||
      outboxRecoveryReason !== null ||
      (journalRecoveryRequired && !fullReload)
    )
      return

    const manual = fullReload || !!options.runtime
    if (dictionaryRetryBlocked(getState, manual)) return
    const dictionaries = createDictionaryRun(
      getState,
      manual,
      fullReload ? 'full-reload' : 'pull'
    )
    const diff: TNormalizedPatch = {
      serverTimestamp: fullReload ? 0 : getSyncCursor(getState()),
    }
    dispatch(syncStarted())
    const owned = getState().sync.status
    try {
      const response = await sync(
        getToken(getState()) || '',
        zmPreferenceStorage.get(),
        diff
      )
      if (!dictionaries.isCurrent() || getState().data.base !== state.data.base)
        return
      if (!response.data) {
        if (fullReload) captureReloadFailure('request', response.status)
        const failure = fullReload
          ? reloadRequestFailure(response.status)
          : undefined
        dispatch(
          syncFinished(failedResult(now(runtime), response.error, failure))
        )
        return
      }
      const previous = getState().data.base
      const checkpoint =
        fullReload || (!diff.serverTimestamp && canReadDictionaries(state))
      const plan = await preparePull(
        getState,
        dictionaries,
        response.data,
        checkpoint
      )
      if (
        !dictionaries.isCurrent() ||
        getState().data.base !== previous ||
        plan.cancelled
      )
        return
      if (plan.required) {
        if (checkpoint || !plan.transient)
          dispatch(dictionaryRecoveryRequired(plan.required))
        dispatch(
          syncFinished(
            failedResult(
              now(runtime),
              plan.required,
              plan.failure ?? 'validation'
            )
          )
        )
        return
      }
      if (plan.warning || plan.clearWarning)
        dispatch(dictionaryWarningChanged(plan.warning))
      dispatch(
        applyServerPatch({
          ...response.data,
          preparedBase: plan.base,
          ...(checkpoint ? { fullReload: true } : {}),
        })
      )
      const {
        base,
        journalRecoveryRequired,
        journalRecoveryReason,
        outboxRecoveryReason,
      } = getState().data
      if (fullReload) {
        // The reducer preserves the accepted base when it rejects the incoming checkpoint.
        const observed = journalRecoveryReason
          ? applyPatch(createEmptyDataStore(), response.data)
          : base
        captureDataWarnings(observed, 'full-reload')
      } else {
        captureDataWarnings(base, 'pull', previous)
      }
      if (
        checkpoint &&
        (journalRecoveryRequired || outboxRecoveryReason !== null)
      ) {
        const kind = outboxRecoveryReason !== null ? 'outbox' : 'journal'
        const reason =
          outboxRecoveryReason ??
          journalRecoveryReason ??
          'Recovery is still required'
        captureError(
          new Error(
            `Full reload ${kind} recovery required: ${reportableRecoveryReason(reason)}`
          )
        )
        dispatch(syncFinished(failedResult(now(runtime), reason, 'validation')))
        return
      }
      await waitForPersistedReplica()
      if (getState().sync.status !== owned || state.token !== getState().token)
        return
      if (getState().data.persistenceWarning) {
        dispatch(
          syncFinished(failedResult(now(runtime), 'Could not save replica'))
        )
        return
      }
      await dispatch(refreshSelectedHistoryPoint())
      if (getState().sync.status !== owned || state.token !== getState().token)
        return
      track('sync_completed', { mode: fullReload ? 'update' : 'pull' })
      console.log(`✅ Data synced ${formatDate(new Date(), 'HH:mm:ss')}`)
      dispatch(syncFinished(successResult(now(runtime))))
      if (plan.enrich) await dispatch(scheduleDictionaryRecovery(dictionaries))
    } catch (error) {
      if (getState().sync.status !== owned) return
      const errorMessage = getErrorMessage(error)
      if (fullReload) captureReloadFailure('unexpected')
      else console.error('Syncing failed', error)
      const failure = fullReload ? 'unexpected' : undefined
      dispatch(syncFinished(failedResult(now(runtime), errorMessage, failure)))
    } finally {
      if (getState().sync.status === owned)
        dispatch(syncStatusChanged({ status: { kind: 'idle' } }))
    }
  }
}

type PullPlan = {
  base?: TDataStore
  required?: string | null
  failure?: TLastSyncResult['reloadFailure']
  transient?: boolean
  cancelled?: boolean
  warning?: 'tag' | 'country'
  clearWarning?: boolean
  enrich?: boolean
}

async function preparePull(
  getState: () => RootState,
  run: ReturnType<typeof createDictionaryRun>,
  patch: TNormalizedPatch,
  checkpoint: boolean
): Promise<PullPlan> {
  const { data } = getState()
  if (!canReadDictionaries(getState())) return {}
  run.observe(patch)
  const previous =
    checkpoint || hasPendingDictionaries(getState) ? undefined : data.base
  if (previous && isCursorOnly(patch)) return {}
  const base = applyPatch(
    checkpoint ? createEmptyDataStore() : data.base,
    patch
  )
  const owner = getRootUserId(base.user)
  if (
    !owner ||
    (checkpoint && !validateDataStore(base, { onDictionaryGap: () => {} }).ok)
  )
    return { base }
  const outbox = data.rootUserId && data.rootUserId !== owner ? [] : data.outbox
  const gaps = collectDictionaryGaps(base, outbox, previous)
  if (!gaps.length) {
    if (!previous) run.resolved()
    return { base, clearWarning: !previous }
  }
  if (!checkpoint && !gaps.some(g => g.required)) return { base, enrich: true }
  const result = await run.resolve(base, outbox, previous)
  return { ...result, clearWarning: !result.optional }
}

function syncIsBlocked(state: RootState): boolean {
  const kind = state.sync.status.kind
  return (
    kind === 'pulling' ||
    kind === 'pushing' ||
    state.data.outboxRecoveryReason !== null ||
    state.data.journalRecoveryRequired
  )
}

function now(runtime: TSyncRuntime): number {
  return runtime.now?.() ?? Date.now()
}

function sleep(runtime: TSyncRuntime, milliseconds: number): Promise<void> {
  if (runtime.sleep) return runtime.sleep(milliseconds)
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function successResult(finishedAt: number) {
  return { isSuccessful: true, finishedAt, errorMessage: null }
}

function reloadRequestFailure(
  status?: number
): TLastSyncResult['reloadFailure'] {
  if (status === 401 || status === 403) return 'access'
  if (status === 429) return 'busy'
  return status === undefined ? 'connection' : 'response'
}

function failedResult(
  finishedAt: number,
  errorMessage: string,
  reloadFailure?: TLastSyncResult['reloadFailure']
): TLastSyncResult {
  return { isSuccessful: false, finishedAt, errorMessage, reloadFailure }
}

function getErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 500) || 'Unknown sync failure'
}
