import { z } from 'zod'
import type { TISOMonth } from '@/6-shared/types'
import { core } from '@/zerro-core/redux'
import { getRootUserId } from '@/zerro-core/replica'
import { createZerroSession } from '@/zerro-core/headless'
import {
  currencySchema,
  envelopeChoices,
  monthSchema,
  readBudget,
  resolveMonth,
} from './budgetReads'
import {
  defineTool,
  resolveNamed,
  ToolError,
  type ToolContext,
} from './registry'

type TEnvelopeId = core.envelopes.TEnvelopeId

// Projections over a simulated replica never create entities.
const previewContext = {
  now: () => Date.now(),
  uuid: () => {
    throw new Error('A preview must not generate ids')
  },
}

const reference = z
  .string()
  .min(1)
  .max(512)
  .describe('Existing envelope ID or unambiguous name.')
const adjustment = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('set'),
    envelope: reference,
    amount: z
      .number()
      .finite()
      .describe(
        'New absolute tree assignment, including children, in the envelope currency.'
      ),
    currency: z
      .string()
      .min(1)
      .max(24)
      .describe('Native currency of this envelope.'),
  }),
  z.strictObject({
    action: z.literal('clear'),
    envelope: reference,
  }),
])
const request = z.strictObject({
  month: monthSchema,
  currency: currencySchema,
  assignments: z
    .array(adjustment)
    .min(1)
    .max(100)
    .describe('One change per envelope for the selected month.'),
})
type Request = z.infer<typeof request>

function funding(reader: ReturnType<typeof readBudget>, month: TISOMonth) {
  const { toBeAssigned, freeFunds, assignedInFuture, overspending } =
    reader.totals(month)
  return { toBeAssigned, freeFunds, assignedInFuture, overspending }
}

function positions(
  reader: ReturnType<typeof readBudget>,
  ids: TEnvelopeId[],
  month: TISOMonth
) {
  return ids.map(id => {
    const row = reader.envelope(month, id)
    return {
      id,
      name: row.name,
      currency: row.currency,
      amounts: {
        ownAssigned: row.own.assigned,
        treeAssigned: row.tree.assigned,
        ownAvailable: row.own.available,
        treeAvailable: row.tree.available,
        goalNeed: row.goal?.needNow ?? null,
      },
    }
  })
}

/** A short fingerprint of a plan's figures: equal tokens mean equal figures. */
function fingerprint(value: unknown) {
  const text = JSON.stringify(value)
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

function planAssignments(input: Request, cx: ToolContext) {
  const { view } = cx
  const { data } = view
  const displayCurrency = input.currency ?? cx.displayCurrency
  const month = resolveMonth(view, input.month)
  const envelopes = envelopeChoices(view)
  const affected = new Set<TEnvelopeId>()
  const changed = new Set<TEnvelopeId>()
  const changes = input.assignments.map(item => {
    const env = resolveNamed(item.envelope, envelopes, 'envelope')
    const currency = view.envelopes.getAll()[env.id].currency
    if (item.action === 'set' && currency !== item.currency)
      throw new ToolError(
        'invalid_input',
        'The assignment must use the envelope currency.',
        { id: env.id, currency }
      )
    if (changed.has(env.id))
      throw new ToolError(
        'invalid_input',
        'Two assignments address the same envelope.',
        { id: env.id }
      )
    changed.add(env.id)
    affected.add(env.id)
    if (env.parentId) affected.add(env.parentId)
    return { id: env.id, total: item.action === 'clear' ? null : item.amount }
  })

  let compiled: ReturnType<typeof core.budgets.compileMonthlyAssignments>
  try {
    compiled = core.budgets.compileMonthlyAssignments(data, month, changes)
  } catch (error) {
    if (error instanceof core.budgets.BudgetValuationError)
      throw new ToolError('blocked', error.message)
    throw error
  }
  // The figures after the change come from a draft replica on its own graph,
  // so a preview never displaces what the open tab has computed.
  const proposed = core.commands.simulate(data, compiled.operations)
  const simulated = proposed
    ? createZerroSession(proposed, previewContext)
    : view

  const beforeReader = readBudget(view, displayCurrency)
  const afterReader = readBudget(simulated, displayCurrency)
  const ids = [...affected].sort()
  const after = new Map(
    positions(afterReader, ids, month).map(row => [row.id, row.amounts])
  )
  const envelopeRows = positions(beforeReader, ids, month).map(row => ({
    id: row.id,
    name: row.name,
    currency: row.currency,
    before: row.amounts,
    after: after.get(row.id)!,
  }))
  const result = {
    month,
    displayCurrency,
    envelopes: envelopeRows,
    before: funding(beforeReader, month),
    after: funding(afterReader, month),
  }
  const warnings = [
    ...new Set([...beforeReader.warnings, ...afterReader.warnings]),
  ]
  if (warnings.length)
    throw new ToolError(
      'blocked',
      'The budget cannot be valued at the available exchange rates.',
      { warnings }
    )
  return {
    compiled: proposed && compiled,
    result,
    planToken: fingerprint([getRootUserId(data.user), result]),
  }
}

export const previewBudgetAssignments = defineTool(
  'preview_budget_assignments',
  'Preview without changing the budget. “Add 500” to an existing tree assignment of 2,000 means set 2,500; “assign a total of 500” means set 500. Read the current tree assignment in the envelope currency first. Compare alternative plans without writing. To apply a plan the person agreed to, pass the same assignments and the returned planToken to stage_budget_assignments.',
  'read-only',
  request,
  (input, cx) => {
    const { result, planToken } = planAssignments(input, cx)
    return { result: { ...result, planToken } }
  }
)

export const stageBudgetAssignments = defineTool(
  'stage_budget_assignments',
  'Apply one agreed allocation from a preview. Every figure is checked against the preview before one command enters History. The person can undo the full plan and chooses when to sync.',
  'staged',
  request.extend({
    planToken: z
      .string()
      .min(1)
      .max(32)
      .describe('The planToken returned by preview_budget_assignments.'),
  }),
  (input, cx) => {
    const { compiled, result, planToken } = planAssignments(input, cx)
    // A plan already applied is reported as such, not as a stale preview.
    if (!compiled)
      throw new ToolError(
        'no_change',
        'The envelopes already have these assignments.'
      )
    if (planToken !== input.planToken)
      throw new ToolError(
        'stale',
        'Funding or envelope figures have changed. Preview this plan again.',
        result
      )
    cx.stage(() => compiled, { verb: 'budget-set' })
    return { result }
  }
)
