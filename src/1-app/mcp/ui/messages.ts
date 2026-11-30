import { i18n } from '@/6-shared/localization'
import ru from './ru.json'

export const en: typeof ru = {
  other: 'Checking the request',
  actions: {
    listTools: 'Checking available tools',
    get_accounts: 'Checking accounts',
    get_budget_month: 'Checking the monthly budget',
    get_budget_months: 'Comparing budget months',
    get_envelope: 'Checking the envelope',
    get_budget_goals: 'Checking goals',
    get_debtors: 'Checking debts',
    get_budget_guide: 'Reading the budgeting guide',
    preview_budget_assignments: 'Calculating a budget plan',
    stage_budget_assignments: 'Updated budget assignments',
    find_transaction_entities: 'Looking for categories or merchants',
    search_transactions: 'Searching transactions',
    report_transaction_activity: 'Calculating transaction totals',
    open_transaction_list: 'Opening the transaction list',
    create_transaction: 'Added a transaction',
    edit_transactions: 'Updated transactions',
  },
  changedTransactions_one: 'Updated {{count}} transaction',
  changedTransactions_few: 'Updated {{count}} transactions',
  changedTransactions_many: 'Updated {{count}} transactions',
  changedTransactions_other: 'Updated {{count}} transactions',
  unsuccessful: {
    stage_budget_assignments: 'Budget assignments were left unchanged',
    create_transaction: 'Transaction was not added',
    edit_transactions: 'Transactions were left unchanged',
  },
  errors: {
    invalid_input: 'Could not use those arguments.',
    not_found: 'No match found.',
    ambiguous: 'Several matches need clarification.',
    no_change: 'The requested values already match.',
    already_exists: 'A transaction with this ID already exists.',
    blocked: 'This action is currently unavailable.',
    stale: 'The data changed and needs another check.',
    internal: 'Could not complete the request.',
  },
}

i18n.addResourceBundle('en', 'agentActivity', en)
i18n.addResourceBundle('ru', 'agentActivity', ru)
