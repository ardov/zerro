import { z } from 'zod'
import Decimal from 'decimal.js-light'
import { core } from '@/zerro-core/redux'
import type { TISOMonth } from '@/6-shared/types'
import { toISODate } from '@/6-shared/helpers/date'
import {
  envelopeRef,
  goalValue,
  monthSchema,
  resolveMonth,
  selectedEnvelope,
} from './budgetReads'
import { defineTool, ToolError } from './registry'

const types = core.goals.goalType
const goal = z
  .strictObject({
    type: z
      .enum(types)
      .optional()
      .describe(
        'monthly saves an amount each month; monthlySpend provides a monthly spending target; targetBalance saves toward a balance; incomePercent saves a share of income.'
      ),
    amount: z
      .number()
      .positive()
      .optional()
      .describe('Positive target in the envelope currency for a money goal.'),
    percent: z
      .number()
      .positive()
      .optional()
      .describe(
        'For incomePercent only, use percentage points: 15 means 15 percent of income.'
      ),
    deadlineMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[012])$/)
      .nullable()
      .optional()
      .describe(
        'Optional targetBalance deadline YYYY-MM, as in the month picker. Null removes an existing deadline.'
      ),
  })
  .refine(value => Object.keys(value).length > 0, 'Specify a goal field.')

export const setBudgetGoal = defineTool(
  'set_budget_goal',
  'Create or edit one envelope goal starting in a budget month. Omitted fields of an existing goal are retained. Pass null to stop the goal from this month. This changes the target, not assigned funds.',
  'staged',
  z.strictObject({
    envelope: envelopeRef,
    month: monthSchema,
    goal: goal.nullable(),
  }),
  (input, cx) => {
    const { id } = selectedEnvelope(input.envelope, cx)
    const month = resolveMonth(cx.view, input.month)
    const existing = cx.view.goals.getAll()[month]?.[id]?.goal
    const draft = input.goal
    let next: core.goals.TGoal | null = null
    if (draft) {
      const type = draft.type ?? existing?.type
      if (!type)
        throw new ToolError(
          'invalid_input',
          'Specify a type when creating a goal.'
        )
      const inPercent = type === types.INCOME_PERCENT
      if (inPercent ? draft.amount !== undefined : draft.percent !== undefined)
        throw new ToolError(
          'invalid_input',
          inPercent
            ? 'Use percent for an income percentage goal.'
            : 'Use amount in the envelope currency.'
        )
      const amount = inPercent
        ? draft.percent === undefined
          ? undefined
          : new Decimal(draft.percent).div(100).toNumber()
        : draft.amount
      const savedAmount =
        amount ?? (type === existing?.type ? existing.amount : undefined)
      if (savedAmount === undefined)
        throw new ToolError(
          'invalid_input',
          'Specify the amount or percent when creating or changing goal type.'
        )
      if (savedAmount === 0)
        throw new ToolError(
          'invalid_input',
          'The goal value is too small to store.'
        )
      next = { type, amount: savedAmount }
      if (draft.deadlineMonth !== undefined && type !== types.TARGET_BALANCE)
        throw new ToolError(
          'invalid_input',
          'Only targetBalance has a deadline.'
        )
      if (type === types.TARGET_BALANCE) {
        if (
          draft.deadlineMonth &&
          draft.deadlineMonth < cx.view.calendar.getCurrentMonth() &&
          draft.deadlineMonth !== existing?.end?.slice(0, 7)
        )
          throw new ToolError(
            'invalid_input',
            'Choose a current or future deadline month.'
          )
        const end =
          draft.deadlineMonth === undefined
            ? existing?.end
            : draft.deadlineMonth
              ? toISODate(draft.deadlineMonth as TISOMonth)
              : undefined
        if (end) next.end = end
      }
    }
    if (
      next?.type === existing?.type &&
      next?.amount === existing?.amount &&
      next?.end === existing?.end
    )
      throw new ToolError('no_change', 'The effective goal already matches.')
    cx.stage((data, ctx) => core.goals.compileSet(data, month, id, next, ctx), {
      verb: 'goal-set',
      args: { id },
    })
    return {
      result: {
        envelopeId: id,
        month,
        goal: next && {
          type: next.type,
          ...goalValue(next),
          ...(next.end && { end: next.end }),
        },
        amountUnit: next?.type === types.INCOME_PERCENT ? 'percent' : 'money',
      },
    }
  }
)
