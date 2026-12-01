import { z } from 'zod'
import Decimal from 'decimal.js-light'
import type { TISOMonth } from '@/6-shared/types'
import { endOfMonth } from 'date-fns'
import {
  nextMonth,
  parseDate,
  toISODate,
  toISOMonth,
} from '@/6-shared/helpers/date'
import { core } from '@/zerro-core/redux'
import type { ReplicaView } from './replicaView'
import {
  defineTool,
  paginate,
  resolveNamed,
  ToolError,
  type ToolContext,
} from './registry'
import { getBudgetGuide, guideTopics } from './budgetGuide'

type TEnvelopeId = core.envelopes.TEnvelopeId

export const monthSchema = z
  .string()
  .regex(/^(?:current|next|\d{4}-(?:0[1-9]|1[012]))$/)
  .describe(
    'Calendar month YYYY-MM, current or next according to the app clock.'
  )
const pageFields = {
  offset: z
    .number()
    .int()
    .nonnegative()
    .default(0)
    .describe('Start at this zero-based row offset.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe('Maximum rows to return.'),
}
export const currencySchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .optional()
  .describe(
    'Display currency code. Defaults to the current app display currency.'
  )

export function resolveMonth(view: ReplicaView, requested: string): TISOMonth {
  const current = view.calendar.getCurrentMonth()
  const resolved =
    requested === 'current'
      ? current
      : requested === 'next'
        ? toISOMonth(nextMonth(current))
        : requested
  const months = view.months.getList()
  if (!months.includes(resolved as TISOMonth)) {
    throw new ToolError(
      'invalid_input',
      'Month is outside the projected budget range.',
      {
        requested,
        firstMonth: months[0],
        lastMonth: months.at(-1),
      }
    )
  }
  return resolved as TISOMonth
}

function monthRange(view: ReplicaView, from: string, to: string) {
  const first = resolveMonth(view, from)
  const last = resolveMonth(view, to)
  if (first > last)
    throw new ToolError(
      'invalid_input',
      'Start month must precede or equal end month.'
    )
  return view.months.getList().filter(month => month >= first && month <= last)
}

export function envelopeChoices(view: ReplicaView) {
  const envelopes = view.envelopes.getAll()
  return Object.values(envelopes).map(({ id, name, parent, type }) => ({
    id,
    name,
    parentId: parent,
    parentName: parent ? envelopes[parent]?.name : undefined,
    type,
  }))
}

export const envelopeRef = z
  .string()
  .trim()
  .min(1)
  .describe(
    'Envelope ID returned by a budget read or exact unambiguous name. A category uses its tag#… envelope ID.'
  )
export function selectedEnvelope(ref: string, cx: ToolContext) {
  const { id } = resolveNamed(ref, envelopeChoices(cx.view), 'envelope')
  return cx.view.envelopes.getAll()[id]
}
type Envelope = ReturnType<typeof selectedEnvelope>
const { EnvType } = core.envelopes
export function envelopeSettings(env: Envelope, cx: ToolContext) {
  const { data } = cx.view
  const tag = env.type === EnvType.Tag ? data.tag[env.entityId] : undefined
  return {
    canRename: core.envelopes.canRename(env.id),
    name: env.originalName,
    currency: env.currency,
    currencies: cx.envelopeCurrencies(env.currency),
    visibility: env.visibility,
    keepIncome: env.keepIncome,
    comment: env.comment,
    ...(tag && {
      categoryId: tag.id,
      color: env.colorHex,
      icon: tag.icon,
      showIncome: tag.showIncome,
      showOutcome: tag.showOutcome,
      archived: !!tag.archive,
    }),
  }
}

export function goalValue(goal: core.goals.TGoal) {
  return goal.type === core.goals.goalType.INCOME_PERCENT
    ? { percent: new Decimal(goal.amount).times(100).toNumber() }
    : { amount: goal.amount }
}

export function readBudget(view: ReplicaView, displayCurrency: string) {
  const warnings = new Set<string>()
  const ratesFor = view.fx.getGetter()
  const money = (
    value: core.fxRates.TFxAmount,
    month: TISOMonth,
    currency = displayCurrency
  ) => {
    const { rates } = ratesFor(month)
    // A single native amount needs no exchange rate. Preserve zero even for a missing quote.
    const nonzero = Object.entries(value).filter(([, amount]) => amount !== 0)
    if (nonzero.length === 0) return 0
    if (
      nonzero.length === 1 &&
      nonzero[0][0] === currency &&
      Number.isFinite(nonzero[0][1])
    )
      return nonzero[0][1]
    const amount = core.fxRates.convert(
      Object.fromEntries(nonzero),
      currency,
      rates
    )
    if (
      Number.isFinite(amount) &&
      rates[currency] > 0 &&
      nonzero.every(([code]) => rates[code] > 0)
    )
      return amount
    warnings.add(
      `Could not value ${nonzero.map(([code]) => code).join(', ')} in ${currency} for ${month}.`
    )
    return null
  }
  const totals = (month: TISOMonth) => {
    const row = view.months.getTotals()[month]
    return {
      month,
      currency: displayCurrency,
      toBeAssigned: money(row.toBeAssigned, month),
      income: money(
        view.activity.getSorted()[month]?.incomesTotal.total ?? {},
        month
      ),
      assignedInFuture: money(row.assignedInFuture, month),
      freeFunds: money(row.freeFunds, month),
      overspending: money(row.overspend, month),
    }
  }
  const envelope = (month: TISOMonth, id: TEnvelopeId) => {
    const row = view.envelopes.getMetrics()[month][id]
    const meta = view.envelopes.getAll()[id]
    const goal = view.goals.getAll()[month][id]
    if (
      goal &&
      (!Number.isFinite(goal.needNow) || !Number.isFinite(goal.progress))
    )
      warnings.add(`Could not calculate goal progress for ${id} in ${month}.`)
    const goalData = goal
      ? {
          type: goal.goal.type,
          ...goalValue(goal.goal),
          deadline: goal.goal.end ?? null,
          currency: row.currency,
          amountUnit: goal.goal.type === 'incomePercent' ? 'percent' : 'money',
          needNow: Number.isFinite(goal.needNow) ? goal.needNow : null,
          progress: Number.isFinite(goal.progress) ? goal.progress : null,
        }
      : null
    return {
      month,
      id,
      name: row.name,
      parentId: row.parent,
      currency: row.currency,
      keepIncome: meta.keepIncome,
      carryNegatives: row.carryNegatives,
      own: {
        assigned: money(row.selfAssigned, month, row.currency),
        available: money(row.selfAvailable, month, row.currency),
        carryover: money(row.selfLeftover, month, row.currency),
        activity: money(row.selfActivity, month, row.currency),
      },
      tree: {
        assigned: money(row.totalAssigned, month, row.currency),
        available: money(row.totalAvailable, month, row.currency),
        carryover: money(row.totalLeftover, month, row.currency),
        activity: money(row.totalActivity, month, row.currency),
      },
      display: {
        currency: displayCurrency,
        assigned: money(row.totalAssigned, month),
        available: money(row.totalAvailable, month),
      },
      goal: goalData,
      guideTopic:
        (row.parent || row.children.length > 0) &&
        row.selfAvailable[row.currency] < 0
          ? 'nested-overspending'
          : undefined,
    }
  }
  return { totals, envelope, money, warnings }
}

const monthRead = defineTool(
  'get_budget_month',
  'Start budget planning with whole-month totals and a page of envelopes. An account holds money; an envelope reserves money for a purpose. Assigned is this month’s allocation. Available includes carryover and activity. Tree figures include children; own figures describe the envelope itself.',
  'read-only',
  z.strictObject({
    month: monthSchema.default('current'),
    currency: currencySchema,
    ...pageFields,
  }),
  (input, snap) => {
    const month = resolveMonth(snap.view, input.month)
    const reader = readBudget(snap.view, input.currency ?? snap.displayCurrency)
    const page = paginate(envelopeChoices(snap.view), input.offset, input.limit)
    const envelopes = {
      ...page,
      items: page.items.map(({ id }) => {
        const row = reader.envelope(month, id)
        return {
          id,
          name: row.name,
          parentId: row.parentId,
          currency: row.currency,
          ownAssigned: row.own.assigned,
          ownAvailable: row.own.available,
          ownCarryover: row.own.carryover,
          treeAssigned: row.tree.assigned,
          treeAvailable: row.tree.available,
          treeCarryover: row.tree.carryover,
          goal: row.goal,
          display: row.display,
          guideTopic: row.guideTopic,
        }
      }),
    }
    const months = snap.view.months.getList()
    return {
      result: {
        ...reader.totals(month),
        firstMonth: months[0],
        lastMonth: months.at(-1),
        envelopes,
      },
      warnings: [...reader.warnings],
    }
  }
)

const monthsRead = defineTool(
  'get_budget_months',
  'Compare full-month budget totals across a bounded series; each row includes a calendar month and display currency.',
  'read-only',
  z.strictObject({
    from: monthSchema,
    to: monthSchema,
    currency: currencySchema,
    ...pageFields,
  }),
  (input, snap) => {
    const reader = readBudget(snap.view, input.currency ?? snap.displayCurrency)
    const page = paginate(
      monthRange(snap.view, input.from, input.to),
      input.offset,
      input.limit
    )
    return {
      result: { ...page, items: page.items.map(reader.totals) },
      warnings: [...reader.warnings],
    }
  }
)

const envelopeRead = defineTool(
  'get_envelope',
  'Explain one envelope over one or more months. Own amounts belong to this envelope; tree amounts include all its children. Fetch the parent by parentId to explain a child deficit. Amounts use the envelope currency unless marked display. Pass an item’s transactionQueries.own or .tree as the query to search_transactions to inspect the matching activity.',
  'read-only',
  z.strictObject({
    envelope: z.string().min(1).describe('Envelope ID or exact name.'),
    from: monthSchema.default('current'),
    to: monthSchema.optional(),
    currency: currencySchema,
    ...pageFields,
  }),
  (input, snap) => {
    const entity = resolveNamed(
      input.envelope,
      envelopeChoices(snap.view),
      'envelope'
    )
    const reader = readBudget(snap.view, input.currency ?? snap.displayCurrency)
    const page = paginate(
      monthRange(snap.view, input.from, input.to ?? input.from),
      input.offset,
      input.limit
    )
    return {
      result: {
        ...entity,
        settings: envelopeSettings(
          snap.view.envelopes.getAll()[entity.id],
          snap
        ),
        ...page,
        items: page.items.map(month => {
          // The same shape as a budget list in the app: activity plus a date chip.
          const activityQuery = (scope: 'self' | 'tree') => ({
            clauses: [
              {
                kind: 'activity',
                envelopeIds: [entity.id],
                mode: core.transactions.TrFilterMode.Envelope,
                scope,
              },
              {
                kind: 'date',
                from: toISODate(month),
                to: toISODate(endOfMonth(parseDate(month))),
              },
            ],
          })
          return {
            ...reader.envelope(month, entity.id),
            transactionQueries: {
              own: activityQuery('self'),
              tree: activityQuery('tree'),
            },
          }
        }),
      },
      warnings: [...reader.warnings],
    }
  }
)

const goalsRead = defineTool(
  'get_budget_goals',
  'Read the goals active in a month, their deadlines, native currency and remaining amount to assign.',
  'read-only',
  z.strictObject({
    month: monthSchema.default('current'),
    currency: currencySchema,
    ...pageFields,
  }),
  (input, snap) => {
    const month = resolveMonth(snap.view, input.month)
    const displayCurrency = input.currency ?? snap.displayCurrency
    const reader = readBudget(snap.view, displayCurrency)
    const page = paginate(
      Object.values(snap.view.goals.getAll()[month]),
      input.offset,
      input.limit
    )
    const items = page.items.map(goal => {
      const row = reader.envelope(month, goal.id)
      return {
        envelopeId: row.id,
        name: row.name,
        ...row.goal,
        displayNeedNow: reader.money({ [goal.currency]: goal.needNow }, month),
      }
    })
    return {
      result: { month, displayCurrency, ...page, items },
      warnings: [...reader.warnings],
    }
  }
)

const debtorsRead = defineTool(
  'get_debtors',
  'Read current balances by person across recorded debts. Positive is owed to the user. Retain individual currencies alongside the display total.',
  'read-only',
  z.strictObject({ currency: currencySchema, ...pageFields }),
  (input, snap) => {
    const displayCurrency = input.currency ?? snap.displayCurrency
    const month = snap.view.calendar.getCurrentMonth()
    const reader = readBudget(snap.view, displayCurrency)
    const page = paginate(
      Object.values(snap.view.debtors.getAll()),
      input.offset,
      input.limit
    )
    const items = page.items.map(({ id, name, balance }) => ({
      id,
      name,
      balances: balance,
      displayBalance: reader.money(balance, month),
    }))
    return {
      result: { month, displayCurrency, ...page, items },
      warnings: [...reader.warnings],
    }
  }
)

const guide = defineTool(
  'get_budget_guide',
  'Learn how Zerro calculates budgets. Omit the topic for the topic index. Each example uses fictional amounts and points to relevant Tools and fields.',
  'read-only',
  z.strictObject({
    topic: z
      .enum(guideTopics)
      .optional()
      .describe('Budget guide topic. Omit for the index.'),
  }),
  input => ({ result: getBudgetGuide(input.topic) })
)

export const budgetReads = [
  monthRead,
  monthsRead,
  envelopeRead,
  goalsRead,
  debtorsRead,
  guide,
]
