import { z } from 'zod'
import {
  AccountType,
  balanceCorrectionTypes,
  type TAccount,
  type TDataStore,
} from '@/6-shared/types'
import { core } from '@/zerro-core/redux'
import { createReferences } from './references'
import { defineTool, resolveNamed, ToolError } from './registry'

const currency = z.string().trim().min(1)
const money = z
  .number()
  .refine(n => Number(n.toFixed(4)) === n, 'Use up to four decimal places.')
const changes = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('Account title shown throughout the app.'),
    currency: z
      .strictObject({
        from: currency.describe(
          'Current account currency code from get_accounts.'
        ),
        to: currency.describe('Requested new account currency code.'),
      })
      .optional()
      .describe(
        'After the person confirms the currency change, pass the current and new currency codes. Existing numeric amounts are reinterpreted.'
      ),
    type: z
      .enum([AccountType.Cash, AccountType.Ccard, AccountType.Checking])
      .optional()
      .describe(
        'Only cash, card and checking accounts can switch between those three types.'
      ),
    bank: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Local bank ID as a string or exact name. Null clears the bank. Available on cards, checking, deposits and loans.'
      ),
    inBalance: z
      .boolean()
      .optional()
      .describe(
        'Include this account in the balance. A title ending in 📍 also includes it in the Zerro budget.'
      ),
    savings: z
      .boolean()
      .optional()
      .describe('Savings flag for cash, cards and checking accounts.'),
    archived: z
      .boolean()
      .optional()
      .describe(
        'Archive or restore the account without deleting its transactions.'
      ),
    currentBalance: money
      .optional()
      .describe(
        'Set the current balance by adjusting the opening balance in the account currency. Mutually exclusive with openingBalance.'
      ),
    openingBalance: money
      .optional()
      .describe(
        'Set the opening balance in the account currency. This also shifts the current balance. Available for cash, cards, checking and electronic money.'
      ),
    creditLimit: money
      .nonnegative()
      .optional()
      .describe(
        'Nonnegative credit limit in the account currency, for cards and checking accounts.'
      ),
    correctionMode: z
      .enum(balanceCorrectionTypes)
      .optional()
      .describe(
        'Bank balance discrepancy handling: ask, create a correction, update the balance, or disable corrections.'
      ),
  })
  .refine(
    value =>
      Object.keys(value).length > 0 &&
      Object.values(value).every(field => field !== undefined),
    'Supply a value for each requested change.'
  )

export function accountSettings(row: TAccount, data: TDataStore) {
  if (!core.accounts.canEditAccount(row)) return null
  const { ordinary, bankForm, hasBank } = core.accounts.accountFormFields(
    row.type
  )
  return {
    type: row.type,
    inBalance: row.inBalance,
    nativeBalance: row.balance,
    ...(ordinary && { savings: !!row.savings }),
    ...(core.accounts.hasOpeningBalance(row) && {
      openingBalance: row.startBalance,
    }),
    ...(bankForm && { creditLimit: row.creditLimit }),
    ...(hasBank && {
      bankId: row.company,
      bankName: row.company == null ? null : data.company[row.company]?.title,
      correctionMode: core.accounts.getCorrectionMode(row),
    }),
  }
}

export const editAccount = defineTool(
  'edit_account',
  'Edit one existing account using its settings form. Read get_accounts with includeSettings first. Use an ID for ambiguous names. Omitted fields are preserved.',
  'staged',
  z.strictObject({
    account: z.string().min(1).describe('Account ID or unambiguous title.'),
    changes,
  }),
  ({ account, changes }, cx) => {
    const row = createReferences(cx.view).payingAccount(account)
    const {
      name: title,
      currency,
      bank,
      archived: archive,
      currentBalance,
      openingBalance,
      correctionMode: balanceCorrectionType,
      ...rest
    } = changes
    const before = core.accounts.accountFormFields(row.type)
    const after = core.accounts.accountFormFields(rest.type ?? row.type)
    if (
      (rest.type !== undefined && !before.ordinary) ||
      (rest.savings !== undefined && !after.ordinary) ||
      (rest.creditLimit !== undefined && !after.bankForm) ||
      ((bank !== undefined || balanceCorrectionType !== undefined) &&
        !after.hasBank) ||
      ((openingBalance !== undefined || currentBalance !== undefined) &&
        !core.accounts.hasOpeningBalance({ type: rest.type ?? row.type }))
    )
      throw new ToolError(
        'invalid_input',
        'This field is unavailable for the account type.'
      )
    if (openingBalance !== undefined && currentBalance !== undefined)
      throw new ToolError(
        'invalid_input',
        'Supply only one of currentBalance and openingBalance.'
      )
    if (core.accounts.isZerroDataAccount({ title }))
      throw new ToolError('invalid_input', 'This account title is reserved.')
    const { data } = cx.view
    const patch: core.accounts.AccountSettingsPatch = { ...rest }
    if (title !== undefined) patch.title = title
    if (archive !== undefined) patch.archive = archive
    if (balanceCorrectionType !== undefined)
      patch.balanceCorrectionType = balanceCorrectionType
    if (bank !== undefined) {
      const banks = Object.values(data.company)
        .filter(b => !b.deleted || b.id === row.company)
        .map(b => ({ id: String(b.id), name: b.title, country: b.countryCode }))
      patch.company =
        bank === null ? null : Number(resolveNamed(bank, banks, 'bank').id)
    }
    if (currency) {
      if (currency.from !== data.instrument[row.instrument]?.shortTitle)
        throw new ToolError(
          'stale',
          'The account currency has changed. Read the account again.'
        )
      const chosen = Object.values(data.instrument).find(
        i => i.shortTitle === currency.to
      )
      if (!chosen)
        throw new ToolError('invalid_input', 'Unknown account currency.')
      patch.instrument = chosen.id
    }
    if (openingBalance !== undefined) patch.startBalance = openingBalance
    if (currentBalance !== undefined)
      patch.startBalance = core.accounts.linkedBalance(
        currentBalance,
        row.balance,
        row.startBalance
      )
    cx.stage(data => core.accounts.compileSettings(data, row.id, patch), {
      verb: 'account-settings-changed',
      args: { id: row.id },
    })
    return { result: { accountId: row.id } }
  }
)
