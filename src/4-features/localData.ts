import type { AppThunk, AppDispatch, RootState } from '@/store'
import {
  dictionaryWarningChanged,
  syncFinished,
  syncStarted,
  syncStatusChanged,
} from '@/store/sync'
import { captureError, captureDataWarnings } from '@/6-shared/diagnostics'
import {
  clearPersistedLocalData,
  compactPersistedReplica,
  corruptOutboxDiscarded,
  discardPersistedOutbox,
  hydrateCorruptOutbox,
  hydrateCorruptReplica,
  hydrateRecoveryOutbox,
  hydrateReplica,
  persistRecoveryCheckpoint,
  persistStartupDictionaries,
  recoveryCheckpointPersisted,
} from '@/store/data'
import {
  replicaStorage,
  type TRecoveryReplica,
} from '@/6-shared/api/replicaStorage'
import {
  getRootUserId,
  replayOutbox,
  reportableRecoveryReason,
  validateDataStore,
} from '@/zerro-core/replica'
import {
  cancelDictionaryRecovery,
  createDictionaryRun,
  hasPendingDictionaries,
  scheduleDictionaryRecovery,
} from './dictionaryRecovery'

type TStartup = {
  dispatch: AppDispatch
  getState: () => RootState
  run: ReturnType<typeof createDictionaryRun>
  isCurrent: () => boolean
}
const loads = new WeakMap<
  () => RootState,
  { run: TStartup['run']; promise: Promise<void> }
>()
// Only the unchanged, blocked state from this startup may be rehydrated on reconnect.
const interrupted = new WeakSet<RootState['data']>()

export const retryDictionariesOnline =
  (): AppThunk<Promise<void>> => async (dispatch, getState) => {
    const { sync, data } = getState()
    if (sync.status.kind !== 'idle' || !hasPendingDictionaries(getState)) return
    if (!data.journalRecoveryRequired)
      return dispatch(scheduleDictionaryRecovery())
    if (data.base.serverTimestamp || !interrupted.has(data)) return
    dispatch(syncStarted())
    const active = getState().sync.status
    try {
      await dispatch(loadLocalData(true))
    } finally {
      if (getState().sync.status === active)
        dispatch(syncStatusChanged({ status: { kind: 'idle' } }))
    }
  }

export const loadLocalData =
  (reconnect = false): AppThunk<Promise<void>> =>
  (dispatch, getState) => {
    const active = loads.get(getState)
    if (active?.run.isCurrent()) return active.promise
    const initial = getState().data
    const run = createDictionaryRun(getState, reconnect)
    const isCurrent = () =>
      run.isCurrent() &&
      getState().data.base === initial.base &&
      getState().data.outbox === initial.outbox
    const promise = readLocalData({
      dispatch,
      getState,
      run,
      isCurrent,
    }).finally(() => {
      if (loads.get(getState)?.run === run) loads.delete(getState)
    })
    loads.set(getState, { run, promise })
    return promise
  }

async function readLocalData(startup: TStartup) {
  const { dispatch, isCurrent } = startup
  // Only hydration decides whether recovery is necessary. Compaction failure must not trigger a full reload.
  try {
    if (!(await hydrateCurrent(startup))) return
  } catch (error) {
    if (!isCurrent()) return
    const reason = error instanceof Error ? error.message : String(error)
    console.warn('[journal-recovery]', {
      source: 'indexeddb-journal',
      reason: reportableRecoveryReason(reason),
    })
    reportLocalRecovery('journal', reason)
    let recovery: TRecoveryReplica | null
    try {
      recovery = await replicaStorage.loadOutboxForRecovery()
      if (!isCurrent()) return
    } catch (outboxError) {
      if (!isCurrent()) return
      console.warn('Could not preserve the persisted outbox', outboxError)
      const outboxReason =
        outboxError instanceof Error ? outboxError.message : String(outboxError)
      reportLocalRecovery('outbox', outboxReason)
      dispatch(
        hydrateCorruptReplica({
          rootUserId: null,
          journalReason: reason,
          outboxReason,
        })
      )
      return
    }
    if (recovery?.outbox.status === 'corrupt') {
      reportLocalRecovery('outbox', recovery.outbox.reason)
      dispatch(
        hydrateCorruptReplica({
          rootUserId: recovery.rootUserId,
          journalReason: reason,
          outboxReason: recovery.outbox.reason,
        })
      )
      return
    }
    dispatch(
      hydrateRecoveryOutbox({
        rootUserId: recovery?.rootUserId ?? null,
        outbox: recovery?.outbox.commands ?? [],
        reason,
      })
    )
    return
  }
  await compactPersistedReplica()
}

async function hydrateCurrent({
  dispatch,
  getState,
  run,
  isCurrent,
}: TStartup): Promise<boolean> {
  let loaded = await replicaStorage.loadCurrent()
  // One re-read if a concurrent tab committed during the request. The same
  // run reuses its dictionary responses and never writes to a new owner.
  for (let attempt = 0; loaded && isCurrent(); attempt++) {
    const { rootUserId, outbox, dictionaries } = loaded
    let { base } = loaded
    const owner = getState().data.rootUserId
    if (owner !== null && owner !== rootUserId) return false
    if (outbox.status === 'corrupt') {
      reportLocalRecovery('outbox', outbox.reason)
      dispatch(
        hydrateCorruptOutbox({ rootUserId, base, reason: outbox.reason })
      )
      return false
    }
    if (loaded.deletedTagIds) run.restoreTagDeletions(loaded.deletedTagIds)
    const commands = outbox.commands
    if (dictionaries && !dictionaries.optional) {
      const result = await run.resolve(base, commands)
      if (!isCurrent() || result.cancelled) return false
      if (result.required) {
        dispatch(
          hydrateRecoveryOutbox({
            rootUserId,
            outbox: commands,
            reason: result.required,
          })
        )
        if (result.failure === 'connection') interrupted.add(getState().data)
        dispatch(
          syncFinished({
            finishedAt: Date.now(),
            isSuccessful: false,
            errorMessage: result.required,
            reloadFailure: result.failure ?? 'validation',
          })
        )
        return false
      }
      const validation = validateDataStore(result.base)
      if (!validation.ok) throw new Error(validation.reason)
      if (commands.length) {
        const current = validateDataStore(replayOutbox(result.base, commands))
        if (!current.ok) throw new Error(current.reason)
      }
      const saved = await persistStartupDictionaries(dispatch, isCurrent, {
        before: base,
        after: result.base,
        outbox: commands,
        expected: dictionaries,
        checkpointReason: 'recovery',
      })
      if (!isCurrent()) return false
      if (saved === false && attempt === 0) {
        loaded = await replicaStorage.loadCurrent()
        if (loaded?.rootUserId !== rootUserId) return false
        continue
      }
      if (!saved) {
        dispatch(
          hydrateRecoveryOutbox({
            rootUserId,
            outbox: commands,
            reason:
              saved === false
                ? 'Local data changed during recovery'
                : 'Could not save recovered data',
          })
        )
        return false
      }
      base = result.base
      if (result.warning) dispatch(dictionaryWarningChanged(result.warning))
    }
    captureDataWarnings(base, 'local')
    dispatch(hydrateReplica({ rootUserId, base, outbox: commands }))
    if (dictionaries?.optional)
      void dispatch(scheduleDictionaryRecovery(undefined, dictionaries))
    return true
  }
  return false
}

export const clearLocalData = (): AppThunk<Promise<void>> => (_, getState) => {
  if (getState().token) cancelDictionaryRecovery(getState)
  return clearPersistedLocalData()
}

export const discardCorruptOutbox =
  (): AppThunk<Promise<void>> => async (dispatch, getState) => {
    const { outboxRecoveryReason } = getState().data
    if (outboxRecoveryReason === null) return
    await discardPersistedOutbox()
    dispatch(corruptOutboxDiscarded())
    const { base, journalRecoveryRequired, rootUserId } = getState().data
    if (
      journalRecoveryRequired &&
      rootUserId !== null &&
      getRootUserId(base.user) === rootUserId
    ) {
      const validation = validateDataStore(base)
      if (!validation.ok) {
        dispatch(
          hydrateRecoveryOutbox({
            rootUserId,
            outbox: [],
            reason: validation.reason,
          })
        )
        reportLocalRecovery('journal', validation.reason)
        return
      }
      await persistRecoveryCheckpoint(base)
      dispatch(recoveryCheckpointPersisted())
    }
  }

function reportLocalRecovery(kind: 'journal' | 'outbox', reason: string) {
  // Send the diagnostic only, never the snapshot or queued commands.
  captureError(
    new Error(
      `Local ${kind} recovery required: ${reportableRecoveryReason(reason)}`
    )
  )
}
