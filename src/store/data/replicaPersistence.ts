import type { Middleware } from '@reduxjs/toolkit'
import type { TDataStore } from '@/6-shared/types'
import type { TCommand } from '@/zerro-core/replica'
import {
  replicaStorage,
  type TCanonicalCommit,
} from '@/6-shared/api/replicaStorage'
import {
  acceptClientPushChunk,
  appendClientCommand,
  editClientCommand,
  persistenceFailed,
  applyServerPatch,
  redoClientCommand,
  resetData,
  restoreOutboxPosition,
  undoClientCommand,
} from './slice'

type TReplicaStateSource = {
  data: {
    rootUserId: number | null
    current: TDataStore
    base: TDataStore
    outbox: TCommand[]
    checkingReceipt?: boolean
    journalRecoveryRequired: boolean
    outboxRecoveryReason: string | null
  }
}

let saveQueue: Promise<unknown> = Promise.resolve()
let persistenceGeneration = 0
let primaryWritesDisabled = false
let waitingOutboxSave: {
  rootUserId: number
  outbox: TCommand[]
  started: boolean
  queue: Promise<unknown>
} | null = null

export const replicaPersistenceMiddleware: Middleware =
  api => next => action => {
    const before = api.getState() as TReplicaStateSource
    const beforeBase = before.data.base
    const beforeRootUserId = before.data.rootUserId
    const recoveryRequired = before.data.journalRecoveryRequired
    const result = next(action)
    const after = api.getState() as TReplicaStateSource

    // Read recovery before and after the action. Never overwrite a quarantined outbox; journal recovery permits its resolving rebase.
    const outboxQuarantined =
      before.data.outboxRecoveryReason !== null ||
      after.data.outboxRecoveryReason !== null
    const recovering =
      before.data.journalRecoveryRequired || after.data.journalRecoveryRequired
    if (
      primaryWritesDisabled ||
      resetData.match(action) ||
      outboxQuarantined ||
      (recovering && !applyServerPatch.match(action))
    )
      return result

    if (applyServerPatch.match(action)) {
      if (action.payload.persistedBase) return result
      if (after.data.rootUserId === null || after.data.journalRecoveryRequired)
        return result
      const checkpointReason = recoveryRequired
        ? 'recovery'
        : action.payload.fullReload
          ? 'full-sync'
          : beforeRootUserId === null
            ? 'full-sync'
            : undefined
      enqueuePrimary(api.dispatch, async () => {
        await replicaStorage.commitCanonical({
          before: beforeBase,
          deletion: action.payload.deletion,
          after: after.data.base,
          outbox: after.data.outbox,
          pushed: !!before.data.checkingReceipt,
          checkpointReason,
        })
        // Retention is secondary: a failed pass only postpones it and must
        // never mark the primary write as failed.
        await replicaStorage
          .compactOneBatch()
          .catch(error =>
            console.warn('Failed to compact replica history', error)
          )
      })
      return result
    }

    if (acceptClientPushChunk.match(action)) {
      if (after.data.rootUserId === null) return result
      enqueuePrimary(api.dispatch, async () => {
        await replicaStorage.commitCanonical({
          before: beforeBase,
          deletion: action.payload.deletion,
          after: after.data.base,
          outbox: after.data.outbox,
          pushed: true,
          ...(after.data.checkingReceipt && { pendingDictionaries: true }),
        })
        // Keep the last usable point until the receipt can be displayed.
        if (after.data.checkingReceipt) return
        await replicaStorage
          .compactOneBatch()
          .catch(error =>
            console.warn('Failed to compact replica history', error)
          )
      })
      return result
    }

    if (
      !after.data.checkingReceipt &&
      isOutboxMutation(action) &&
      after.data.rootUserId !== null
    ) {
      const rootUserId = after.data.rootUserId
      const outbox = [...after.data.outbox]
      // A colour drag edits the outbox every frame: refresh the save still
      // waiting at the tail of the queue instead of queuing one per frame.
      const waiting = waitingOutboxSave
      if (
        waiting?.queue === saveQueue &&
        !waiting.started &&
        waiting.rootUserId === rootUserId
      ) {
        waiting.outbox = outbox
        return result
      }
      const save = { rootUserId, outbox, started: false, queue: saveQueue }
      enqueuePrimary(api.dispatch, () => {
        save.started = true
        return replicaStorage.saveOutbox(save.rootUserId, save.outbox)
      })
      save.queue = saveQueue
      waitingOutboxSave = save
    }
    return result
  }

/** Invalidate old-session writes before clearing both stores. Reject on failure so a new login cannot inherit stale data. */
export function clearPersistedLocalData(): Promise<void> {
  persistenceGeneration += 1
  const clear = saveQueue
    .catch(() => undefined)
    .then(() => replicaStorage.clear())
  saveQueue = clear.catch(error =>
    console.error('Failed to clear local replica data', error)
  )
  return clear
}

/** Replaces an unreadable durable outbox only after the user explicitly
 * confirms that those local commands may be discarded. */
export function discardPersistedOutbox(): Promise<void> {
  const generation = persistenceGeneration
  const discard = saveQueue
    .catch(() => undefined)
    .then(async () => {
      if (generation !== persistenceGeneration) return
      await replicaStorage.discardOutbox()
    })
  saveQueue = discard.catch(error =>
    console.error('Failed to discard corrupt replica outbox', error)
  )
  return discard
}

/** Persist the recovered snapshot after quarantine; normal middleware intentionally skipped it. */
export function persistRecoveryCheckpoint(snapshot: TDataStore): Promise<void> {
  const generation = persistenceGeneration
  const recovery = saveQueue
    .catch(() => undefined)
    .then(async () => {
      if (generation !== persistenceGeneration) return
      await replicaStorage.commitCanonical({
        before: snapshot,
        after: snapshot,
        outbox: [],
        pushed: false,
        checkpointReason: 'recovery',
      })
      await replicaStorage
        .compactOneBatch()
        .catch(error =>
          console.warn('Failed to compact recovered replica history', error)
        )
    })
  saveQueue = recovery.catch(error =>
    console.error('Failed to persist recovered replica', error)
  )
  return recovery
}

/** Persist cold recovery against the version read at startup before publishing its result. */
export async function persistStartupDictionaries(
  dispatch: (action: ReturnType<typeof persistenceFailed>) => unknown,
  isCurrent: () => boolean,
  commit: Pick<
    TCanonicalCommit,
    'before' | 'after' | 'outbox' | 'checkpointReason'
  > &
    Required<Pick<TCanonicalCommit, 'expected'>>
): Promise<boolean | undefined> {
  let saved: boolean | undefined
  enqueuePrimary(dispatch, async () => {
    if (!isCurrent()) return
    saved = await replicaStorage.commitCanonical({
      ...commit,
      pushed: false,
    })
  })
  await waitForPersistedReplica()
  return saved
}

/** Startup retention is best effort. Failure only postpones compaction. */
export function compactPersistedReplica(): Promise<void> {
  const generation = persistenceGeneration
  saveQueue = saveQueue
    .catch(() => undefined)
    .then(async () => {
      if (generation !== persistenceGeneration) return
      await replicaStorage.compactOneBatch()
    })
    .catch(error =>
      console.warn('Failed to compact replica history at startup', error)
    )
  return saveQueue.then(() => undefined)
}

/** Read barrier for history: a selected point is checked only after the
 * canonical commit and its bounded retention pass have both settled. */
export function waitForPersistedReplica(): Promise<void> {
  return saveQueue.catch(() => undefined).then(() => undefined)
}

export function resetReplicaPersistenceForTests(): void {
  saveQueue = Promise.resolve()
  waitingOutboxSave = null
  persistenceGeneration = 0
  primaryWritesDisabled = false
}

function enqueuePrimary(
  dispatch: (action: ReturnType<typeof persistenceFailed>) => unknown,
  write: () => Promise<unknown>
): void {
  const generation = persistenceGeneration
  saveQueue = saveQueue
    .catch(() => undefined)
    .then(async () => {
      if (generation !== persistenceGeneration || primaryWritesDisabled) return
      await write()
    })
    .catch(error => {
      if (generation !== persistenceGeneration || primaryWritesDisabled) return
      primaryWritesDisabled = true
      const reason = error instanceof Error ? error.message : String(error)
      console.error('Failed to persist Core replica', error)
      dispatch(persistenceFailed({ reason }))
    })
}

function isOutboxMutation(action: unknown): boolean {
  return (
    appendClientCommand.match(action) ||
    editClientCommand.match(action) ||
    undoClientCommand.match(action) ||
    redoClientCommand.match(action) ||
    restoreOutboxPosition.match(action)
  )
}
