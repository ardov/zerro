/** The host owns HTTP, persistence, and presentation; Core owns shared retry and repacking rules. */
import {
  entityProgressOrder,
  type TDataEntityKey,
  type TDataStore,
  type TNormalizedPatch,
} from '../../domain/zenmoney'
import type { TCommand } from '../materialization'
import {
  acceptPushChunk,
  beginPush,
  shrinkPushChunk,
  type TAcceptedPushChunk,
  type TPreparedPush,
  type TPushProgressRow,
} from './pushRun'

export const DEFAULT_PUSH_RETRY_POLICY = {
  maxAttempts: 3,
  firstDelayMs: 1000,
} as const

export type TPushRetryPolicy = {
  maxAttempts?: number
  firstDelayMs?: number
}

export type TPushSendResult =
  | { ok: true; patch: TNormalizedPatch }
  | {
      ok: false
      message: string
      status?: number
      retryAfterMs?: number
      /** Override status-based policy for transport failures with no usable HTTP response. */
      retryable?: boolean
      cause?: unknown
    }

export type TPushCommitResult =
  | { ok: true; repaired?: boolean }
  | { ok: false; message: string; recovery?: boolean }

export type TPushEvent =
  | { type: 'sending'; progress: TPushProgressRow[] }
  | {
      type: 'waiting'
      progress: TPushProgressRow[]
      retryAt: number
      message: string
      status?: number
    }
  | {
      type: 'stopped'
      progress: TPushProgressRow[]
      message: string
      status?: number
    }
  | { type: 'done'; progress: TPushProgressRow[] }

export type TPushDriverPorts = {
  /** Performs one request. Never throws: a failure is a result. */
  send: (request: TNormalizedPatch) => Promise<TPushSendResult>
  /** Failure folding in an accepted chunk ends the run without retry: the server already has it. */
  commit: (chunk: {
    prepared: TPreparedPush
    accepted: TAcceptedPushChunk
    canonicalPatch: TNormalizedPatch
  }) => Promise<TPushCommitResult> | TPushCommitResult
  readReplica: () => {
    base: TDataStore
    outbox: readonly TCommand[]
    redo?: readonly TCommand[]
  }
  sleep: (milliseconds: number) => Promise<void>
  now: () => number
  report?: (event: TPushEvent) => void
  policy?: TPushRetryPolicy
}

export type TPushOutcome =
  | { kind: 'done' }
  | {
      kind: 'stopped'
      progress: TPushProgressRow[]
      message: string
      status?: number
      /** Carry the byte limit reduced by HTTP 413 into the next run. */
      maxBytes: number
      multiChunk: boolean
      /** Zero accepted chunks in a single-request run means that the outbox is still untouched. */
      acceptedChunks: number
      itemTooLarge?: boolean
      cause?: unknown
    }
  | { kind: 'recovery'; message: string }
  | { kind: 'abandoned'; progress: TPushProgressRow[]; message: string }

export function isRetryablePushStatus(status: number | undefined): boolean {
  return status === undefined || status === 429 || status >= 500
}

export async function drivePush(
  initial: TPreparedPush,
  ports: TPushDriverPorts
): Promise<TPushOutcome> {
  const maxAttempts =
    ports.policy?.maxAttempts ?? DEFAULT_PUSH_RETRY_POLICY.maxAttempts
  const firstDelayMs =
    ports.policy?.firstDelayMs ?? DEFAULT_PUSH_RETRY_POLICY.firstDelayMs
  const report = (event: TPushEvent) => ports.report?.(event)

  let prepared = initial
  let progress = initial.progress
  const confirmed = new Map<TDataEntityKey, number>()
  let retries = 0
  let acceptedChunks = 0

  while (true) {
    const response = await ports.send(prepared.request)

    if (response.ok) {
      let accepted: TAcceptedPushChunk
      try {
        accepted = acceptPushChunk(
          ports.readReplica(),
          prepared,
          response.patch
        )
      } catch (error) {
        // The server accepted this chunk but the client cannot fold it in.
        // Offering a retry would resend work that is already durable there.
        return {
          kind: 'abandoned',
          progress,
          message: errorMessage(error),
        }
      }

      // Retire at least one item per accepted chunk so a mismatched receipt cannot resend the same request indefinitely.
      if (
        accepted.next &&
        accepted.next.run.pendingCapturedCommands ===
          prepared.run.pendingCapturedCommands &&
        remainingItems(accepted.progress) >= remainingItems(prepared.progress)
      ) {
        return {
          kind: 'abandoned',
          progress,
          message: 'Accepted push chunk retired no items',
        }
      }
      acceptedChunks += 1
      for (const row of accepted.progress) {
        const before =
          prepared.progress.find(previous => previous.key === row.key)
            ?.confirmed ?? 0
        confirmed.set(
          row.key,
          (confirmed.get(row.key) ?? 0) + row.confirmed - before
        )
      }
      progress = combinedProgress(confirmed, accepted.next?.progress ?? [])

      const committed = await ports.commit({
        prepared,
        accepted,
        canonicalPatch: response.patch,
      })
      if (!committed.ok) {
        if (committed.recovery)
          return { kind: 'recovery', message: committed.message }
        return {
          kind: 'abandoned',
          progress,
          message: committed.message,
        }
      }

      // A dictionary repair may change reference pruning. Rebuild only the
      // still-captured prefix, never include edits made during the exchange.
      let next = accepted.next
      if (next && committed.repaired) {
        const { base, outbox } = ports.readReplica()
        const {
          capturedOutboxCount,
          pendingCapturedCommands,
          sentAt,
          maxBytes,
          measure,
        } = next.run
        next = beginPush(
          {
            base,
            outbox: outbox.slice(
              0,
              capturedOutboxCount + pendingCapturedCommands
            ),
          },
          sentAt,
          { maxBytes, measure }
        )
        progress = combinedProgress(confirmed, next?.progress ?? [])
      }
      if (!next) {
        report({ type: 'done', progress })
        return { kind: 'done' }
      }
      prepared = next
      retries = 0
      report({ type: 'sending', progress })
      continue
    }

    if (response.status === 413) {
      const repacked = shrinkPushChunk(
        { base: ports.readReplica().base },
        prepared
      )
      if (!repacked) {
        report({
          type: 'stopped',
          progress,
          message: response.message,
          status: response.status,
        })
        return {
          kind: 'stopped',
          progress,
          message: response.message,
          status: response.status,
          maxBytes: prepared.run.maxBytes,
          multiChunk: prepared.run.multiChunk,
          acceptedChunks,
          itemTooLarge: true,
          cause: response.cause,
        }
      }
      prepared = repacked
      retries = 0
      report({ type: 'sending', progress })
      continue
    }

    const retryable =
      response.retryable ?? isRetryablePushStatus(response.status)
    if (retryable && retries < maxAttempts) {
      const delay = response.retryAfterMs ?? firstDelayMs * 2 ** retries
      retries += 1
      report({
        type: 'waiting',
        progress,
        retryAt: ports.now() + delay,
        message: response.message,
        status: response.status,
      })
      await ports.sleep(delay)
      report({ type: 'sending', progress })
      continue
    }

    report({
      type: 'stopped',
      progress,
      message: response.message,
      status: response.status,
    })
    return {
      kind: 'stopped',
      progress,
      message: response.message,
      status: response.status,
      maxBytes: prepared.run.maxBytes,
      multiChunk: prepared.run.multiChunk,
      acceptedChunks,
      cause: response.cause,
    }
  }
}

function combinedProgress(
  confirmed: ReadonlyMap<TDataEntityKey, number>,
  pending: readonly TPushProgressRow[]
): TPushProgressRow[] {
  return entityProgressOrder.flatMap(key => {
    const done = confirmed.get(key) ?? 0
    const row = pending.find(item => item.key === key)
    const total = done + (row ? row.total - row.confirmed : 0)
    return total ? [{ key, confirmed: done, total }] : []
  })
}

function remainingItems(progress: readonly TPushProgressRow[]): number {
  return progress.reduce((sum, row) => sum + row.total - row.confirmed, 0)
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 500) || 'Unknown push failure'
}
