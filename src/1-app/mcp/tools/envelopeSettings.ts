import { z } from 'zod'
import { core } from '@/zerro-core/redux'
import { selectableIcons } from '@/3-widgets/AppearancePicker/icons'
import { envelopeRef, selectedEnvelope } from './budgetReads'
import { defineTool, resolveNamed, ToolError } from './registry'

const { EnvType } = core.envelopes
const changes = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Rename the underlying category, savings account or debt counterparty. Uncategorised and free-text payees have fixed names.'
      ),
    currency: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        'Budget currency of this envelope. Choose a code from get_envelope.settings.currencies.'
      ),
    visibility: z
      .enum(core.envelopes.envelopeVisibility)
      .optional()
      .describe(
        'visible always shows the envelope, hidden hides it, auto follows activity.'
      ),
    keepIncome: z
      .boolean()
      .optional()
      .describe(
        'True keeps income in this envelope. False routes it to general income.'
      ),
    comment: z
      .string()
      .optional()
      .describe('Envelope note. An empty string clears the note.'),
    color: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .nullable()
      .optional()
      .describe('Category only. Six-digit hex color or null to reset.'),
    icon: z
      .string()
      .trim()
      .min(1)
      .nullable()
      .optional()
      .describe(
        'Category only. Picker icon ID or exact English picker label, e.g. Groceries. Null resets the icon.'
      ),
    showIncome: z
      .boolean()
      .optional()
      .describe(
        'Category only. Offer this category for incoming transactions.'
      ),
    showOutcome: z
      .boolean()
      .optional()
      .describe(
        'Category only. Offer this category for outgoing transactions.'
      ),
    archive: z
      .enum(['archive', 'archiveWithChildren', 'restore'])
      .optional()
      .describe(
        'Category only. Archive just this category or include children. Restore also restores its children and parent. Ask which scope is intended.'
      ),
  })
  .refine(
    value =>
      Object.keys(value).length > 0 &&
      Object.values(value).every(field => field !== undefined),
    'Supply a value for each requested change.'
  )

export const editEnvelope = defineTool(
  'edit_envelope',
  'Edit envelope settings or its underlying category as one undoable change. Read get_envelope first for the available settings. Omitted fields keep their values.',
  'staged',
  z.strictObject({ envelope: envelopeRef, changes }),
  ({ envelope, changes }, cx) => {
    const env = selectedEnvelope(envelope, cx)
    const { id } = env
    const { name, color, icon, showIncome, showOutcome, archive, ...meta } =
      changes
    if (
      name !== undefined &&
      (!core.envelopes.canRename(id) ||
        (env.type === EnvType.Account &&
          core.accounts.isZerroDataAccount({ title: name })))
    )
      throw new ToolError(
        'invalid_input',
        'This envelope cannot use the requested name.'
      )
    const category = core.envelopes.hasEditableAppearance(id)
    if (
      !category &&
      [color, icon, showIncome, showOutcome, archive].some(
        field => field !== undefined
      )
    )
      throw new ToolError(
        'invalid_input',
        'Appearance, usage and archiving are available only for real categories.'
      )
    if (
      meta.currency &&
      !cx.envelopeCurrencies(env.currency).includes(meta.currency)
    )
      throw new ToolError(
        'invalid_input',
        'Choose a currency offered by get_envelope.settings.currencies.'
      )
    const iconId =
      typeof icon === 'string'
        ? resolveNamed(
            icon,
            selectableIcons.map(([id, name]) => ({ id, name })),
            'picker icon'
          ).id
        : icon
    cx.stage(
      (data, ctx) => {
        const operations: core.commands.TCompiled['operations'] = []
        if (name !== undefined)
          operations.push(
            ...core.envelopes.compileRename(data, { id, name }).operations
          )
        if (Object.keys(meta).length)
          operations.push(
            ...core.envelopes.compileMeta(data, { id, ...meta }, ctx).operations
          )
        if (color !== undefined || iconId !== undefined)
          operations.push(
            ...core.envelopes.compileAppearance(data, {
              id,
              colorHex: color,
              icon: iconId,
            }).operations
          )
        const tag = category ? data.tag[env.entityId] : undefined
        if (tag && (showIncome !== undefined || showOutcome !== undefined)) {
          operations.push({
            type: 'tag.patch',
            value: {
              id: tag.id,
              ...(showIncome !== undefined && { showIncome }),
              ...(showOutcome !== undefined && { showOutcome }),
            },
          })
        }
        if (tag && archive && !!tag.archive !== (archive !== 'restore')) {
          for (const value of core.tags.categoryArchivePatch(
            data.tag,
            tag,
            archive
          ).tag ?? [])
            operations.push({ type: 'tag.patch', value })
        }
        return { operations }
      },
      { verb: 'envelope-settings-changed', args: { id } }
    )
    return { result: { envelopeId: id } }
  }
)

export const createCategory = defineTool(
  'create_category',
  'Create a spending category and its budget envelope. Search existing categories first. Use the same requestId when retrying, then edit_envelope for its settings.',
  'staged',
  z.strictObject({
    name: z.string().trim().min(1).describe('New category title.'),
    requestId: z
      .uuid()
      .describe(
        'Fresh UUID for this creation. It becomes the category ID. Reuse it if the reply is lost.'
      ),
  }),
  ({ name, requestId }, cx) => {
    const id = requestId.toLowerCase()
    if (cx.view.data.tag[id])
      throw new ToolError(
        cx.view.data.tag[id].title === name ? 'no_change' : 'stale',
        'This category ID already exists. Inspect the existing category.',
        {
          categoryId: id,
          envelopeId: core.envelopes.envId.get(EnvType.Tag, id),
        }
      )
    const receipt = cx.stage(
      (data, ctx) =>
        core.envelopes.compileCreate(
          data,
          { name },
          { ...ctx, uuid: () => id }
        ),
      {
        verb: 'envelope-created',
        args: { id: core.envelopes.envId.get(EnvType.Tag, id), name },
      }
    )
    return { result: { categoryId: id, ...receipt } }
  }
)

export const createMerchant = defineTool(
  'create_merchant',
  'Create a named counterparty as offered by the transaction editor. Search existing merchants first. The same normalised name reuses the existing identity.',
  'staged',
  z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .describe('Readable counterparty name for use on transactions or debts.'),
  }),
  ({ name }, cx) => {
    const { merchant } = cx.view.data
    const key = core.merchants.normalizePayee(name)
    if (!key)
      throw new ToolError(
        'invalid_input',
        'Provide a readable counterparty name.'
      )
    const matches = Object.values(merchant).filter(
      m => core.merchants.normalizePayee(m.title) === key
    )
    if (matches.length > 1)
      throw new ToolError('ambiguous', 'Choose an existing counterparty.', {
        candidates: matches.map(m => ({ id: m.id, name: m.title })),
      })
    if (matches.length)
      throw new ToolError('no_change', 'This counterparty already exists.', {
        merchantId: matches[0].id,
      })
    const result = cx.stage(
      (data, ctx) => {
        const { patch, receipt } = core.merchants.compileCreate(
          data.merchant,
          name,
          ctx
        )
        return {
          operations: (patch.merchant ?? []).map(value => ({
            type: 'merchant.create' as const,
            value,
          })),
          receipt,
        }
      },
      { verb: 'settings-changed' }
    )
    return { result }
  }
)
