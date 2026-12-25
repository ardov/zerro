import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type {
  TDataStore,
  TDataEntityKey,
  TNormalizedPatch,
} from '@/6-shared/types'
import { idbBaseName } from '@/6-shared/config'
import { deepEqual } from '@/6-shared/helpers/deepEqual'
import {
  compactJournalEntries,
  createCheckpointEntry,
  createTransitionEntry,
  getRootUserId,
  parseCommandOutbox,
  replayOutbox,
  replayJournalEntries,
  reportableRecoveryReason,
  validateDataStore,
  type TCommand,
  type TDictionaryReference,
  type TJournalEntry,
  type TTransitionEntry,
} from '@/zerro-core/replica'

const DATABASE_VERSION = 2
const REPLICAS_STORE = 'replicas'
const JOURNAL_ENTRIES_STORE = 'journalEntries'
const DEFAULT_MAX_AGE = 90 * 24 * 60 * 60 * 1000
const DEFAULT_MAX_BYTES = 100 * 1024 * 1024
const DEFAULT_COMPACTION_BATCH_SIZE = 100

export type TPersistedReplica = {
  deletedTagIds?: string[]
  rootUserId: number
  serverTimestamp: number
  headSequence: number
  latestCheckpointSequence: number
  oldestSequence: number
  oldestServerTimestamp: number
  retainedBytes: number
  outbox: TCommand[]
}

export type TLoadedOutbox =
  | { status: 'ready'; commands: TCommand[] }
  | { status: 'corrupt'; reason: string }

export type TStartupRevision = Pick<
  TPersistedReplica,
  'headSequence' | 'outbox'
>

/** A required dictionary must be resolved and durably committed before hydration. */
export type TLoadedReplica = {
  deletedTagIds?: string[]
  dictionaries?: TStartupRevision & { optional: boolean }
  rootUserId: number
  base: TDataStore
  outbox: TLoadedOutbox
}

export type TRecoveryReplica = {
  rootUserId: number
  outbox: TLoadedOutbox
}

export type TCanonicalCommit = {
  deletion?: TNormalizedPatch['deletion']
  before: TDataStore
  after: TDataStore
  outbox: TCommand[]
  pushed: boolean
  checkpointReason?: 'full-sync' | 'recovery'
  expected?: TStartupRevision
  pendingDictionaries?: boolean
}

export type THistoryPage = {
  entries: TJournalEntry[]
  nextBeforeSequence?: number
}

export type TCompactionResult = {
  entriesDeleted: number
  bytesBefore: number
  bytesAfter: number
}

export type TReplicaStorageOptions = {
  maxAge?: number
  maxBytes?: number
  compactionBatchSize?: number
}

interface ZerroReplicaDB extends DBSchema {
  replicas: {
    key: number
    value: TPersistedReplica
  }
  journalEntries: {
    key: [number, number]
    value: TJournalEntry
  }
}

export type ReplicaStorage = {
  loadCurrent(): Promise<TLoadedReplica | null>
  loadOutboxForRecovery(): Promise<TRecoveryReplica | null>
  /** Returns false if a delayed startup repair lost its compare-and-set. */
  commitCanonical(commit: TCanonicalCommit): Promise<boolean>
  saveOutbox(rootUserId: number, outbox: TCommand[]): Promise<void>
  discardOutbox(): Promise<void>
  listHistory(options: {
    limit: number
    beforeSequence?: number
  }): Promise<THistoryPage>
  loadHistoricalState(sequence: number): Promise<TDataStore>
  compactOneBatch(): Promise<TCompactionResult>
  clear(): Promise<void>
}

export function createReplicaStorage(
  databaseName: string,
  options: TReplicaStorageOptions = {}
): ReplicaStorage {
  const maxAge = options.maxAge ?? DEFAULT_MAX_AGE
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const compactionBatchSize =
    options.compactionBatchSize ?? DEFAULT_COMPACTION_BATCH_SIZE
  if (maxAge < 0 || maxBytes < 0 || compactionBatchSize < 2) {
    throw new Error('Invalid replica retention options')
  }
  let database: Promise<IDBPDatabase<ZerroReplicaDB>> | undefined
  const getDatabase = () =>
    (database ??= openDB<ZerroReplicaDB>(databaseName, DATABASE_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 2) {
          Array.from(db.objectStoreNames).forEach(storeName => {
            db.deleteObjectStore(storeName)
          })
          db.createObjectStore(REPLICAS_STORE, { keyPath: 'rootUserId' })
          db.createObjectStore(JOURNAL_ENTRIES_STORE, {
            keyPath: ['rootUserId', 'sequence'],
          })
        }
      },
    }))

  return {
    async loadCurrent() {
      return measureStorageOperation('loadCurrent', async metrics => {
        const db = await getDatabase()
        const replica = await getSoleReplica(db)
        if (!replica) return null

        const checkpoint = await db.get(JOURNAL_ENTRIES_STORE, [
          replica.rootUserId,
          replica.latestCheckpointSequence,
        ])
        if (!checkpoint || checkpoint.kind !== 'checkpoint') {
          throw new Error('Replica checkpoint is missing')
        }
        const entries: TJournalEntry[] = [checkpoint]
        if (replica.latestCheckpointSequence < replica.headSequence) {
          const suffix = await db.getAll(
            JOURNAL_ENTRIES_STORE,
            IDBKeyRange.bound(
              [replica.rootUserId, replica.latestCheckpointSequence],
              [replica.rootUserId, replica.headSequence],
              true
            )
          )
          entries.push(...suffix)
        }
        assertContiguousSequences(
          entries,
          replica.latestCheckpointSequence,
          replica.headSequence
        )
        metrics.entriesRead = entries.length
        metrics.bytesRead = sumEntryBytes(entries)
        const replayed = replayJournalEntries(entries)
        // The manifest cursor, not the last entry, is the accepted position:
        // a cursor-only pull advances it without writing an entry to replay.
        const base = { ...replayed, serverTimestamp: replica.serverTimestamp }
        return inspectCandidate(replica, base)
      })
    },

    async loadOutboxForRecovery() {
      const replica = await getSoleReplica(await getDatabase())
      return replica
        ? {
            rootUserId: replica.rootUserId,
            outbox: parsePersistedOutbox(replica.outbox),
          }
        : null
    },

    async commitCanonical(commit) {
      const rootUserId = requireRootUserId(commit.after)
      const db = await getDatabase()
      const tx = db.transaction(
        [REPLICAS_STORE, JOURNAL_ENTRIES_STORE],
        'readwrite'
      )
      const replicaStore = tx.objectStore(REPLICAS_STORE)
      const entryStore = tx.objectStore(JOURNAL_ENTRIES_STORE)
      // A missing replica or different owner starts a new journal, rather than reporting corruption.
      const replicas = await replicaStore.getAll()
      const replica = replicas[0]
      if (
        commit.expected &&
        (replicas.length !== 1 ||
          replica.rootUserId !== rootUserId ||
          replica.headSequence !== commit.expected.headSequence ||
          replica.serverTimestamp !== commit.before.serverTimestamp ||
          !deepEqual(replica.outbox, commit.expected.outbox))
      ) {
        await tx.done
        return false
      }
      if (replicas.length !== 1 || replica.rootUserId !== rootUserId) {
        await Promise.all([replicaStore.clear(), entryStore.clear()])
        const checkpoint = createCheckpointEntry(
          rootUserId,
          1,
          commit.checkpointReason ?? 'recovery',
          commit.after,
          commit.pendingDictionaries
        )
        replicaStore.put({
          rootUserId,
          serverTimestamp: commit.after.serverTimestamp,
          headSequence: 1,
          latestCheckpointSequence: 1,
          oldestSequence: 1,
          oldestServerTimestamp: commit.after.serverTimestamp,
          retainedBytes: checkpoint.byteSize,
          deletedTagIds: deletedTags(commit),
          outbox: [],
        })
        entryStore.put(checkpoint)
        await tx.done
        return true
      }

      const nextSequence = replica.headSequence + 1
      const entry = commit.checkpointReason
        ? createCheckpointEntry(
            rootUserId,
            nextSequence,
            commit.checkpointReason,
            commit.after,
            commit.pendingDictionaries
          )
        : createTransitionEntry(
            rootUserId,
            nextSequence,
            commit.before,
            commit.after,
            commit.pushed,
            commit.pendingDictionaries
          )
      if (entry) entryStore.put(entry)
      replicaStore.put({
        ...replica,
        deletedTagIds: deletedTags(commit, replica.deletedTagIds),
        serverTimestamp: commit.after.serverTimestamp,
        headSequence: entry ? nextSequence : replica.headSequence,
        latestCheckpointSequence:
          entry?.kind === 'checkpoint'
            ? entry.sequence
            : replica.latestCheckpointSequence,
        retainedBytes: replica.retainedBytes + (entry?.byteSize ?? 0),
        outbox: [...commit.outbox],
      })
      await tx.done
      return true
    },

    async saveOutbox(rootUserId, outbox) {
      const db = await getDatabase()
      const tx = db.transaction(REPLICAS_STORE, 'readwrite')
      const store = tx.objectStore(REPLICAS_STORE)
      const replica = await store.get(rootUserId)
      if (!replica) throw new Error('Replica is missing')
      store.put({ ...replica, outbox: [...outbox] })
      await tx.done
    },

    async discardOutbox() {
      const db = await getDatabase()
      const tx = db.transaction(REPLICAS_STORE, 'readwrite')
      const store = tx.objectStore(REPLICAS_STORE)
      const replica = soleReplica(await store.getAll())
      if (replica) store.put({ ...replica, outbox: [] })
      await tx.done
    },

    async listHistory({ limit, beforeSequence }) {
      if (limit < 1) return { entries: [] }
      const db = await getDatabase()
      const replica = await getSoleReplica(db)
      if (!replica) return { entries: [] }
      const entries: TJournalEntry[] = []
      const upperSequence = beforeSequence ?? replica.headSequence + 1
      let cursor = await db
        .transaction(JOURNAL_ENTRIES_STORE)
        .store.openCursor(
          IDBKeyRange.bound(
            [replica.rootUserId, replica.oldestSequence],
            [replica.rootUserId, upperSequence],
            false,
            true
          ),
          'prev'
        )
      while (cursor) {
        const entry = cursor.value
        if (entry.pendingDictionaries) {
          const repair = entries.at(-1)
          if (
            entry.kind === 'transition' &&
            repair?.kind === 'transition' &&
            repair.pushed &&
            repair.sequence === entry.sequence + 1 &&
            repair.serverTimestamp === entry.serverTimestamp
          ) {
            includeReceiptChanges(repair, entry)
          }
        } else {
          if (entries.length >= limit) break
          entries.push(entry)
        }
        cursor = await cursor.continue()
      }
      const last = entries.at(-1)
      return {
        entries,
        ...(last && cursor ? { nextBeforeSequence: last.sequence } : {}),
      }
    },

    async loadHistoricalState(sequence) {
      return measureStorageOperation('loadHistoricalState', async metrics => {
        const db = await getDatabase()
        const replica = await getSoleReplica(db)
        if (!replica) throw new Error('Replica is missing')
        if (
          sequence < replica.oldestSequence ||
          sequence > replica.headSequence
        ) {
          throw new Error('History sequence is outside the retained range')
        }
        const descending: TJournalEntry[] = []
        let cursor = await db
          .transaction(JOURNAL_ENTRIES_STORE)
          .store.openCursor(
            IDBKeyRange.bound(
              [replica.rootUserId, replica.oldestSequence],
              [replica.rootUserId, sequence]
            ),
            'prev'
          )
        while (cursor) {
          descending.push(cursor.value)
          if (cursor.value.kind === 'checkpoint') break
          cursor = await cursor.continue()
        }
        if (descending[0]?.pendingDictionaries) {
          throw new Error('Historical state is awaiting dictionary recovery')
        }
        if (descending.at(-1)?.kind !== 'checkpoint') {
          throw new Error('Historical checkpoint is missing')
        }
        const entries = descending.reverse()
        metrics.entriesRead = entries.length
        metrics.bytesRead = sumEntryBytes(entries)
        const state = replayJournalEntries(entries)
        const validation = validateDataStore(state)
        if (!validation.ok)
          throw new Error(reportableRecoveryReason(validation.reason))
        return state
      })
    },

    async compactOneBatch() {
      return measureStorageOperation('compactOneBatch', async metrics => {
        const db = await getDatabase()
        const tx = db.transaction(
          [REPLICAS_STORE, JOURNAL_ENTRIES_STORE],
          'readwrite'
        )
        const replicaStore = tx.objectStore(REPLICAS_STORE)
        const entryStore = tx.objectStore(JOURNAL_ENTRIES_STORE)
        const report = (result: TCompactionResult) => {
          Object.assign(metrics, result)
          return result
        }
        const replica = soleReplica(await replicaStore.getAll())
        if (!replica || !shouldCompact(replica, maxAge, maxBytes)) {
          await tx.done
          const retained = replica?.retainedBytes ?? 0
          return report({
            entriesDeleted: 0,
            bytesBefore: retained,
            bytesAfter: retained,
          })
        }

        const entries = await entryStore.getAll(
          IDBKeyRange.bound(
            [replica.rootUserId, replica.oldestSequence],
            [replica.rootUserId, replica.headSequence]
          ),
          compactionBatchSize
        )
        metrics.entriesRead = entries.length
        metrics.bytesRead = sumEntryBytes(entries)
        if (entries.length < 2 || entries[0].kind !== 'checkpoint') {
          throw new Error('Compaction prefix must start with a checkpoint')
        }

        const checkpoint = compactJournalEntries(entries)
        entries.forEach(entry =>
          entryStore.delete([entry.rootUserId, entry.sequence])
        )
        entryStore.put(checkpoint)
        const retainedBytes =
          replica.retainedBytes - sumEntryBytes(entries) + checkpoint.byteSize
        const nextReplica: TPersistedReplica = {
          ...replica,
          oldestSequence: checkpoint.sequence,
          oldestServerTimestamp: checkpoint.serverTimestamp,
          latestCheckpointSequence: Math.max(
            replica.latestCheckpointSequence,
            checkpoint.sequence
          ),
          retainedBytes,
        }
        replicaStore.put(nextReplica)
        await tx.done
        return report({
          entriesDeleted: entries.length,
          bytesBefore: replica.retainedBytes,
          bytesAfter: retainedBytes,
        })
      })
    },

    async clear() {
      const tx = (await getDatabase()).transaction(
        [REPLICAS_STORE, JOURNAL_ENTRIES_STORE],
        'readwrite'
      )
      tx.objectStore(REPLICAS_STORE).clear()
      tx.objectStore(JOURNAL_ENTRIES_STORE).clear()
      await tx.done
    },
  }
}

export const replicaStorage = createReplicaStorage(idbBaseName)

/** Keep at least one checkpoint and the outbox, even when that alone exceeds the budget. */
function shouldCompact(
  replica: TPersistedReplica,
  maxAge: number,
  maxBytes: number
): boolean {
  if (replica.oldestSequence >= replica.headSequence) return false
  return (
    replica.oldestServerTimestamp < replica.serverTimestamp - maxAge ||
    replica.retainedBytes > maxBytes
  )
}

/** Multiple rows violate the single-replica invariant; none can be identified as live. */
function soleReplica(
  replicas: readonly TPersistedReplica[]
): TPersistedReplica | null {
  if (replicas.length > 1) {
    throw new Error('Replica storage must contain exactly one replica')
  }
  return replicas[0] ?? null
}

async function getSoleReplica(
  db: IDBPDatabase<ZerroReplicaDB>
): Promise<TPersistedReplica | null> {
  return soleReplica(await db.getAll(REPLICAS_STORE))
}

/** Show a repaired receipt as one history point. The repair only adds
 * missing rows, so its upserts are disjoint from the receipt's edits.
 * Work on the cursor's copy only. Journal replay uses both durable entries. */
function includeReceiptChanges(
  repair: TTransitionEntry,
  receipt: TTransitionEntry
) {
  const upsert = { ...receipt.transition.upsert }
  const additions = repair.transition.upsert ?? {}
  for (const key of Object.keys(additions) as TDataEntityKey[]) {
    upsert[key] = [...(upsert[key] ?? []), ...(additions[key] ?? [])]
  }
  repair.transition = { ...receipt.transition, upsert }
}

// A stale budget can reference a removed category indefinitely, including
// after journal compaction. Only authoritative delivery clears its exclusion.
function deletedTags(commit: TCanonicalCommit, previous?: string[]) {
  const removed = new Set(previous)
  for (const row of commit.deletion ?? [])
    if (row.object === 'tag' && typeof row.id === 'string') removed.add(row.id)
  for (const id of removed)
    if (Object.hasOwn(commit.after.tag, id)) removed.delete(id)
  return removed.size ? [...removed] : undefined
}

function inspectCandidate(
  replica: TPersistedReplica,
  base: TDataStore
): TLoadedReplica {
  let required = false
  let optional = false
  const inspect = (snapshot: TDataStore) => {
    const validation = validateDataStore(snapshot, {
      onDictionaryGap(gap: TDictionaryReference) {
        if (gap.required) required = true
        else optional = true
      },
    })
    if (!validation.ok) throw new Error(validation.reason)
  }
  inspect(base)
  if (requireRootUserId(base) !== replica.rootUserId) {
    throw new Error('Replica owner does not match checkpoint')
  }
  const baseRequiresRepair = required
  let outbox = parsePersistedOutbox(replica.outbox)
  if (outbox.status === 'ready' && outbox.commands.length) {
    try {
      inspect(replayOutbox(base, outbox.commands))
    } catch (error) {
      outbox = {
        status: 'corrupt',
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  }
  const candidate = {
    rootUserId: replica.rootUserId,
    base,
    outbox,
    ...(replica.deletedTagIds && { deletedTagIds: replica.deletedTagIds }),
  }
  if (outbox.status === 'corrupt') {
    // A quarantined queue precludes repair. Never expose an invalid base.
    if (baseRequiresRepair) {
      const validation = validateDataStore(base)
      if (!validation.ok) throw new Error(validation.reason)
    }
    return candidate
  }
  if (required || optional) {
    return {
      ...candidate,
      // Compare raw commands, since parsing can sanitize an outdated label.
      dictionaries: {
        optional: !required,
        headSequence: replica.headSequence,
        outbox: replica.outbox,
      },
    }
  }
  return candidate
}

function parsePersistedOutbox(value: unknown): TLoadedOutbox {
  try {
    return { status: 'ready', commands: parseCommandOutbox(value) }
  } catch (error) {
    return {
      status: 'corrupt',
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}

function sumEntryBytes(entries: readonly TJournalEntry[]): number {
  return entries.reduce((total, entry) => total + entry.byteSize, 0)
}

function assertContiguousSequences(
  entries: readonly TJournalEntry[],
  firstSequence: number,
  lastSequence: number
): void {
  const expectedLength = lastSequence - firstSequence + 1
  if (
    entries.length !== expectedLength ||
    entries.some((entry, index) => entry.sequence !== firstSequence + index)
  ) {
    throw new Error('Replica journal sequence is missing')
  }
}

type TStorageMetrics = {
  duration: number
  entriesRead: number
  bytesRead: number
  entriesDeleted?: number
  bytesBefore?: number
  bytesAfter?: number
}

async function measureStorageOperation<T>(
  name: 'loadCurrent' | 'loadHistoricalState' | 'compactOneBatch',
  operation: (metrics: TStorageMetrics) => Promise<T>
): Promise<T> {
  const startedAt = performance.now()
  const metrics: TStorageMetrics = {
    duration: 0,
    entriesRead: 0,
    bytesRead: 0,
  }
  try {
    return await operation(metrics)
  } finally {
    metrics.duration = performance.now() - startedAt
    const debugWindow = globalThis as typeof globalThis & {
      zerro?: { logs?: Record<string, unknown[]> }
    }
    if (debugWindow.zerro) {
      debugWindow.zerro.logs ??= {}
      ;(debugWindow.zerro.logs[name] ??= []).push(metrics)
    }
  }
}

function requireRootUserId(snapshot: TDataStore): number {
  const rootUserId = getRootUserId(snapshot.user)
  if (rootUserId === null) throw new Error('Snapshot has no root user')
  return rootUserId
}
