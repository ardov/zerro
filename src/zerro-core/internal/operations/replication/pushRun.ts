import {
  entityOperationTarget,
  entityOperations,
  isEntityOperation,
} from '../../domain/zenmoney/operations'
import {
  clearAbsentReferences,
  entityCleanupOrder,
  entityProgressOrder,
  entityUpsertOrder,
  isAbsentRow,
  isRowWritable,
  type TDataEntityKey,
  type TDataStore,
  type TIntentEntityKey,
  type TNormalizedPatch,
  type TRowPresence,
} from '../../domain/zenmoney'
import { applyPatch } from '../../domain/zenmoney'
import { prepareCommand, type TCommand } from '../materialization'
import { getSyncCursor } from './cursor'
import {
  buildOutboxChanges,
  buildOutboxTransport,
  replayOutbox,
  toWritableTransport,
} from './outbox'

export const DEFAULT_PUSH_MAX_BYTES = 2 * 1024 * 1024

/** Pass a wire-size measure when the host sends a different representation from the normalized patch. */
export type TPushMeasure = (request: TNormalizedPatch) => number

const cleanupRank = new Map<TDataEntityKey, number>(
  entityCleanupOrder.map((key, index) => [key, index])
)

export type TPushProgressRow = {
  key: TDataEntityKey
  confirmed: number
  total: number
}

type TPushItemIdentity =
  | { kind: 'upsert'; key: TIntentEntityKey; id: string | number }
  | {
      kind: 'deletion'
      key: TDataEntityKey
      id: string | number
    }

type TPushChunkReceipt = {
  items: TPushItemIdentity[]
}

export type TPushRun = {
  capturedOutboxCount: number
  command: TCommand
  sentAt: number
  maxBytes: number
  measure: TPushMeasure
  multiChunk: boolean
  /** A settings action captured alone. An opening balance adjustment is sent
   * as one request; a category replacement re-reads its rows between chunks. */
  settingsAction?: TRebasedSettingsAction['type']
  pendingCapturedCommands: number
  totals: Partial<Record<TDataEntityKey, number>>
}

export type TPreparedPush = {
  run: TPushRun
  request: TNormalizedPatch
  progress: TPushProgressRow[]
  requestItemCount: number
  receipt: TPushChunkReceipt
}

export type TAcceptedPushChunk = {
  base: TDataStore
  current: TDataStore
  outbox: TCommand[]
  redo: TCommand[]
  progress: TPushProgressRow[]
  next?: TPreparedPush
}

export type TBeginPushOptions = {
  maxBytes?: number
  measure?: TPushMeasure
}

export function beginPush(
  replica: { base: TDataStore; outbox: readonly TCommand[] },
  sentAt: number,
  options: TBeginPushOptions = {}
): TPreparedPush | undefined {
  if (!replica.outbox.length) return undefined
  // Keep settings operations in their original form until their own exchange.
  // Acknowledging an earlier chunk must not turn them into fixed field writes.
  const firstSettingsAction = replica.outbox.findIndex(command =>
    command.operations.some(isRebasedSettingsAction)
  )
  const settingsAction =
    firstSettingsAction === 0
      ? replica.outbox[0].operations.find(isRebasedSettingsAction)?.type
      : undefined
  const atomic = settingsAction === 'account.adjustOpeningBalance'
  const capturedOutboxCount = settingsAction
    ? 1
    : firstSettingsAction < 0
      ? replica.outbox.length
      : firstSettingsAction
  const pendingCapturedCommands = replica.outbox.length - capturedOutboxCount
  const rawTransport = buildOutboxChanges(
    replica.base,
    replica.outbox.slice(0, capturedOutboxCount),
    sentAt
  )
  // Suppress ordinary postings canceled later in the captured prefix.
  // An opening balance adjustment uses its posting ID to recognize a retry.
  if (
    !atomic &&
    pendingCapturedCommands &&
    rawTransport?.transaction?.some(row => !replica.base.transaction[row.id])
  ) {
    const final = buildOutboxChanges(replica.base, replica.outbox, sentAt)
    const survivingIds = new Set(final?.transaction?.map(row => row.id))
    rawTransport.transaction = rawTransport.transaction.filter(
      row => replica.base.transaction[row.id] || survivingIds.has(row.id)
    )
  }
  const transport = sanitizePushReferences(replica.base, rawTransport ?? {})

  const command = prepareCommand(
    replica.base,
    entityOperations(replica.base, transport),
    sentAt
  )
  const maxBytes = options.maxBytes ?? DEFAULT_PUSH_MAX_BYTES
  requirePositiveByteLimit(maxBytes)
  const measure = options.measure ?? measureNormalizedBytes
  const fullRequest = withCursor(replica.base, toWritableTransport(transport))
  const run: TPushRun = {
    capturedOutboxCount,
    pendingCapturedCommands,
    settingsAction,
    command,
    sentAt,
    maxBytes,
    measure,
    multiChunk:
      pendingCapturedCommands > 0 ||
      measure(fullRequest) > maxBytes ||
      requiresSingletonCleanup(transport),
    totals: countCommandItems(command),
  }
  if (!command.operations.length) {
    // Normalization can remove edits that returned to the canonical value.
    // Still acknowledge the captured prefix through a successful exchange.
    return {
      run: { ...run, multiChunk: pendingCapturedCommands > 0 },
      request: withCursor(replica.base, {}),
      progress: [],
      requestItemCount: 0,
      receipt: { items: [] },
    }
  }
  return preparePush(run, replica.base)
}

type TRebasedSettingsAction = Extract<
  TCommand['operations'][number],
  { type: 'account.adjustOpeningBalance' | 'category.remove' }
>

function isRebasedSettingsAction(
  operation: TCommand['operations'][number]
): operation is TRebasedSettingsAction {
  return (
    operation.type === 'account.adjustOpeningBalance' ||
    (operation.type === 'category.remove' && operation.replacement !== null)
  )
}

export function acceptPushChunk(
  replica: {
    base: TDataStore
    outbox: readonly TCommand[]
    redo?: readonly TCommand[]
  },
  prepared: TPreparedPush,
  canonicalPatch: TNormalizedPatch
): TAcceptedPushChunk {
  if (prepared.run.capturedOutboxCount > replica.outbox.length) {
    throw new Error('Captured push prefix is no longer present')
  }

  const base = applyPatch(replica.base, canonicalPatch)
  const withoutSent = removeItems(prepared.run.command, prepared.receipt.items)
  const remaining = normalizeRemainingCommand(
    base,
    withoutSent,
    prepared.run.sentAt
  )
  const suffix = replica.outbox.slice(prepared.run.capturedOutboxCount)
  if (prepared.run.settingsAction === 'category.remove' && remaining) {
    // Replacement spans the row updates and the final category deletion.
    // Re-read membership after each update, including rows just pulled.
    const { pendingCapturedCommands, sentAt, maxBytes, measure } = prepared.run
    const outbox = [...replica.outbox]
    const next = beginPush(
      { base, outbox: outbox.slice(0, pendingCapturedCommands + 1) },
      sentAt,
      { maxBytes, measure }
    )
    if (
      !next ||
      removeItems(next.run.command, prepared.receipt.items).operations
        .length !== next.run.command.operations.length
    )
      throw new Error('Accepted category replacement did not update its rows')
    return {
      base,
      current: replayOutbox(base, outbox),
      outbox,
      redo: [],
      progress: progressRows(prepared.run.totals, remaining),
      next,
    }
  }
  const outbox = remaining ? [remaining, ...suffix] : [...suffix]
  const progress = progressRows(prepared.run.totals, remaining)
  const current = replayOutbox(base, outbox)

  if (!remaining) {
    const { pendingCapturedCommands, sentAt, maxBytes, measure } = prepared.run
    const next = pendingCapturedCommands
      ? beginPush(
          { base, outbox: suffix.slice(0, pendingCapturedCommands) },
          sentAt,
          { maxBytes, measure }
        )
      : undefined
    return { base, current, outbox, redo: [], progress, next }
  }

  const run: TPushRun = {
    ...prepared.run,
    capturedOutboxCount: 1,
    command: remaining,
  }
  const next = preparePush(run, base)
  if (!next) throw new Error('Remaining push command produced no request')
  return { base, current, outbox, redo: [], progress, next }
}

export function shrinkPushChunk(
  replica: { base: TDataStore },
  prepared: TPreparedPush
): TPreparedPush | undefined {
  if (
    prepared.run.settingsAction === 'account.adjustOpeningBalance' ||
    prepared.requestItemCount <= 1
  )
    return undefined
  const maxBytes = Math.max(
    1,
    Math.floor(
      Math.min(prepared.run.maxBytes, prepared.run.measure(prepared.request)) /
        2
    )
  )
  const next = preparePush(
    { ...prepared.run, maxBytes, multiChunk: true },
    replica.base
  )
  if (!next) return undefined
  const sameItems =
    next.requestItemCount === prepared.requestItemCount &&
    next.receipt.items.every(
      (item, index) =>
        identityKey(item) === identityKey(prepared.receipt.items[index])
    )
  return sameItems ? undefined : next
}

function preparePush(
  run: TPushRun,
  base: TDataStore
): TPreparedPush | undefined {
  const transport = buildOutboxTransport(base, [run.command], run.sentAt)
  if (!transport) return undefined
  const selected =
    run.multiChunk && run.settingsAction !== 'account.adjustOpeningBalance'
      ? packNextPhase(transport, base, run)
      : allItems(transport, base)
  const request = withCursor(base, itemsToPatch(selected))
  return {
    run,
    request,
    progress: progressRows(run.totals, run.command),
    requestItemCount: selected.length,
    receipt: { items: selected.map(item => item.identity) },
  }
}

function requiresSingletonCleanup(transport: TNormalizedPatch): boolean {
  const deletions = transport.deletion ?? []
  return deletions.some(
    deletion => deletion.object === 'account' || deletion.object === 'tag'
  )
}

/** Prune unwritable historical orphans at the transport seam as well as restore, so persisted commands are safe to retry. */
function sanitizePushReferences(
  base: TDataStore,
  transport: TNormalizedPatch
): TNormalizedPatch {
  const world = projectedWorld(base, transport)
  const result: TNormalizedPatch = { ...transport }

  // Write order, so a pruned owner is already gone from the projection when
  // its dependants are considered.
  entityUpsertOrder.forEach(key => {
    const rows = transport[key] as readonly TRow[] | undefined
    if (!rows) return
    const kept: TRow[] = []
    rows.forEach(row => {
      if (!isRowWritable(key, row, world.present)) {
        world.drop(key, row.id)
        return
      }
      const cleared = clearAbsentReferences(key, row, world.present)
      world.replace(key, cleared)
      kept.push(cleared)
    })
    if (kept.length) (result as TPatchRecord)[key] = kept
    else delete (result as TPatchRecord)[key]
  })

  const deletedAccountIds = new Set(
    (transport.deletion ?? [])
      .filter(deletion => deletion.object === 'account')
      .map(deletion => String(deletion.id))
  )
  // Rows the account cascade removes anyway. Sending them would ask the
  // server to recreate an operation inside an account it is deleting.
  if (result.transaction) {
    const transactions = result.transaction.filter(
      transaction =>
        !bothLegsInsideDeletedAccounts(transaction, deletedAccountIds)
    )
    if (transactions.length) result.transaction = transactions
    else delete result.transaction
  }

  return result
}

function projectedWorld(base: TDataStore, transport: TNormalizedPatch) {
  const deleted = new Set(
    (transport.deletion ?? []).map(deletion =>
      lookupKey(deletion.object, deletion.id)
    )
  )
  const upserted = new Map<string, TRow>()
  entityUpsertOrder.forEach(key => {
    const rows = transport[key] as readonly TRow[] | undefined
    rows?.forEach(row => upserted.set(lookupKey(key, row.id), row))
  })

  const present: TRowPresence = (key, id) => {
    if (typeof id !== 'string' && typeof id !== 'number') return false
    const lookup = lookupKey(key, id)
    if (deleted.has(lookup)) return false
    const row = upserted.has(lookup)
      ? upserted.get(lookup)
      : (base[key] as Record<string, TRow | undefined>)[String(id)]
    return row !== undefined && !isAbsentRow(key, row)
  }

  return {
    present,
    drop: (key: TDataEntityKey, id: string | number) =>
      upserted.delete(lookupKey(key, id)),
    replace: (key: TDataEntityKey, row: TRow) =>
      upserted.set(lookupKey(key, row.id), row),
  }
}

function lookupKey(key: TDataEntityKey, id: string | number): string {
  return `${key}:${String(id)}`
}

function bothLegsInsideDeletedAccounts(
  transaction: { incomeAccount: unknown; outcomeAccount: unknown },
  deletedAccountIds: ReadonlySet<string>
): boolean {
  const leg = (id: unknown) => id !== null && deletedAccountIds.has(String(id))
  return leg(transaction.incomeAccount) && leg(transaction.outcomeAccount)
}

type TRow = { id: string | number; [field: string]: unknown }
type TPatchRecord = Record<string, unknown[] | undefined>

type TPushItem = {
  identity: TPushItemIdentity
  key: TIntentEntityKey | 'deletion'
  value: TRow
}

function allItems(transport: TNormalizedPatch, base: TDataStore): TPushItem[] {
  return [...orderedUpserts(transport), ...orderedDeletions(transport, base)]
}

/** Keep upserts before deletions. Send a cascading deletion alone so its effects can inform the remaining plan. */
function packNextPhase(
  transport: TNormalizedPatch,
  base: TDataStore,
  run: TPushRun
): TPushItem[] {
  const upserts = orderedUpserts(transport)
  const candidates = upserts.length
    ? upserts
    : orderedDeletions(transport, base)
  if (!candidates.length) return []
  if (isSingletonDeletion(candidates[0])) return [candidates[0]]

  const singleton = candidates.findIndex(isSingletonDeletion)
  const packable =
    singleton === -1 ? candidates : candidates.slice(0, singleton)
  return packable.slice(0, largestFittingPrefix(packable, base, run))
}

/** Estimate near the chunk bound first; serializing the full remainder every time is quadratic.
 * An oversized single item travels alone for HTTP 413 to decide. */
function largestFittingPrefix(
  items: readonly TPushItem[],
  base: TDataStore,
  run: TPushRun
): number {
  const fits = (count: number) =>
    run.measure(withCursor(base, itemsToPatch(items.slice(0, count)))) <=
    run.maxBytes

  const guess = Math.min(items.length, estimateFittingPrefix(items, base, run))
  if (!fits(guess)) return narrowFittingPrefix(fits, 1, guess)

  let fitting = guess
  let step = 1
  while (fitting < items.length) {
    const probe = Math.min(items.length, fitting + step)
    if (!fits(probe)) return narrowFittingPrefix(fits, fitting, probe)
    fitting = probe
    step *= 2
  }
  return items.length
}

function narrowFittingPrefix(
  fits: (count: number) => boolean,
  fitting: number,
  excessive: number
): number {
  while (excessive - fitting > 1) {
    const middle = Math.floor((fitting + excessive) / 2)
    if (fits(middle)) fitting = middle
    else excessive = middle
  }
  return fitting
}

const ESTIMATE_SAMPLE_SIZE = 8

/** Estimate per entity kind, then measure the exact prefix only near the limit. */
function estimateFittingPrefix(
  items: readonly TPushItem[],
  base: TDataStore,
  run: TPushRun
): number {
  const overhead = run.measure(withCursor(base, {}))
  const costByKind = new Map<string, number>()
  const costOf = (item: TPushItem): number => {
    const kind = estimateKind(item)
    const known = costByKind.get(kind)
    if (known !== undefined) return known
    const sample = sampleOfKind(items, kind)
    const measured = run.measure(withCursor(base, itemsToPatch(sample)))
    const cost = Math.max(1, (measured - overhead) / sample.length)
    costByKind.set(kind, cost)
    return cost
  }

  // Stops at the first overshoot, so the walk covers one Chunk rather than
  // the whole remainder.
  let total = overhead
  let count = 0
  for (const item of items) {
    total += costOf(item)
    if (total > run.maxBytes) break
    count += 1
  }
  return Math.max(1, count)
}

function estimateKind(item: TPushItem): string {
  return item.key === 'deletion' ? 'deletion' : item.key
}

/** Evenly spaced, so one unusual leading row does not set the pace. */
function sampleOfKind(items: readonly TPushItem[], kind: string): TPushItem[] {
  const ofKind = items.filter(item => estimateKind(item) === kind)
  if (ofKind.length <= ESTIMATE_SAMPLE_SIZE) return ofKind
  const stride = ofKind.length / ESTIMATE_SAMPLE_SIZE
  return Array.from(
    { length: ESTIMATE_SAMPLE_SIZE },
    (_, index) => ofKind[Math.floor(index * stride)]
  )
}

function isSingletonDeletion(item: TPushItem): boolean {
  return (
    item.identity.kind === 'deletion' &&
    (item.identity.key === 'account' || item.identity.key === 'tag')
  )
}

function orderedUpserts(transport: TNormalizedPatch): TPushItem[] {
  return entityUpsertOrder.flatMap(key => {
    const values = (transport[key] ?? []) as readonly TRow[]
    const ordered = key === 'tag' ? parentFirstTags(values) : values
    return ordered.map(value => ({
      identity: { kind: 'upsert' as const, key, id: value.id },
      key,
      value,
    }))
  })
}

function orderedDeletions(
  transport: TNormalizedPatch,
  base: TDataStore
): TPushItem[] {
  const tagDepth = tagDepthReader(base)
  return [...(transport.deletion ?? [])]
    .sort((left, right) => {
      const rank =
        (cleanupRank.get(left.object) ?? Number.MAX_SAFE_INTEGER) -
        (cleanupRank.get(right.object) ?? Number.MAX_SAFE_INTEGER)
      if (rank || left.object !== 'tag' || right.object !== 'tag') return rank
      return tagDepth(right.id) - tagDepth(left.id)
    })
    .map(value => ({
      identity: {
        kind: 'deletion' as const,
        key: value.object,
        id: value.id,
      },
      key: 'deletion' as const,
      value,
    }))
}

function tagDepthReader(base: TDataStore): (id: string | number) => number {
  const memo = new Map<string, number>()
  const read = (id: string | number, visiting = new Set<string>()): number => {
    const key = String(id)
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    if (visiting.has(key)) return 0
    const parent = base.tag[key]?.parent
    if (parent === null || parent === undefined) {
      memo.set(key, 0)
      return 0
    }
    const nextVisiting = new Set(visiting).add(key)
    const depth = read(parent, nextVisiting) + 1
    memo.set(key, depth)
    return depth
  }
  return read
}

function parentFirstTags<T extends { id: string | number }>(
  values: readonly T[]
): T[] {
  const byId = new Map(values.map(value => [value.id, value]))
  const visiting = new Set<string | number>()
  const visited = new Set<string | number>()
  const result: T[] = []
  const visit = (value: T) => {
    if (visited.has(value.id)) return
    if (visiting.has(value.id)) return
    visiting.add(value.id)
    const parent = (value as { parent?: unknown }).parent
    if (typeof parent === 'string' || typeof parent === 'number') {
      const parentValue = byId.get(parent)
      if (parentValue) visit(parentValue)
    }
    visiting.delete(value.id)
    visited.add(value.id)
    result.push(value)
  }
  values.forEach(visit)
  return result
}

function itemsToPatch(items: readonly TPushItem[]): TNormalizedPatch {
  const patch: TNormalizedPatch = {}
  const record = patch as TPatchRecord
  items.forEach(item => {
    const values = record[item.key] ?? []
    record[item.key] = [...values, item.value]
  })
  return patch
}

function removeItems(
  command: TCommand,
  identities: readonly TPushItemIdentity[]
): TCommand {
  const sent = new Set(identities.map(identityKey))
  return {
    ...command,
    operations: command.operations.filter(operation => {
      if (!isEntityOperation(operation))
        throw new Error(
          'Push remainder must contain materialized entity operations'
        )
      const target = entityOperationTarget(operation)
      return !sent.has(
        identityKey({
          kind: target.deletion ? 'deletion' : 'upsert',
          key: target.key as TIntentEntityKey,
          id: target.id,
        })
      )
    }),
  }
}

function normalizeRemainingCommand(
  base: TDataStore,
  command: TCommand,
  sentAt: number
): TCommand | undefined {
  if (!command.operations.length) return undefined
  const transport = buildOutboxChanges(base, [command], sentAt)
  return transport
    ? prepareCommand(base, entityOperations(base, transport), command.issuedAt)
    : undefined
}

function countCommandItems(
  command: TCommand
): Partial<Record<TDataEntityKey, number>> {
  const counts: Partial<Record<TDataEntityKey, number>> = {}
  command.operations.forEach(operation => {
    if (!isEntityOperation(operation))
      throw new Error('Push command was not materialized')
    const { key } = entityOperationTarget(operation)
    counts[key] = (counts[key] ?? 0) + 1
  })
  return counts
}

function progressRows(
  totals: Partial<Record<TDataEntityKey, number>>,
  remaining?: TCommand
): TPushProgressRow[] {
  const remainingCounts = remaining ? countCommandItems(remaining) : {}
  return entityProgressOrder.flatMap(key => {
    const total = totals[key] ?? 0
    return total
      ? [{ key, total, confirmed: total - (remainingCounts[key] ?? 0) }]
      : []
  })
}

function withCursor(
  base: TDataStore,
  patch: TNormalizedPatch
): TNormalizedPatch {
  return { ...patch, serverTimestamp: getSyncCursor(base.serverTimestamp) }
}

function measureNormalizedBytes(request: TNormalizedPatch): number {
  return new TextEncoder().encode(JSON.stringify(request)).byteLength
}

function identityKey(identity: TPushItemIdentity): string {
  return `${identity.kind}:${identity.key}:${typeof identity.id}:${String(identity.id)}`
}

function requirePositiveByteLimit(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('Push byte limit must be a positive safe integer')
  }
}
