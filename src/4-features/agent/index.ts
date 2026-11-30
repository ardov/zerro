/** Browser tools over the replica the person sees, for AI assistants. */
import type { AppStore } from '@/store'
import { getAccounts } from './accounts'
import { budgetTools } from './budgetTools'
import { transactionListTools } from './transactionLists'
import { transactionWriteTools } from './transactionWrites'
import { createRegistry, type AgentListRequest } from './registry'

const tools = [
  getAccounts,
  ...budgetTools,
  ...transactionListTools,
  ...transactionWriteTools,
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
