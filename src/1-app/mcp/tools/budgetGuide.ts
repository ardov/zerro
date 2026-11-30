export const guideTopics = [
  'month',
  'nested-overspending',
  'starting-funds',
  'restart',
  'rollover',
  'goal-timing',
  'income-percentage',
  'currency',
  'goals',
  'transfers',
  'recovery',
] as const

type Topic = (typeof guideTopics)[number]
type Article = { question: string; explanation: string; example: string }

/** English only: an agent translates for the person it talks to. */
const articles: Record<Topic, Article> = {
  'starting-funds': {
    question: 'Where did the money in my first budget come from?',
    explanation:
      'Check which accounts participate in the budget. Zerro reconstructs their earlier balances from recorded transactions and present balances. When importing a Zenmoney budget, it copies saved nonzero monthly expense budgets for categories.',
    example:
      'An account holds 800 today after one purchase of 50. If it had no other movements, it already held 850 before that purchase.',
  },
  restart: {
    question: 'What does restarting a budget change?',
    explanation:
      'Ask which month the person wants to restart. The app adjusts assignments in that month and the preceding month, then clears later assignments for existing envelopes. It preserves goals and transactions. The person can undo the pending restart in History.',
    example:
      'A September restart also adjusts August assignments and clears October assignments. Review those months before syncing.',
  },
  rollover: {
    question: 'Which balances carry into the next month?',
    explanation:
      'Positive own balances carry forward. A negative own balance carries only when the envelope has negative carryover enabled.',
    example:
      'If an envelope ends at −15 and receives 80 next month, it normally has 80 available. With negative carryover it has 65 before new purchases.',
  },
  'goal-timing': {
    question: 'How do I plan an irregular purchase?',
    explanation:
      'Goals continue from their starting month until replaced or stopped. A person can stop a goal in the first skipped month and set it again when contributions resume. Check later months after editing an earlier goal. The spending average uses net tree activity over up to twelve previous months, including months with zero recorded activity.',
    example:
      'After paying a three-month bill in March, stop the monthly contribution in April and schedule it again in June.',
  },
  'income-percentage': {
    question: 'Which receipts count towards a percentage goal?',
    explanation:
      'Use the Income section of the month overview. Debt and transfer activity have separate sections. For a category that keeps incoming money, the income base includes its positive net activity.',
    example:
      'A category keeps a 90 refund and records 30 in spending. It adds 60 to the income base. At 10%, the contribution from this income is 6.',
  },
  currency: {
    question: 'Why did an envelope change without a new purchase?',
    explanation:
      'Check the envelope currency and the rate for its month. The current month uses its own saved quotes and falls back to live quotes for missing currencies. When two budget accounts exchange currencies, the difference in the value of the two legs affects the budget.',
    example:
      'At a budget rate of 2 dollars per euro, exchanging 18 dollars for 10 euros increases the value of budget funds by 2 dollars.',
  },
  month: {
    question: 'How much money is left to assign this month?',
    explanation:
      'Accounts hold money. Envelopes reserve it for a purpose. Zerro uses calendar months. Future assignments reserve part of today’s funds. Scheduled payments do not fund envelopes.',
    example:
      'If there are 350 free before future assignments and next month already has 100 assigned, 250 remain to assign.',
  },
  'nested-overspending': {
    question:
      'Why does a child show a deficit while its parent still has money?',
    explanation:
      'A child deficit reduces the parent’s own available amount once. Positive child balances contribute to the tree total. Monthly overspending counts the negative own balance of each top-level envelope. The app covers funded children first and leaves spending by an unassigned child with its parent.',
    example:
      'A parent has 100. Its unassigned child spends 25. The child shows −25 and the parent has 75 left. In another family, a parent with −20 of its own and 30 available in a child shows a tree total of 10 and contributes −20 to monthly overspending.',
  },
  goals: {
    question: 'What monthly contribution does my goal require?',
    explanation:
      'A monthly savings goal counts this month’s assignments. A monthly spending goal also counts money carried in. A dated savings goal divides the remaining target across the months up to and including the deadline. A balance goal without a deadline tracks available funds and is excluded from overall monthly progress.',
    example:
      'With a target of 120 and 40 carried in, a monthly spending goal asks for 80. A monthly savings goal still asks for a contribution of 120.',
  },
  transfers: {
    question:
      'How can a transfer, refund or debt repayment affect an envelope?',
    explanation:
      'Follow the budget side of a transfer across the budget boundary. A transfer to an off-budget account is spending in its envelope. Income sent straight to an envelope replenishes it. Other incoming money joins general income. A person’s debt balances are recorded separately by currency.',
    example:
      'A 60 transfer from a budget account to off-budget savings uses 60 in the savings envelope. A 60 transfer between two budget accounts in the same currency leaves the budget unchanged.',
  },
  recovery: {
    question: 'Where should I look when balances or transactions seem wrong?',
    explanation:
      'Check the date, accounts, currencies and filters first. The person can undo pending commands in History. After sync they can choose a retained history point or a backup in the app and review the resulting restoration before sending it.',
    example:
      'If a purchase is visible in Zenmoney, check the transaction period and filters in Zerro before creating another purchase.',
  },
}

const references: Record<Topic, string[]> = {
  'starting-funds': ['get_budget_month: freeFunds', 'search_transactions'],
  restart: ['get_budget_months: toBeAssigned', 'get_envelope: own.assigned'],
  rollover: ['get_envelope: carryNegatives, own.carryover, own.available'],
  'goal-timing': ['get_envelope: goal, tree.activity'],
  'income-percentage': [
    'get_budget_month: income',
    'get_budget_goals: needNow',
  ],
  currency: ['get_envelope: currency, display, tree.activity'],
  month: ['get_budget_month: toBeAssigned, assignedInFuture'],
  'nested-overspending': [
    'get_envelope: parentId, own.available, tree.available',
    'get_budget_month: overspending',
  ],
  goals: [
    'get_envelope: goal, tree.assigned, tree.carryover',
    'get_budget_goals: needNow',
  ],
  transfers: [
    'get_envelope: keepIncome, tree.activity',
    'search_transactions',
    'get_debtors',
  ],
  recovery: ['search_transactions', 'get_budget_month'],
}

export function getBudgetGuide(topic?: Topic) {
  if (topic) return { topic, ...articles[topic], references: references[topic] }
  return {
    topics: guideTopics.map(id => ({ id, question: articles[id].question })),
  }
}
