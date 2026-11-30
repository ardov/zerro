import type { useTranslation } from 'react-i18next'
import { formatAbsoluteTimestamp } from '@/6-shared/helpers/date'
import { getDateFilterLabel } from './dateFilterLabel'
import { core } from '@/zerro-core/redux'

export type Clause = core.transactions.TTransactionFilterClause
export type QuickFilter = { clauses: [Clause, ...Clause[]]; count: number }
export type AddableFilterKind = Exclude<
  Clause['kind'],
  'search' | 'activity' | 'expression'
>
export type SelectKind = 'tag' | 'account' | 'type' | 'merchant' | 'debtor'
export type EditableFilterKind = SelectKind | 'amount' | 'date' | 'changed'
export type AmountClause = Extract<Clause, { kind: 'amount' }>
export type DateClause = Extract<Clause, { kind: 'date' }>

export const filterKinds: AddableFilterKind[] = [
  'account',
  'tag',
  'merchant',
  'debtor',
  'type',
  'amount',
  'date',
  'changed',
  'viewed',
  'deleted',
]

export function upsertFilter(
  query: core.transactions.TTransactionQuery,
  clause: Clause
): core.transactions.TTransactionQuery {
  const exists = query.clauses.some(item => item.kind === clause.kind)
  return {
    clauses: exists
      ? query.clauses.map(item => (item.kind === clause.kind ? clause : item))
      : [...query.clauses, clause],
  }
}

export function makeDefaultClause(kind: AddableFilterKind): Clause {
  switch (kind) {
    case 'account':
      return { kind, ids: [] }
    case 'tag':
    case 'debtor':
    case 'merchant':
      return { kind, ids: [] }
    case 'type':
      return { kind, values: [] }
    case 'amount':
    case 'date':
    case 'changed':
      return { kind }
    case 'viewed':
      return { kind, value: false }
    case 'deleted':
      return { kind, mode: 'include' }
  }
}

export function isSelectKind(kind: Clause['kind']): kind is SelectKind {
  return (
    kind === 'tag' ||
    kind === 'account' ||
    kind === 'type' ||
    kind === 'debtor' ||
    kind === 'merchant'
  )
}

export function isEditableKind(
  kind: Clause['kind']
): kind is EditableFilterKind {
  return (
    isSelectKind(kind) ||
    kind === 'amount' ||
    kind === 'date' ||
    kind === 'changed'
  )
}

export function isEmptyClause(clause: Clause): boolean {
  if (
    clause.kind === 'account' ||
    clause.kind === 'tag' ||
    clause.kind === 'debtor' ||
    clause.kind === 'merchant'
  )
    return !clause.ids.length
  if (clause.kind === 'type') return !clause.values.length
  if (clause.kind === 'amount') {
    return (
      clause.gte === undefined &&
      clause.lte === undefined &&
      !clause.currencies?.length
    )
  }
  if (clause.kind === 'changed')
    return !clause.period && clause.at === undefined
  if (clause.kind === 'date') return !clause.from && !clause.to
  return false
}

export type ClauseLabelContext = {
  debtors: Record<string, string>
  accounts: ReturnType<typeof core.accounts.usePopulated>
  envelopes: ReturnType<typeof core.envelopes.selectAll>
  merchants: ReturnType<typeof core.merchants.useAll>
  tags: ReturnType<typeof core.tags.selectPopulated>
  t: ReturnType<typeof useTranslation>['t']
  language: string
  today: number
}

type EntityClause = Extract<
  Clause,
  { kind: 'account' | 'debtor' | 'merchant' | 'tag' }
>

/** Every name an entity filter selects, in its order. */
export function getEntityNames(
  clause: EntityClause,
  context: ClauseLabelContext
) {
  const { accounts, tags, merchants, debtors, t } = context
  switch (clause.kind) {
    case 'account':
      return clause.ids.map(id => accounts[id]?.title || id)
    case 'debtor':
      return clause.ids.map(id => debtors[id] || id)
    case 'merchant':
      return clause.ids.map(id =>
        id === null ? t('noMerchant') : merchants[id]?.title || id
      )
    case 'tag':
      return clause.ids.map(id => tags[id]?.name || id)
  }
}

export function getClauseLabel(
  clause: Clause,
  context: ClauseLabelContext
): string {
  const { envelopes, t, language, today } = context
  switch (clause.kind) {
    case 'expression':
      return clause.title || t('customFilter')
    case 'account':
    case 'debtor':
    case 'merchant':
    case 'tag': {
      const names = getEntityNames(clause, context)
      return names.length
        ? joinLabels(names, name => name)
        : t(clause.kind === 'tag' ? 'category' : clause.kind)
    }
    case 'activity': {
      const { TrFilterMode } = core.transactions
      const name = joinLabels(
        clause.envelopeIds,
        id => envelopes[id]?.name || id
      )
      switch (clause.mode) {
        case TrFilterMode.TransferFees:
          return t('budgets:activityStats.fxDifference')
        case TrFilterMode.GeneralIncome:
        case TrFilterMode.Income:
          return t('activityIncome', { name })
        case TrFilterMode.Outcome:
          return t('activityExpenses', { name })
        case TrFilterMode.All: {
          if (clause.envelopeIds.length !== 1) return name
          const [id] = clause.envelopeIds
          const { type } = core.envelopes.envId.parse(id)
          if (type === core.envelopes.EnvType.Account)
            return t('activityTransfers', { name })
          if (
            type === core.envelopes.EnvType.Merchant ||
            type === core.envelopes.EnvType.Payee
          )
            return t('activityDebts', { name })
          break
        }
      }
      return name
    }
    case 'type':
      return clause.values.length
        ? clause.values.map(value => getTypeLabel(value, t)).join(', ')
        : t('transactionType')
    case 'amount':
      return getAmountLabel(clause, t, language)
    case 'changed':
      if (clause.at !== undefined)
        return t('modifiedAt', { date: formatAbsoluteTimestamp(clause.at) })
      return clause.period
        ? getChangedPeriodLabel(clause.period, t, true)
        : t('lastChanged')
    case 'date':
      return getDateFilterLabel(clause, t, language, new Date(today))
    case 'viewed':
      return clause.value ? t('viewed') : t('onlyNew')
    case 'deleted':
      return clause.mode === 'only' ? t('onlyDeleted') : t('showDeleted')
    case 'search':
      return clause.value
  }
}

export function getAmountLabel(
  clause: AmountClause,
  t: ReturnType<typeof useTranslation>['t'],
  language: string
): string {
  const currency = clause.currencies?.join(', ')
  const amount = getAmountBoundsLabel(clause, t, language)
  return currency
    ? amount
      ? `${amount} ${currency}`
      : currency
    : amount || t('amount')
}

function getAmountBoundsLabel(
  clause: AmountClause,
  t: ReturnType<typeof useTranslation>['t'],
  language: string
): string {
  const format = (value: number) =>
    new Intl.NumberFormat(language).format(value)

  if (clause.gte !== undefined && clause.lte !== undefined) {
    if (clause.gte === clause.lte) return format(clause.gte)
    return `${format(clause.gte)}–${format(clause.lte)}`
  }
  if (clause.gte !== undefined)
    return `${t('amountFromShort')} ${format(clause.gte)}`
  if (clause.lte !== undefined)
    return `${t('amountToShort')} ${format(clause.lte)}`
  return ''
}

export function getKindLabel(
  kind: AddableFilterKind,
  t: ReturnType<typeof useTranslation>['t']
) {
  switch (kind) {
    case 'changed':
      return t('lastChanged')
    case 'date':
      return t('date')
    case 'debtor':
      return t('debtor')
    case 'merchant':
      return t('merchant')
    case 'account':
      return t('account')
    case 'tag':
      return t('category')
    case 'type':
      return t('transactionType')
    case 'amount':
      return t('amount')
    case 'viewed':
      return t('onlyNew')
    case 'deleted':
      return t('showDeleted')
  }
}

export function getTypeLabel(
  type: core.transactions.TrFilterType,
  t: ReturnType<typeof useTranslation>['t']
) {
  switch (type) {
    case core.transactions.TrFilterType.Income:
      return t('transactionType_income')
    case core.transactions.TrFilterType.Outcome:
      return t('transactionType_outcome')
    case core.transactions.TrFilterType.Transfer:
      return t('transactionType_transfer')
    case core.transactions.TrFilterType.Debt:
      return t('transactionType_debt')
  }
}

export function joinLabels<T>(
  values: T[],
  getLabel: (value: T) => string
): string {
  const labels = values.map(getLabel)
  if (labels.length <= 2) return labels.join(', ')
  return `${labels[0]} +${labels.length - 1}`
}

export function getChangedPeriodLabel(
  period: core.transactions.TChangedPeriod,
  t: ReturnType<typeof useTranslation>['t'],
  modified = false
) {
  if (period === 'today') return t(modified ? 'modifiedToday' : 'common:today')
  if (period === 'yesterday')
    return t(modified ? 'modifiedYesterday' : 'common:yesterday')
  const preset = core.transactions.changedPeriods.find(
    item => item.value === period
  )!
  return t(modified ? 'modifiedLastDays' : 'lastDays', {
    count: preset.before - preset.from,
  })
}
