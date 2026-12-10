import type { TDataStore, TIntentPatch } from './model/store'
import { isDeletedTransaction } from './entities/transactions/read'
import type { TTag } from './entities/tags'

export function transactionsUsingCategory(
  transactions: TDataStore['transaction'],
  id: string
) {
  return Object.values(transactions).filter(
    tr => !isDeletedTransaction(tr) && tr.tag?.includes(id)
  )
}

export type TCategoryArchiveAction =
  'archive' | 'archiveWithChildren' | 'restore'

export function categoryArchivePatch(
  tags: TDataStore['tag'],
  tag: TTag,
  action: TCategoryArchiveAction
): TIntentPatch {
  const archive = action !== 'restore'
  const related = Object.values(tags).filter(
    other =>
      other.id === tag.id ||
      (action !== 'archive' && other.parent === tag.id) ||
      (!archive && other.id === tag.parent)
  )
  return {
    tag: related
      .filter(other => Boolean(other.archive) !== archive)
      .map(other => ({ id: other.id, archive })),
  }
}

export function categoryRemovalPatch(
  data: TDataStore,
  id: string,
  replacement: string | null
): TIntentPatch {
  if (
    !data.tag[id] ||
    id === 'null' ||
    replacement === id ||
    (replacement !== null && (!data.tag[replacement] || replacement === 'null'))
  )
    return {}
  const children = Object.values(data.tag).filter(tag => tag.parent === id)
  return {
    tag: children.map(tag => ({ id: tag.id, parent: null })),
    transaction:
      replacement === null
        ? []
        : transactionsUsingCategory(data.transaction, id).map(tr => ({
            id: tr.id,
            tag: [
              ...new Set(tr.tag!.map(tag => (tag === id ? replacement : tag))),
            ],
          })),
    deletion: [{ object: 'tag', id }],
  }
}
