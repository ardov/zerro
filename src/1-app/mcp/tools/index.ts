/** Browser tools over the replica the person sees, for AI assistants. */
import type { AppStore } from '@/store'
import { getAccounts } from './accounts'
import { budgetTools } from './budgetTools'
import { transactionListTools } from './transactionLists'
import { transactionWriteTools } from './transactionWrites'
import { editAccount } from './accountSettings'
import {
  createCategory,
  createMerchant,
  editEnvelope,
} from './envelopeSettings'
import { setBudgetGoal } from './goalSettings'
import { z } from 'zod'
import { defineTool, createRegistry, type AgentListRequest } from './registry'

const tools = [
  getAccounts,
  ...budgetTools,
  ...transactionListTools,
  ...transactionWriteTools,
  editAccount,
  createCategory,
  createMerchant,
  editEnvelope,
  setBudgetGoal,
  defineTool(
    'undo_agent_change',
    'Undo exactly one unsent change from this agent session. Pass the undoToken from its successful write. Only the latest pending command can be undone. A stale token never undoes a different change.',
    'undone',
    z.strictObject({
      undoToken: z
        .uuid()
        .describe('Copy the undoToken from the specific write to undo.'),
    }),
    ({ undoToken }, cx) => {
      cx.undo(undoToken)
      return { result: { undone: true } }
    }
  ),
]

export function createAgentRegistry(
  store: AppStore,
  showList?: (list: AgentListRequest) => void
) {
  return createRegistry(tools, { store, showList })
}

export {
  ToolError,
  toolFailure,
  type AgentListRequest,
  type AgentRegistry,
  type ToolEffect,
} from './registry'
