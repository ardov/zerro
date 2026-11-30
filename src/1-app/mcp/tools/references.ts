import type { TAccount } from '@/6-shared/types'
import { core } from '@/zerro-core/redux'
import type { ReplicaView } from './replicaView'
import { resolveNamed } from './registry'

const { EnvType, envId } = core.envelopes

type Row = { id: string; name: string }

export function paymentAccountTitleKey(title: string) {
  return title.trim().toLowerCase()
}

// The debt account is a bookkeeping counterpart, not a payment choice.
export function isPaymentAccount(account: TAccount) {
  return account.type !== 'debt' && !core.accounts.isZerroDataAccount(account)
}

function lazy<T extends Row>(
  rows: () => T[],
  kind: string,
  titleKey?: (name: string) => string
) {
  let cache: T[] | undefined
  return (ref: string) => resolveNamed(ref, (cache ??= rows()), kind, titleKey)
}

/** Name resolution shared by every tool: an exact ID wins, then a unique title. */
export function createReferences(view: ReplicaView) {
  const { data } = view
  const accounts = Object.values(data.account).filter(
    account => !core.accounts.isZerroDataAccount(account)
  )
  const anyAccount = lazy(
    () =>
      accounts.map(row => ({
        id: row.id,
        name: row.title,
        type: row.type,
        currency: data.instrument[row.instrument]?.shortTitle,
      })),
    'account'
  )
  const payingAccount = lazy(
    () =>
      accounts.filter(isPaymentAccount).map(row => ({
        id: row.id,
        name: row.title,
        currency: data.instrument[row.instrument]?.shortTitle,
      })),
    'account',
    paymentAccountTitleKey
  )
  const tagByName = lazy(
    () =>
      Object.values(data.tag).map(row => ({
        id: row.id,
        name: row.title,
        parentId: row.parent,
        parentName: row.parent ? data.tag[row.parent]?.title : undefined,
      })),
    'category'
  )
  return {
    /** A category ID, title or tag envelope ID. `null` names "no category". */
    tag(ref: string): string {
      const id = ref.startsWith(`${EnvType.Tag}#`)
        ? envId.parse(ref as core.envelopes.TEnvelopeId).id
        : ref
      return id === 'null' ? id : tagByName(id).id
    },
    merchant: lazy(
      () =>
        Object.values(data.merchant).map(row => ({
          id: row.id,
          name: row.title,
        })),
      'merchant'
    ),
    account: (ref: string) => data.account[anyAccount(ref).id],
    payingAccount: (ref: string) => data.account[payingAccount(ref).id],
    debtor: lazy(
      () =>
        Object.values(view.debtors.getAll()).map(row => ({
          id: row.id,
          name: row.name,
        })),
      'debtor'
    ),
    envelope: lazy(
      () =>
        Object.values(view.envelopes.getAll()).map(row => ({
          id: row.id,
          name: row.name,
        })),
      'envelope'
    ),
  }
}
