import {
  applyPatch,
  dictionaryOrder,
  eachReferenceIssue,
  isDictionary,
  type TDataStore,
  type TDictionary,
  type TDeletionIntent,
  type TDictionaryReference,
  type TNormalizedPatch,
  type TTag,
} from '../../domain/zenmoney'
import { replayOutbox, type TCommand } from './outbox'

export type TDictionaryGap = TDictionaryReference & {
  origin: 'base' | 'current'
}

type TCandidate = {
  base: TDataStore
  outbox: readonly TCommand[]
  previous?: TDataStore
  deletion?: readonly TDeletionIntent[]
}

export function collectDictionaryGaps(
  base: TDataStore,
  outbox: readonly TCommand[],
  previous?: TDataStore
): TDictionaryGap[] {
  const gaps: TDictionaryGap[] = []
  eachReferenceIssue(base, () => undefined, {
    previous,
    onDictionaryGap: gap => gaps.push({ ...gap, origin: 'base' }),
  })
  if (outbox.length) {
    const current = replayOutbox(base, outbox)
    eachReferenceIssue(current, () => undefined, {
      previous: base,
      onDictionaryGap: gap => gaps.push({ ...gap, origin: 'current' }),
    })
  }
  return gaps
}

/** A read can contain unrelated changes and a newer cursor. Only copy missing rows reachable from the candidate. */
export async function resolveDictionaries(
  candidate: TCandidate,
  read: (
    key: TDictionary,
    gaps: TDictionaryGap[]
  ) => Promise<TNormalizedPatch | null>
): Promise<{ additions: TNormalizedPatch; remaining: TDictionaryGap[] }> {
  const { base, outbox, previous } = candidate
  const loaded = new Map<TDictionary, TNormalizedPatch | null>()
  const blocked = excludedRows(candidate)
  const additions: TNormalizedPatch = {}
  let snapshot = base
  let gaps = collectDictionaryGaps(snapshot, outbox, previous)

  while (true) {
    const pending = gaps.filter(
      gap =>
        !Object.hasOwn(snapshot[gap.target], gap.targetId) &&
        !blocked[gap.target].has(String(gap.targetId))
    )
    // A later company can need a different country from the same read.
    const extra = selectRows(snapshot, outbox, pending, loaded, blocked)
    if (Object.keys(extra).length) {
      for (const key of dictionaryOrder) {
        const rows = extra[key]
        if (rows)
          Object.assign(additions, {
            [key]: [...(additions[key] ?? []), ...rows],
          })
      }
      snapshot = applyPatch(snapshot, extra)
      gaps = collectDictionaryGaps(snapshot, outbox, previous)
      continue
    }

    const available = dictionaryOrder.filter(key => !loaded.has(key))
    const key =
      available.find(key =>
        pending.some(gap => gap.target === key && gap.required)
      ) ?? available.find(key => pending.some(gap => gap.target === key))
    if (!key) break
    const response = await read(
      key,
      pending.filter(gap => gap.target === key)
    )
    loaded.set(key, response)
    for (const row of response?.deletion ?? []) {
      if (row.object === key) blocked[key].add(String(row.id))
    }
  }

  // A country obtained for an optional bank must not introduce a mandatory dangling currency.
  if (additions.country) {
    const complete = additions.country.filter(row =>
      Object.hasOwn(snapshot.instrument, row.currency)
    )
    if (complete.length !== additions.country.length) {
      additions.country = complete
      if (!complete.length) delete additions.country
      gaps = collectDictionaryGaps(
        applyPatch(base, additions),
        outbox,
        previous
      )
    }
  }
  return { additions, remaining: gaps }
}

type TExclusions = Record<TDictionary, Set<string>>

function excludedRows({ deletion, outbox }: TCandidate): TExclusions {
  const excluded: TExclusions = {
    company: new Set(),
    country: new Set(),
    instrument: new Set(),
    tag: new Set(),
  }
  for (const row of deletion ?? []) {
    if (isDictionary(row.object)) excluded[row.object].add(String(row.id))
  }
  for (const { operations } of outbox) {
    for (const op of operations) {
      if (op.type === 'entity.delete' && isDictionary(op.entity))
        excluded[op.entity].add(String(op.id))
      if (op.type === 'category.remove') excluded.tag.add(op.id)
      if (op.type === 'tag.create') excluded.tag.add(op.value.id)
    }
  }
  return excluded
}

function selectRows(
  base: TDataStore,
  outbox: readonly TCommand[],
  gaps: TDictionaryGap[],
  loaded: Map<TDictionary, TNormalizedPatch | null>,
  blocked: TExclusions
): TNormalizedPatch {
  const patch: TNormalizedPatch = {}
  for (const [key, response] of loaded) {
    if (!response) continue
    const ids = new Set(
      gaps.filter(gap => gap.target === key).map(gap => gap.targetId)
    )
    if (!ids.size) continue
    if (key === 'tag') {
      const tags = selectTags(
        base,
        outbox,
        response.tag ?? [],
        ids,
        blocked[key]
      )
      if (tags.length) patch.tag = tags
    } else {
      const rows = response[key]?.filter(row => ids.has(row.id))
      if (rows?.length) Object.assign(patch, { [key]: rows })
    }
  }
  return patch
}

/** Import only complete parent paths, including when a fetched parent points back into the existing tree. */
function selectTags(
  base: TDataStore,
  outbox: readonly TCommand[],
  tags: TTag[],
  ids: Set<string | number>,
  blocked: Set<string>
) {
  const available = new Map(
    tags
      .filter(
        row =>
          !blocked.has(row.id) &&
          !Object.hasOwn(base.tag, row.id) &&
          Object.hasOwn(base.user, row.user)
      )
      .map(row => [row.id, row])
  )
  // A reparenting can start applying only once its category exists. Compare
  // both trees in memory, then retain only ancestors required by either.
  const candidate = applyPatch(base, { tag: [...available.values()] })
  const trees = [candidate.tag]
  if (outbox.length) trees.push(replayOutbox(candidate, outbox).tag)

  const selected = new Set<TTag>()
  for (const id of ids) {
    if (typeof id !== 'string' || !available.has(id)) continue
    const path = requiredTags(id, trees, available)
    if (path) for (const row of path) selected.add(row)
  }
  return [...selected]
}

function requiredTags(
  id: string,
  trees: TDataStore['tag'][],
  available: Map<string, TTag>
) {
  const required = new Set<TTag>()
  const pending = new Set([id])
  for (const key of pending) {
    for (const tags of trees) {
      const path = new Set<string>()
      let next: string | null = key
      while (next !== null) {
        if (path.has(next) || !Object.hasOwn(tags, next)) return null
        path.add(next)
        const row = available.get(next)
        if (row) {
          required.add(row)
          pending.add(next)
        }
        next = tags[next].parent
      }
    }
  }
  return required
}
