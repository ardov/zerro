import { v4 as uuid } from 'uuid'
import { z } from 'zod'
import type { AppStore } from '@/store'
import { core } from '@/zerro-core/redux'
import { getCanUndoClientCommand, undoClientCommand } from '@/store/data'
import {
  selectDisplayedData,
  selectIsHistoryPointVisible,
} from '@/store/history'
import { viewOf, type ReplicaView } from './replicaView'

type TCompiled<R> = core.commands.TCompiled<R>
type TCoreContext = core.commands.TCoreContext
type TCommandLabel = core.commands.TCommandLabel

/** A list the agent asks the open tab to display. */
export type AgentListRequest = {
  query: core.transactions.TTransactionQuery
  title?: string
  currency?: string
}

/** Compiles one command against the data shown when it is staged. */
export type TCompile<R> = (
  data: ReplicaView['data'],
  ctx: TCoreContext
) => TCompiled<R>

/** What one tool call sees: the replica as the person sees it, and the ways
 * to act on it. */
export type ToolContext = {
  view: ReplicaView
  displayCurrency: string
  /** How the list summary values transactions, shared with the open tab. */
  summaryContext: core.transactions.TSummaryContext
  /** Stage one undoable command, compiled against the data shown now. */
  stage<R>(compile: TCompile<R>, label: TCommandLabel): R
  envelopeCurrencies(current: string): string[]
  undo(token: string): void
  rememberList(list: AgentListRequest): string
  recallList(ref: string): AgentListRequest
  showList?(list: AgentListRequest): void
}

const retryInstructions = {
  invalid_input: 'Read the input schema and correct the arguments.',
  not_found: 'Check the available IDs or use another search.',
  ambiguous:
    'Ask which candidate the person means before writing. Use its ID after they identify it.',
  no_change: 'The requested state already holds.',
  already_exists: 'Read the transaction by its ID to verify the result.',
  blocked:
    'Ask the person to return to the current state in History or finish recovery, then read again.',
  stale: 'Read the current state again before retrying.',
  internal: 'Refresh the view and try again.',
} as const

export class ToolError extends Error {
  constructor(
    readonly code: keyof typeof retryInstructions,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
  }
}

export function resolveNamed<T extends { id: string; name: string }>(
  reference: string,
  choices: readonly T[],
  kind = 'entity',
  titleKey: (name: string) => string = name => name
): T {
  const id = choices.find(row => row.id === reference)
  if (id) return id
  const normalized = reference.trim().toLowerCase()
  const key = titleKey(reference)
  const exact = choices.filter(row => titleKey(row.name) === key)
  const matches = exact.length
    ? exact
    : choices.filter(row => row.name.toLowerCase() === normalized)
  if (matches.length === 1) return matches[0]
  const candidates = (
    matches.length
      ? matches
      : choices.filter(row => row.name.toLowerCase().includes(normalized))
  )
    .slice(0, 20)
    .map(row =>
      Object.fromEntries(
        Object.entries(row).filter(([key]) =>
          [
            'id',
            'name',
            'parentId',
            'parentName',
            'currency',
            'type',
            'country',
          ].includes(key)
        )
      )
    )
  throw new ToolError(
    matches.length ? 'ambiguous' : 'not_found',
    matches.length ? `Several matches for ${kind}.` : `No matching ${kind}.`,
    { candidates }
  )
}

export function paginate<T>(rows: readonly T[], offset: number, limit: number) {
  return {
    items: rows.slice(offset, offset + limit),
    total: rows.length,
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  }
}

export type ToolEffect = 'read-only' | 'displayed' | 'staged' | 'undone'
type Result = { result: unknown; warnings?: string[] }

// WebMCP delivers JSON. Script callers can also pass cyclic or excessively
// nested objects. Reject these before Zod descends into recursive list rules.
function checkInputTree(input: unknown) {
  const ancestors = new Set<object>()
  let nodes = 0
  function visit(value: unknown, depth: number) {
    if (++nodes > 100_000 || depth > 48)
      throw new ToolError(
        'invalid_input',
        'The input is too large or deeply nested.'
      )
    if (value === null || typeof value !== 'object') return
    if (ancestors.has(value))
      throw new ToolError('invalid_input', 'Pass an acyclic JSON object.')
    ancestors.add(value)
    for (const child of Object.values(value)) visit(child, depth + 1)
    ancestors.delete(value)
  }
  visit(input, 0)
}

export function defineTool<S extends z.ZodType>(
  name: string,
  description: string,
  effect: ToolEffect,
  schema: S,
  execute: (input: z.output<S>, cx: ToolContext) => Result
) {
  const inputSchema = z.toJSONSchema(schema, { io: 'input', reused: 'ref' })
  if (inputSchema.type !== 'object')
    throw new Error(`Expected an object input for ${name}`)
  return {
    descriptor: { name, description, effect, inputSchema },
    run(input: unknown, open: () => ToolContext) {
      checkInputTree(input)
      const parsed = schema.safeParse(input)
      if (!parsed.success)
        throw new ToolError('invalid_input', parsed.error.issues[0].message, {
          fields: parsed.error.issues.map(issue => issue.path.join('.')),
        })
      return execute(parsed.data, open())
    },
  }
}

export type AgentTool = ReturnType<typeof defineTool>
export type AgentRegistry = ReturnType<typeof createRegistry>

export function toolFailure(error: unknown) {
  const cause =
    error instanceof ToolError
      ? error
      : new ToolError('internal', 'The tool could not complete.')
  return {
    ok: false as const,
    error: {
      code: cause.code,
      message: cause.message,
      retry: retryInstructions[cause.code],
      ...(cause.details === undefined
        ? {}
        : { details: structuredClone(cause.details) }),
    },
  }
}

export function createRegistry(
  tools: readonly AgentTool[],
  {
    store,
    showList,
  }: { store: AppStore; showList?: (list: AgentListRequest) => void }
) {
  const recentLists = new Map<string, AgentListRequest>()
  // The token belongs to this registry and the exact local command returned by the store.
  const undoTokens = new WeakMap<object, string>()
  const open = (onStaged: (token: string) => void): ToolContext => {
    const state = store.getState()
    return {
      view: viewOf(state),
      envelopeCurrencies: current =>
        core.envelopes.selectCurrencyOptions(state, current),
      undo(token) {
        const tail = state.data.outbox.at(-1)
        if (
          !tail ||
          tail.label?.origin !== 'agent' ||
          undoTokens.get(tail) !== token
        )
          throw new ToolError(
            'stale',
            'Only the latest pending command from this session can be undone. Inspect History.'
          )
        if (
          selectIsHistoryPointVisible(state) ||
          !getCanUndoClientCommand(state)
        )
          throw new ToolError(
            'blocked',
            'Return to the live view and wait for sync or recovery before undoing.'
          )
        store.dispatch(undoClientCommand())
        undoTokens.delete(tail)
      },
      displayCurrency: core.currency.selectDisplayCurrency(state),
      summaryContext: core.transactions.selectSummaryContext(state),
      stage(compile, label) {
        const token = uuid()
        const { status, receipt } = store.dispatch(
          core.commands.execute(
            (current, ctx) => compile(selectDisplayedData(current), ctx),
            // History shows the agent as the origin of the change.
            { label: { ...label, origin: 'agent' }, notifyBlocked: false }
          )
        )
        if (status === 'blocked')
          throw new ToolError(
            'blocked',
            'The open tab shows an earlier History point or is recovering, so edits are unavailable.'
          )
        if (status === 'noop')
          throw new ToolError('no_change', 'The command would change nothing.')
        const command = store.getState().data.outbox[state.data.outbox.length]
        if (command?.label?.origin === 'agent') {
          undoTokens.set(command, token)
          onStaged(token)
        }
        return receipt!
      },
      rememberList(list) {
        const ref = uuid()
        recentLists.set(ref, list)
        if (recentLists.size > 16) {
          const oldest = recentLists.keys().next()
          if (!oldest.done) recentLists.delete(oldest.value)
        }
        return ref
      },
      recallList(ref) {
        const list = recentLists.get(ref)
        if (!list)
          throw new ToolError(
            'stale',
            'This list reference expired. Run the search again.'
          )
        return list
      },
      showList,
    }
  }
  const byName = new Map(tools.map(tool => [tool.descriptor.name, tool]))
  if (byName.size !== tools.length)
    throw new Error('Duplicate agent tool name.')
  return {
    listTools: () => structuredClone(tools.map(tool => tool.descriptor)),
    callTool(name: string, input: unknown) {
      try {
        const tool = byName.get(name)
        if (!tool) throw new ToolError('not_found', 'Unknown tool.')
        let undoToken: string | undefined
        const { result, warnings = [] } = tool.run(input, () =>
          open(token => {
            undoToken = token
          })
        )
        return {
          ok: true as const,
          status: tool.descriptor.effect,
          ...(undoToken && { undoToken }),
          result: structuredClone(result),
          warnings: [...new Set(warnings)],
        }
      } catch (error) {
        return toolFailure(error)
      }
    },
  }
}
