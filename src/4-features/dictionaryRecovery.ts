import type { AppThunk, RootState } from '@/store'
import type { TStartupRevision } from '@/6-shared/api/replicaStorage'
import {
  applyServerPatch,
  persistStartupDictionaries,
  waitForPersistedReplica,
} from '@/store/data'
import { refreshSelectedHistoryPoint } from '@/store/history'
import {
  dictionaryWarningChanged,
  syncStarted,
  syncStatusChanged,
  type TLastSyncResult,
} from '@/store/sync'
import { fetchDictionary } from '@/6-shared/api/syncDiff'
import { fakeToken, DiffRequestError } from '@/6-shared/api/zenmoney/fetchDiff'
import { zmPreferenceStorage } from '@/6-shared/api/zmPreferenceStorage'
import { captureError } from '@/6-shared/diagnostics'
import type { TDataStore, TNormalizedPatch } from '@/6-shared/types'
import {
  applyPatch,
  collectDictionaryGaps,
  dictionaryOrder,
  isDictionary,
  getRootUserId,
  resolveDictionaries,
  type TCommand,
  type TDictionary,
  type TDictionaryGap,
} from '@/zerro-core/replica'

type GetState = () => RootState
type Failure = TLastSyncResult['reloadFailure']
const minute = 60_000
const sessions = new WeakMap<GetState, ReturnType<typeof newSession>>()

function newSession(getState: GetState) {
  return {
    token: getState().token,
    endpoint: zmPreferenceStorage.get(),
    owner: getState().data.rootUserId,
    controller: new AbortController(),
    deleted: new Map<string, { object: TDictionary; id: string | number }>(),
    denied: false,
    missing: new Map<string, number>(),
    retryAt: 0,
    retryAfter: 0,
    failures: 0,
    reported: '',
    pending: false,
    startup: undefined as
      | { base: TDataStore; outbox: TCommand[]; revision: TStartupRevision }
      | undefined,
    rejected: false,
    lastFailure: undefined as Failure,
  }
}

export function cancelDictionaryRecovery(getState: GetState) {
  sessions.get(getState)?.controller.abort()
  sessions.delete(getState)
}

function sessionFor(getState: GetState) {
  const prior = sessions.get(getState)
  if (
    prior &&
    prior.token === getState().token &&
    prior.endpoint === zmPreferenceStorage.get() &&
    (prior.owner === null || prior.owner === getState().data.rootUserId)
  ) {
    if (prior.startup && prior.startup.base !== getState().data.base)
      prior.startup = undefined
    prior.owner = getState().data.rootUserId
    return prior
  }
  cancelDictionaryRecovery(getState)
  const session = newSession(getState)
  sessions.set(getState, session)
  return session
}

export function canReadDictionaries(state: RootState) {
  return !!state.token && state.token !== fakeToken
}

export function dictionaryRetryBlocked(getState: GetState, manual: boolean) {
  const session = sessionFor(getState)
  return (
    Date.now() <
    (manual || !session.rejected ? session.retryAfter : session.retryAt)
  )
}

function gapKey(gap: TDictionaryGap) {
  return [gap.target, gap.required, gap.targetId].join('/')
}

/** One bounded set of reads per exchange, shared across acknowledged chunks. */
export function createDictionaryRun(
  getState: GetState,
  manual = false,
  stage: 'local' | 'pull' | 'full-reload' | 'push' = 'local'
) {
  const session = sessionFor(getState)
  const { token, endpoint, controller } = session
  const responses = new Map<TDictionary, TNormalizedPatch | null>()
  let remainingMs = 10_000
  let failure: Failure
  let status: number | undefined
  const isCurrent = () =>
    !controller.signal.aborted &&
    getState().token === token &&
    zmPreferenceStorage.get() === endpoint &&
    (session.owner === null || getState().data.rootUserId === session.owner)

  async function read(
    key: TDictionary,
    gaps: TDictionaryGap[],
    cursor: number
  ) {
    if (responses.has(key)) return responses.get(key) ?? null
    if (
      !isCurrent() ||
      !token ||
      token === fakeToken ||
      cursor <= 0 ||
      !Number.isFinite(cursor)
    )
      return null
    if (globalThis.navigator?.onLine === false || remainingMs <= 0) {
      failure = 'connection'
      return null
    }
    if (session.denied) {
      failure = 'access'
      return null
    }
    if (Date.now() < (manual ? session.retryAfter : session.retryAt)) {
      failure ??= session.lastFailure ?? 'connection'
      return null
    }
    if (failure && (failure !== 'response' || (status && status >= 500)))
      return null
    if (
      !manual &&
      gaps.every(g => (session.missing.get(gapKey(g)) ?? 0) > Date.now())
    )
      return null
    responses.set(key, null)
    const start = Date.now()
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), remainingMs)
    try {
      const result = await fetchDictionary(
        token,
        endpoint,
        key,
        cursor,
        AbortSignal.any([controller.signal, timeout.signal])
      )
      if (!isCurrent() || timeout.signal.aborted) return null
      responses.set(key, result)
      session.failures = 0
      session.retryAt = 0
      session.lastFailure = undefined
      return result
    } catch (error) {
      if (!isCurrent()) return null
      const request = error instanceof DiffRequestError ? error : undefined
      status = request?.status
      const access = status === 401 || status === 403
      failure = access
        ? 'access'
        : status === 429
          ? 'busy'
          : timeout.signal.aborted ||
              error instanceof TypeError ||
              (request && !status)
            ? 'connection'
            : 'response'
      if (
        access ||
        status === 429 ||
        (status && status >= 500) ||
        failure === 'connection'
      ) {
        session.lastFailure = failure
        session.denied = access
        session.retryAfter = Date.now() + (request?.retryAfterMs ?? 0)
        session.retryAt = Math.max(
          session.retryAfter,
          Date.now() + minute * Math.min(15, 2 ** session.failures++)
        )
      }
      return null
    } finally {
      clearTimeout(timer)
      remainingMs -= Date.now() - start
    }
  }

  function observe(patch: TNormalizedPatch) {
    for (const row of patch.deletion ?? [])
      if (isDictionary(row.object))
        session.deleted.set(row.object + '/' + row.id, {
          object: row.object,
          id: row.id,
        })
    if (session.deleted.size)
      for (const key of dictionaryOrder)
        for (const row of patch[key] ?? [])
          session.deleted.delete(key + '/' + row.id)
  }
  function resolved() {
    session.pending = false
    session.reported = ''
    session.missing.clear()
    session.rejected = false
  }

  async function resolve(
    base: TDataStore,
    outbox: readonly TCommand[],
    previous?: TDataStore
  ) {
    const snapshot = getState().data
    const plan = (commands: readonly TCommand[]) =>
      resolveDictionaries(
        {
          base,
          outbox: commands,
          previous,
          deletion: [...session.deleted.values()],
        },
        (key, gaps) => read(key, gaps, base.serverTimestamp)
      )
    let result = await plan(outbox)
    // An edit may land while the network is in flight. Never restore an old
    // outbox or a category removed during that wait.
    let commands = outbox
    while (
      isCurrent() &&
      snapshot.outbox === outbox &&
      commands !== getState().data.outbox
    ) {
      commands = getState().data.outbox
      result = await plan(commands)
    }
    const cancelled = !isCurrent() || getState().data.base !== snapshot.base
    const { additions } = result
    const remaining = result.remaining.filter(
      g => g.required || !session.deleted.has(g.target + '/' + g.targetId)
    )
    const hard = remaining.find(g => g.required)
    let warning: 'country' | 'tag' | undefined
    if (!cancelled && canReadDictionaries(getState())) {
      const now = Date.now()
      const unresolved = new Set(remaining.map(gapKey))
      for (const [key, until] of session.missing)
        if (until <= now || (!previous && !unresolved.has(key)))
          session.missing.delete(key)
      for (const gap of remaining)
        if (responses.get(gap.target) && !failure)
          session.missing.set(gapKey(gap), now + 15 * minute)
      session.pending = remaining.length > 0
      session.rejected = !!hard
      const fingerprint = [...unresolved].sort().join('|')
      if (!remaining.length && !previous) resolved()
      else if (
        remaining.length &&
        session.reported !== fingerprint &&
        (hard || (!failure && responses.size))
      ) {
        session.reported = fingerprint
        if (!hard)
          warning = remaining.some(g => g.target === 'tag') ? 'tag' : 'country'
        captureError(
          new Error(
            `Dictionary recovery ${stage}: ${[...new Set(remaining.map(g => g.target))].join(',')} (${responses.size} requests, ${remaining.length} gaps, ${failure ?? 'missing'}, HTTP ${status ?? 'unknown'})`
          )
        )
      }
    }
    return {
      base: Object.keys(additions).length ? applyPatch(base, additions) : base,
      additions,
      cancelled,
      optional: remaining.some(g => !g.required),
      warning,
      required: hard
        ? `${hard.from}.${hard.field} → ${hard.target}.id (row.id=${hard.sourceId}, targetId=${hard.targetId})`
        : null,
      failure,
      transient:
        failure === 'connection' ||
        failure === 'busy' ||
        (failure === 'response' &&
          ((status ?? 0) >= 500 || session.retryAt > Date.now())),
    }
  }
  return {
    resolve,
    isCurrent,
    observe,
    manual,
    restoreTagDeletions(ids: readonly string[]) {
      for (const id of ids)
        session.deleted.set('tag/' + id, { object: 'tag', id })
    },
    resolved,
    get failure() {
      return failure
    },
  }
}

export function hasPendingDictionaries(getState: GetState) {
  return sessionFor(getState).pending
}

/** Opportunistic enrichment never sends local commands or emits a sync result. */
export const scheduleDictionaryRecovery =
  (
    existing?: ReturnType<typeof createDictionaryRun>,
    revision?: TStartupRevision
  ): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    const { data, sync } = getState()
    if (
      !canReadDictionaries(getState()) ||
      data.journalRecoveryRequired ||
      data.outboxRecoveryReason ||
      data.persistenceWarning ||
      !getRootUserId(data.base.user)
    )
      return
    const session = sessionFor(getState)
    // Keep the original revision across an offline startup and reconnect.
    if (revision)
      session.startup = { base: data.base, outbox: data.outbox, revision }
    else if (session.startup?.base !== data.base) session.startup = undefined
    const startup = session.startup
    session.pending = true
    if (
      sync.status.kind !== 'idle' ||
      globalThis.navigator?.onLine === false ||
      (existing?.manual ? session.retryAfter : session.retryAt) > Date.now()
    )
      return
    const gaps = collectDictionaryGaps(data.base, data.outbox)
    if (!gaps.length) {
      existing?.resolved()
      session.startup = undefined
      session.pending = false
      dispatch(dictionaryWarningChanged(undefined))
      return
    }
    if (
      gaps.some(g => g.required) ||
      (!existing?.manual &&
        gaps.every(g => (session.missing.get(gapKey(g)) ?? 0) > Date.now()))
    )
      return
    const run = existing ?? createDictionaryRun(getState)
    dispatch(syncStarted())
    const owned = getState().sync.status
    try {
      const result = await run.resolve(data.base, data.outbox)
      if (result.cancelled || result.required) return
      if (result.base !== data.base) {
        if (startup) {
          // Local edits are queued before this write. A different persisted
          // owner, journal head, cursor or queue means another tab won.
          const outbox = getState().data.outbox
          const expected = {
            headSequence: startup.revision.headSequence,
            outbox:
              outbox === startup.outbox ? startup.revision.outbox : outbox,
          }
          const current = () =>
            run.isCurrent() && getState().data.base === data.base
          const saved = await persistStartupDictionaries(dispatch, current, {
            before: data.base,
            after: result.base,
            expected,
            outbox: expected.outbox,
          })
          if (!saved || !current()) return
          dispatch(applyServerPatch({ persistedBase: result.base }))
          session.startup = result.optional
            ? {
                base: result.base,
                outbox: getState().data.outbox,
                revision: {
                  headSequence: expected.headSequence + 1,
                  outbox: getState().data.outbox,
                },
              }
            : undefined
        } else {
          dispatch(applyServerPatch(result.additions))
          await waitForPersistedReplica()
        }
        if (run.isCurrent() && !getState().data.persistenceWarning)
          await dispatch(refreshSelectedHistoryPoint())
      }
      if (run.isCurrent() && (result.warning || !result.optional))
        dispatch(dictionaryWarningChanged(result.warning))
    } catch {
      if (run.isCurrent())
        captureError(new Error('Dictionary enrichment failed'))
    } finally {
      if (getState().sync.status === owned)
        dispatch(syncStatusChanged({ status: { kind: 'idle' } }))
    }
  }
