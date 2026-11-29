import { z } from 'zod'
import type { TTransactionPatch } from './entities/transactions/types'
import type { TTagPatch } from './entities/tags'
import type { TMerchantPatch } from './entities/merchants'

const id = z.string().min(1)
const namedRow = z.object({ id, title: z.string() }).passthrough()
const posting = z
  .object({
    id,
    date: z.iso.date(),
    incomeAccount: id,
    outcomeAccount: id,
    income: z.number().finite().nonnegative(),
    outcome: z.number().finite().nonnegative(),
  })
  .passthrough()

export type TSettingsOperation =
  | { type: 'category.remove'; id: string; replacement: string | null }
  | {
      type: 'account.adjustOpeningBalance'
      transaction: TTransactionPatch
      categoryId: string
      category: TTagPatch
      merchant?: TMerchantPatch
    }

export function isSettingsOperation(value: {
  type: string
}): value is TSettingsOperation {
  return (
    value.type === 'category.remove' ||
    value.type === 'account.adjustOpeningBalance'
  )
}

export function validateSettingsOperation(operation: TSettingsOperation) {
  if (operation.type === 'category.remove') {
    id.parse(operation.id)
    id.nullable().parse(operation.replacement)
    return
  }
  const row = posting.parse(operation.transaction)
  if (
    row.incomeAccount !== row.outcomeAccount ||
    row.income > 0 === row.outcome > 0
  )
    throw new Error('Invalid opening balance adjustment')
  id.parse(operation.categoryId)
  namedRow.parse(operation.category)
  if (operation.merchant) namedRow.parse(operation.merchant)
}
