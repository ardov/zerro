import { accountSettings } from './accountSettings'
import { z } from 'zod'
import { core } from '@/zerro-core/redux'
import { isPaymentAccount, paymentAccountTitleKey } from './references'
import { defineTool, paginate } from './registry'

export const getAccounts = defineTool(
  'get_accounts',
  'Read accounts to see where money is held or choose an account ID. Balances use one display currency at current rates. For a write, ask which account the person means if its name matches several accounts. A higher balance does not identify their choice.',
  'read-only',
  z.strictObject({
    currency: z
      .string()
      .min(1)
      .max(16)
      .optional()
      .describe('Display currency code. Defaults to the open budget currency.'),
    includeSettings: z
      .boolean()
      .default(false)
      .describe(
        'Include settings and native balances for editing. Null settings mean the account is read-only.'
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('Start at this row. Use nextOffset for the next page.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(25)
      .describe('Maximum number of accounts to return.'),
  }),
  (input, { view, displayCurrency }) => {
    const { data } = view
    const currency = input.currency ?? displayCurrency
    const { rates } = view.fx.getCurrentRates()
    const warnings: string[] = []
    const rows = Object.values(data.account)
      .filter(row => !core.accounts.isZerroDataAccount(row))
      .sort((a, b) => a.id.localeCompare(b.id))
    const titleCounts = new Map<string, number>()
    for (const row of rows) {
      if (!isPaymentAccount(row)) continue
      const title = paymentAccountTitleKey(row.title)
      titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1)
    }
    const page = paginate(rows, input.offset, input.limit)
    const items = page.items.map(row => {
      const native = data.instrument[row.instrument]?.shortTitle
      let balance: number | null = null
      if (row.balance === 0 || native === currency) balance = row.balance
      else if (native && rates[native] > 0 && rates[currency] > 0)
        balance = core.fxRates.convert(
          { [native]: row.balance },
          currency,
          rates
        )
      if (balance === null || !Number.isFinite(balance)) {
        balance = null
        warnings.push(
          `Balance unavailable for account ${row.id} in ${currency}.`
        )
      }
      const matchingNames = isPaymentAccount(row)
        ? (titleCounts.get(paymentAccountTitleKey(row.title)) ?? 0)
        : 0
      if (matchingNames > 1)
        warnings.push(
          'This account name also belongs to another account. Before writing, ask the person to distinguish them.'
        )
      return {
        id: row.id,
        name: row.title,
        ...(matchingNames > 1 && { matchingNames }),
        accountCurrency: native ?? null,
        archived: row.archive,
        ...(input.includeSettings && { settings: accountSettings(row, data) }),
        inBudget: core.accounts.isZerroInBudgetAccount(row),
        balance,
      }
    })
    return { result: { ...page, items, currency }, warnings }
  }
)
