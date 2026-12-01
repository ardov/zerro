import { z } from 'zod'
import { core } from '@/zerro-core/redux'

const { changedPeriods, TrFilterMode, TrFilterType } = core.transactions

/** Limits of one compound rule. */
const expressionLimits = { rules: 100, depth: 6 } as const

const ref = z.string().trim().min(1).max(160)
const refs = z.array(ref).min(1).max(100)
const date = z.iso.date()

const leaf = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('tag'),
    ids: refs.describe(
      'Match any listed category on an income or expense. Use "null" for uncategorised. Children are separate categories.'
    ),
  }),
  z.strictObject({
    kind: z.literal('account'),
    ids: refs.describe(
      'Match any listed account on either side of the transaction.'
    ),
  }),
  z.strictObject({ kind: z.literal('debtor'), ids: refs }),
  z.strictObject({
    kind: z.literal('merchant'),
    ids: z.array(ref.nullable()).min(1).max(100),
  }),
  z.strictObject({
    kind: z.literal('type'),
    values: z.array(z.enum(TrFilterType)).min(1).max(4),
  }),
  z
    .strictObject({
      kind: z.literal('date'),
      from: date.optional().describe('Inclusive first accounting date.'),
      to: date.optional().describe('Inclusive last accounting date.'),
    })
    .refine(({ from, to }) => from || to, 'Specify a start or end date.')
    .refine(
      ({ from, to }) => !(from && to && from > to),
      'The start date (from) must be on or before the end date (to).'
    )
    .meta({
      description:
        'Supply from, to or both. When both are present, from must be on or before to.',
      anyOf: [{ required: ['from'] }, { required: ['to'] }],
    }),
  z
    .strictObject({
      kind: z.literal('amount'),
      gte: z
        .number()
        .optional()
        .describe('Inclusive minimum in the matching side’s currency.'),
      lte: z
        .number()
        .optional()
        .describe('Inclusive maximum in the matching side’s currency.'),
      currencies: refs.optional(),
    })
    .refine(
      ({ gte, lte, currencies }) =>
        (gte !== undefined || lte !== undefined || currencies?.length) &&
        !(gte !== undefined && lte !== undefined && gte > lte),
      'Provide an ordered amount range or a currency.'
    )
    .meta({
      description:
        'Supply gte, lte or currencies. Bounds apply to the same side in its own currency, with gte at most lte.',
      anyOf: [
        { required: ['gte'] },
        { required: ['lte'] },
        { required: ['currencies'] },
      ],
    }),
  z.strictObject({ kind: z.literal('search'), value: ref }),
  z.strictObject({
    kind: z.literal('viewed'),
    value: z
      .boolean()
      .describe(
        'False selects New transactions. True selects reviewed transactions.'
      ),
  }),
  z
    .strictObject({
      kind: z.literal('changed'),
      at: z
        .number()
        .int()
        .optional()
        .describe(
          'Exact update timestamp in Unix milliseconds. Takes precedence over period.'
        ),
      period: z.enum(changedPeriods.map(p => p.value)).optional(),
    })
    .refine(
      ({ at, period }) => at !== undefined || period,
      'Provide an update time or period.'
    )
    .meta({
      description: 'Supply at or a relative calendar period.',
      anyOf: [{ required: ['at'] }, { required: ['period'] }],
    }),
  z.strictObject({
    kind: z.literal('activity'),
    envelopeIds: z.array(ref).max(100),
    scope: z.enum(['self', 'tree']),
    mode: z.enum(TrFilterMode),
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  }),
])

type Leaf = z.input<typeof leaf>
type Rule =
  | Leaf
  | { kind: 'ids'; ids: string[] }
  | { kind: 'all' | 'any'; rules: Rule[] }
  | { kind: 'not'; rule: Rule }
  | { kind: 'spending'; expenses: Rule; refunds?: Rule }

const rule: z.ZodType<Rule> = z.lazy(() =>
  z.union([
    leaf,
    z.strictObject({ kind: z.literal('ids'), ids: z.array(ref).max(10000) }),
    z.strictObject({
      kind: z.enum(['all', 'any']),
      rules: z.array(rule).min(1).max(30),
    }),
    z.strictObject({ kind: z.literal('not'), rule }),
    z.strictObject({
      kind: z.literal('spending'),
      expenses: rule,
      refunds: rule.optional(),
    }),
  ])
)

function withinLimits(root: Rule) {
  let count = 0
  const visit = (part: Rule, depth: number): boolean => {
    if (++count > expressionLimits.rules || depth > expressionLimits.depth)
      return false
    switch (part.kind) {
      case 'all':
      case 'any':
        return part.rules.every(child => visit(child, depth + 1))
      case 'not':
        return visit(part.rule, depth + 1)
      case 'spending':
        return (
          visit(part.expenses, depth + 1) &&
          (!part.refunds || visit(part.refunds, depth + 1))
        )
      default:
        return true
    }
  }
  return visit(root, 0)
}

const deletedKind = z.literal('deleted')
const expressionKind = z.literal('expression')
const clause = z.union([
  leaf,
  z.strictObject({
    kind: deletedKind,
    mode: z.enum(['include', 'only', 'hide']),
  }),
  z.strictObject({
    kind: expressionKind,
    rule: rule
      .refine(
        withinLimits,
        `Use at most ${expressionLimits.rules} rules and ${expressionLimits.depth} nested groups.`
      )
      .describe(
        `Up to ${expressionLimits.rules} rules in total, nested at most ${expressionLimits.depth} levels below the root.`
      ),
    title: z.string().trim().min(1).max(80).optional(),
  }),
])

const filterKinds = [
  ...leaf.options.map(option => option.shape.kind.value),
  deletedKind.value,
  expressionKind.value,
]
const combinationRule =
  'Use each kind at most once in clauses. Top-level clauses are ANDed. For either of two accounts, put both IDs in one account clause. For more complex alternatives, put the rules inside one expression.'

/** The JSON grammar of a transaction query. References are plain strings:
 * a consumer that accepts names resolves them to IDs after parsing. */
export const transactionQuerySchema = z
  .strictObject({
    clauses: z
      .array(clause)
      .max(20)
      .refine(
        clauses => new Set(clauses.map(c => c.kind)).size === clauses.length,
        combinationRule
      )
      .meta({
        description: combinationRule,
        allOf: filterKinds.map(kind => ({
          contains: { properties: { kind: { const: kind } } },
          minContains: 0,
          maxContains: 1,
        })),
      }),
  })
  .describe(
    'Top-level filters all apply. Use one expression for groups all/any/not, IDs, or spending with explicit expense/refund evidence. A date or payment currency alone does not identify a trip.'
  )

export type TTransactionQueryInput = z.output<typeof transactionQuerySchema>
export type TTransactionRuleInput = Rule
export type TTransactionLeafInput = Leaf

// Compile-time check: every domain clause must be expressible in the schema.
type FitsQuery<T extends z.input<typeof transactionQuerySchema>> = T
type FitsRule<T extends Rule> = T
export type TDomainQueryFitsSchema = [
  FitsQuery<core.transactions.TTransactionQuery>,
  FitsRule<core.transactions.TTransactionExpression>,
]
