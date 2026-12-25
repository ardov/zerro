import {
  applyPatch,
  type TDataStore,
  type TNormalizedPatch,
} from '../../domain/zenmoney'
import type { TCommand } from '../materialization'
import { replayOutbox } from './outbox'

export type TAcceptedCanonicalPatch = {
  base: TDataStore
  current: TDataStore
  outbox: TCommand[]
  redo: TCommand[]
}

export function isCursorOnly(patch: TNormalizedPatch) {
  return Object.values(patch).every(
    value => !Array.isArray(value) || !value.length
  )
}

/** A pull rebases pending commands without acknowledging them. Push retires exact item receipts per chunk. */
export function acceptCanonicalPatch(
  replica: {
    base: TDataStore
    current?: TDataStore
    outbox: readonly TCommand[]
    redo?: readonly TCommand[]
  },
  canonicalPatch: TNormalizedPatch
): TAcceptedCanonicalPatch {
  // The cursor can advance without any changed rows. Preserve the existing
  // materialization and its memoized entity maps in that case.
  if (replica.current && isCursorOnly(canonicalPatch)) {
    const cursor = { serverTimestamp: canonicalPatch.serverTimestamp }
    return {
      base: applyPatch(replica.base, cursor),
      current: applyPatch(replica.current, cursor),
      outbox: [...replica.outbox],
      redo: [...(replica.redo ?? [])],
    }
  }
  return acceptCanonicalBase(replica, applyPatch(replica.base, canonicalPatch))
}

export function acceptCanonicalBase(
  replica: { outbox: readonly TCommand[]; redo?: readonly TCommand[] },
  base: TDataStore
): TAcceptedCanonicalPatch {
  const outbox = [...replica.outbox]

  return {
    base,
    current: replayOutbox(base, outbox),
    outbox,
    // Redo only contains unsent commands, so a pull leaves them replayable over the new base.
    redo: [...(replica.redo ?? [])],
  }
}
