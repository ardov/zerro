import { MoneyDecimal } from '../foundation/decimal'
import { type TCompiled, type TCoreContext } from '../../../types'
import { compilePatchAccount, type TAccount } from './entities/accounts'
import { makeTag, type TTag } from './entities/tags'
import {
  compileCreatePosting,
  preparePosting,
  type TCreatePostingInput,
} from './entities/transactions/commands'
import { getRootUserId } from './entities/users'
import { entityOperations } from './operations'
import type { TDataStore, TIntentPatch } from './model/store'
import type { TSettingsOperation } from './settingsOperations'

export function hasOpeningBalance(account: Pick<TAccount, 'type'>) {
  return ['cash', 'checking', 'ccard', 'emoney'].includes(account.type)
}

export function linkedBalance(
  newValue: number,
  previousValue: number,
  previousLinkedValue: number
) {
  return new MoneyDecimal(newValue)
    .minus(previousValue)
    .plus(previousLinkedValue)
    .toDecimalPlaces(4)
    .toNumber()
}

const adjustmentTitles = [
  'Корректировка',
  'Correction',
  'Adjustment',
  'Коригування',
  'Ajuste',
  'Correção',
  'Korekta',
  'עריכה',
].map(title => title.toLowerCase())
export function findAdjustmentCategory(tags: Record<string, TTag>) {
  const matches = Object.values(tags).filter(tag =>
    adjustmentTitles.includes(tag.title.trim().toLowerCase())
  )
  return (
    matches.find(tag => !tag.archive && !tag.parent) ??
    matches.find(tag => !tag.archive) ??
    matches[0]
  )
}

export type OpeningBalanceAdjustment = {
  accountId: string
  opening: number
  instrument: number
  category: TTag
  posting: TCreatePostingInput
}

/** Saving the prefilled category on its original account moves the signed amount
 * out of the opening balance in the same undoable command as the posting. */
export function compileOpeningBalanceAdjustment(
  data: TDataStore,
  input: OpeningBalanceAdjustment,
  ctx: TCoreContext
): TCompiled<{ transactionId: string } | undefined> {
  const { posting, category } = input
  if (
    (posting.kind !== 'income' && posting.kind !== 'expense') ||
    !posting.tagIds?.includes(category.id)
  )
    return compileCreatePosting(data, posting, ctx)

  const account = data.account[input.accountId]
  const moveOpening = posting.accountId === input.accountId
  if (
    moveOpening &&
    (!account ||
      !hasOpeningBalance(account) ||
      account.instrument !== input.instrument ||
      account.startBalance !== input.opening ||
      !input.opening)
  )
    return { operations: [], receipt: undefined }

  const existing = data.tag[category.id] ?? findAdjustmentCategory(data.tag)
  const user = getRootUserId(data.user)
  if (user === null) return { operations: [], receipt: undefined }
  const fallback = makeTag(
    { user, title: category.title, showIncome: true, showOutcome: true },
    ctx
  )
  const resolved = existing ?? fallback
  const dataWithCategory = existing
    ? data
    : { ...data, tag: { ...data.tag, [resolved.id]: resolved } }
  const adjustedPosting = {
    ...posting,
    tagIds: [
      ...new Set(
        posting.tagIds.map(id => (id === category.id ? resolved.id : id))
      ),
    ],
  }
  if (!moveOpening) {
    const saved = compileCreatePosting(dataWithCategory, adjustedPosting, ctx)
    return {
      ...saved,
      operations: [
        ...(existing ? [] : entityOperations(data, { tag: [resolved] })),
        ...saved.operations,
      ],
    }
  }
  const { transaction, merchant } = preparePosting(
    dataWithCategory,
    adjustedPosting,
    ctx
  )
  return {
    receipt: { transactionId: transaction.id },
    operations: [
      {
        type: 'account.adjustOpeningBalance',
        transaction,
        categoryId: resolved.id,
        category: fallback,
        merchant,
      },
    ],
  }
}

export function openingAdjustmentPatch(
  data: TDataStore,
  operation: Extract<
    TSettingsOperation,
    { type: 'account.adjustOpeningBalance' }
  >
): TIntentPatch {
  const { transaction, categoryId, category, merchant } = operation
  const account =
    transaction.incomeAccount && data.account[transaction.incomeAccount]
  if (
    !account ||
    !hasOpeningBalance(account) ||
    data.transaction[transaction.id]
  )
    return {}

  const currentCategory =
    data.tag[categoryId] ?? findAdjustmentCategory(data.tag)
  const resolved = currentCategory ?? data.tag[category.id] ?? category
  const tag = transaction.tag?.flatMap(id =>
    id === categoryId ? [resolved.id] : data.tag[id] ? [id] : []
  )
  const signed = (transaction.income ?? 0) - (transaction.outcome ?? 0)
  return {
    tag: data.tag[resolved.id] ? undefined : [resolved],
    merchant: merchant && !data.merchant[merchant.id] ? [merchant] : undefined,
    account: compilePatchAccount(data.account, {
      id: account.id,
      startBalance: linkedBalance(0, signed, account.startBalance),
    }).account,
    transaction: [
      {
        ...transaction,
        incomeInstrument: account.instrument,
        outcomeInstrument: account.instrument,
        tag: tag?.length ? [...new Set(tag)] : null,
        merchant:
          transaction.merchant &&
          (data.merchant[transaction.merchant] ||
            merchant?.id === transaction.merchant)
            ? transaction.merchant
            : null,
      },
    ],
  }
}
