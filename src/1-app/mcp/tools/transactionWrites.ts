import { z } from 'zod'
import type { TISODate, TTransaction, TTransactionId } from '@/6-shared/types'
import { core } from '@/zerro-core/redux'
import { getRootUserId } from '@/zerro-core/replica'
import { defineTool, ToolError, type TCompile } from './registry'
import type { ReplicaView } from './replicaView'

type TTransactionEditablePatch = core.transactions.TTransactionEditablePatch
import { createReferences } from './references'

const ref = z.string().trim().min(1).describe('Exact ID or unambiguous title.')
const amount = z
  .number()
  .min(0.0001)
  .describe('Positive amount in the named account currency, at least 0.0001.')
const date = z.iso.date().describe('Local transaction date, YYYY-MM-DD.')
const viewed = z
  .boolean()
  .describe(
    'False shows the New marker. True marks the transaction as reviewed.'
  )
const categories = z
  .array(ref)
  .max(100)
  .describe(
    'Category IDs, tag envelope IDs or names. The first is the budget category. Use [] to clear.'
  )
const editChanges = z.strictObject({
  categories: categories.optional(),
  merchant: ref
    .nullable()
    .optional()
    .describe(
      'Existing merchant ID or title. Null clears it. Debts require a counterparty.'
    ),
  comment: z
    .string()
    .nullable()
    .optional()
    .describe('Literal comment. Null clears it.'),
  viewed: viewed.optional(),
})
const transferFields = {
  fromAccount: ref.describe(
    'ID or unambiguous title of the account sending the money.'
  ),
  toAccount: ref.describe(
    'ID or unambiguous title of the other account receiving the money.'
  ),
  sent: amount.describe(
    'Positive amount debited in the sending account currency.'
  ),
  received: amount
    .optional()
    .describe(
      'Positive amount credited in the receiving account currency. Omit it to use sent for a same-currency transfer. Required across currencies.'
    ),
}
const postingFields = {
  account: ref.describe(
    'ID or unambiguous title of the account paying or receiving money. For a debt, use the real account that moved money.'
  ),
  amount,
}
const createEntry = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z
      .enum(['expense', 'income'])
      .describe(
        'Expense takes money from the account. Income adds money to it.'
      ),
    ...postingFields,
    categories: categories.optional(),
    merchant: ref
      .optional()
      .describe('Existing merchant ID or unambiguous title.'),
  }),
  z.strictObject({
    kind: z
      .enum(['lent', 'borrowed'])
      .describe(
        'Lent pays money to the counterparty. Borrowed receives money from the counterparty.'
      ),
    ...postingFields,
    counterparty: z
      .union([
        ref,
        z.strictObject({ payee: ref.describe('Free-text counterparty name.') }),
      ])
      .describe('Existing merchant ID or title, or a free-text payee.'),
  }),
  z.strictObject({ kind: z.literal('transfer'), ...transferFields }),
])
type TransferInput = Extract<z.infer<typeof createEntry>, { kind: 'transfer' }>

type References = ReturnType<typeof createReferences>

function transferAmounts(refs: References, input: TransferInput) {
  const from = refs.payingAccount(input.fromAccount)
  const to = refs.payingAccount(input.toAccount)
  if (from.id === to.id)
    throw new ToolError(
      'invalid_input',
      'Choose two different transfer accounts.'
    )
  if (from.instrument !== to.instrument && input.received === undefined)
    throw new ToolError(
      'invalid_input',
      'Specify the received amount for a cross-currency transfer.'
    )
  return { from, to, sent: input.sent, received: input.received ?? input.sent }
}

const create = defineTool(
  'create_transaction',
  'Stage one expense, income, transfer, loan or borrowing as New by default. Use the account title given by the person. If several accounts match, ask which one before writing; never choose an ID by position or balance. Supply a fresh requestId for each purchase. If the reply is lost, look up the same ID before retrying; never generate a new ID for a retry.',
  'staged',
  z.strictObject({
    requestId: z
      .uuid()
      .optional()
      .describe(
        'A fresh UUID for this creation, also used as its transaction ID. An existing ID is never overwritten.'
      ),
    date,
    entry: createEntry.describe(
      'Choose the operation kind and supply its account and money fields.'
    ),
    comment: z
      .string()
      .optional()
      .describe('Optional note displayed on the transaction.'),
    viewed: viewed
      .default(false)
      .describe(
        'Defaults to false so the person sees New. Set true for an already reviewed transaction.'
      ),
  }),
  (input, cx) => {
    const { data } = cx.view
    const refs = createReferences(cx.view)
    if (getRootUserId(data.user) === null)
      throw new ToolError('blocked', 'The active account is not ready.')
    const transactionId = input.requestId?.toLowerCase() as
      TTransactionId | undefined
    if (transactionId && data.transaction[transactionId])
      throw new ToolError(
        'already_exists',
        'This transaction ID already exists. Inspect the existing row before reporting success.',
        { transactionId }
      )
    const details = {
      transactionId,
      date: input.date as TISODate,
      comment: input.comment,
      viewed: input.viewed,
    }
    const { entry } = input
    let compile: TCompile<{ transactionId: string }>
    if (entry.kind === 'transfer') {
      const { from, to, sent, received } = transferAmounts(refs, entry)
      const transfer = {
        ...details,
        fromAccountId: from.id,
        toAccountId: to.id,
        sent,
        received,
      }
      compile = (current, ctx) =>
        core.transactions.compileCreateTransfer(current, transfer, ctx)
    } else {
      const accountId = refs.payingAccount(entry.account).id
      const merchantRef =
        'counterparty' in entry ? entry.counterparty : entry.merchant
      const merchant =
        typeof merchantRef === 'string' ? refs.merchant(merchantRef) : undefined
      if ('counterparty' in entry && !cx.summaryContext.debtAccountId)
        throw new ToolError(
          'blocked',
          'The active replica has no debt account.'
        )
      const posting = {
        ...details,
        accountId,
        kind: entry.kind,
        amount: entry.amount,
        merchant: merchant && { id: merchant.id },
        payee:
          typeof merchantRef === 'object' ? merchantRef.payee : merchant?.name,
        tagIds:
          'categories' in entry && entry.categories
            ? core.transactions.normalizeTags(entry.categories.map(refs.tag))
            : undefined,
      }
      compile = (current, ctx) =>
        core.transactions.compileCreatePosting(current, posting, ctx)
    }
    const receipt = cx.stage(compile, {
      verb: 'transaction-created',
    })
    return {
      result: {
        transactionId: receipt.transactionId,
        date: input.date,
        viewed: input.viewed,
        ...entry,
        ...(input.comment !== undefined && { comment: input.comment }),
      },
    }
  }
)

function editableRow(data: ReplicaView['data'], id: string) {
  const row = Object.hasOwn(data.transaction, id) && data.transaction[id]
  if (!row || row.deleted)
    throw new ToolError('not_found', 'Transaction is missing or deleted.', {
      id,
    })
  return row
}

function sharedPatch(
  refs: References,
  input: z.infer<typeof editChanges>
): TTransactionEditablePatch {
  const patch: TTransactionEditablePatch = {}
  if (input.categories !== undefined) {
    const ids = core.transactions.normalizeTags(input.categories.map(refs.tag))
    patch.tag = ids.length ? ids : null
  }
  if (input.merchant !== undefined) {
    const merchant = input.merchant ? refs.merchant(input.merchant) : null
    patch.merchant = merchant?.id ?? null
    patch.payee = merchant?.name ?? null
  }
  if (input.viewed !== undefined) patch.viewed = input.viewed
  if (input.comment !== undefined) patch.comment = input.comment || null
  return patch
}

function validateFields(
  type: core.transactions.TrType,
  patch: TTransactionEditablePatch
) {
  if (
    type === core.transactions.TrType.Transfer &&
    (patch.merchant !== undefined || patch.tag !== undefined)
  )
    throw new ToolError(
      'invalid_input',
      'Transfers cannot use a merchant or category.'
    )
  if (
    (type === core.transactions.TrType.IncomeDebt ||
      type === core.transactions.TrType.OutcomeDebt) &&
    patch.merchant === null
  )
    throw new ToolError('invalid_input', 'A debt requires a counterparty.')
}

function onlyChanges(row: TTransaction, patch: TTransactionEditablePatch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([key, value]) => {
      if (key === 'viewed') return core.transactions.isViewed(row) !== value
      if (key === 'tag') {
        const before = row.tag ?? []
        const after = (value as string[] | null) ?? []
        return (
          before.length !== after.length ||
          before.some((id, i) => id !== after[i])
        )
      }
      return row[key as keyof TTransaction] !== value
    })
  ) as TTransactionEditablePatch
}

const edit = defineTool(
  'edit_transactions',
  'Stage the same categories, merchant, literal comment or viewed state (false marks New) on one or more transactions by ID. All changes form one undoable action.',
  'staged',
  z.strictObject({
    ids: z
      .array(ref)
      .min(1)
      .max(100)
      .describe('Exact transaction IDs from search_transactions.'),
    changes: editChanges,
  }),
  ({ ids, changes }, cx) => {
    const { data } = cx.view
    const patch = sharedPatch(createReferences(cx.view), changes)
    const debtId = cx.summaryContext.debtAccountId
    const updates = [...new Set(ids)].flatMap(id => {
      const row = editableRow(data, id)
      validateFields(core.transactions.getType(row, debtId), patch)
      const changed = onlyChanges(row, patch)
      return Object.keys(changed).length ? [{ id, ...changed }] : []
    })
    if (!updates.length)
      throw new ToolError(
        'no_change',
        'The selected transactions already have these values.'
      )
    cx.stage(
      current => core.transactions.compilePatch(current, updates),
      updates.length === 1
        ? { verb: 'transaction-edited', args: { id: updates[0].id } }
        : { verb: 'transactions-bulk-edited' }
    )
    return {
      result: {
        count: updates.length,
        transactionIds: updates.map(row => row.id),
        changes: patch,
      },
    }
  }
)

export const transactionWriteTools = [create, edit]
