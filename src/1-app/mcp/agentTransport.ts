import { toolFailure, ToolError, type AgentRegistry } from './tools'
import { notifyAgentCall } from './ui/agentActivity'

type Descriptor = ReturnType<AgentRegistry['listTools']>[number]
type ModelContext = {
  registerTool(
    tool: Pick<Descriptor, 'name' | 'description' | 'inputSchema'> & {
      annotations: {
        readOnlyHint: boolean
        untrustedContentHint: boolean
        consequentialHint: boolean
      }
      execute(input: unknown): Promise<ReturnType<AgentRegistry['callTool']>>
    },
    options: { signal: AbortSignal }
  ): void | Promise<void>
}
declare global {
  interface Window {
    zerroAgent?: AgentRegistry
  }
}

/** Both transports capture the same lifetime. Retained callbacks cannot cross sessions. */
export function installAgentTransport(
  registry: AgentRegistry,
  target = window,
  doc = document
) {
  const controller = new AbortController()
  const { signal } = controller
  const page: AgentRegistry = Object.freeze({
    listTools: () => {
      if (signal.aborted) return []
      notifyAgentCall('listTools')
      return registry.listTools()
    },
    callTool: (name: string, input: unknown) => {
      if (signal.aborted)
        return toolFailure(new ToolError('stale', 'This session is closed.'))
      const reply = registry.callTool(name, input)
      notifyAgentCall(name, reply)
      return reply
    },
  })
  target.zerroAgent = page
  const context = (doc as Document & { modelContext?: ModelContext })
    .modelContext
  if (typeof context?.registerTool === 'function') {
    // Browsers can expose a partial API or decline registration. Discard a
    // partial group while keeping the independent page object available.
    const registration = new AbortController()
    signal.addEventListener('abort', () => registration.abort(), { once: true })
    for (const {
      name,
      description,
      inputSchema,
      effect,
    } of registry.listTools()) {
      try {
        const pending = context.registerTool(
          {
            name,
            description,
            inputSchema,
            annotations: {
              readOnlyHint: effect === 'read-only',
              consequentialHint: effect === 'staged' || effect === 'undone',
              untrustedContentHint: true,
            },
            execute: async input => page.callTool(name, input),
          },
          { signal: registration.signal }
        )
        void Promise.resolve(pending).catch(() => registration.abort())
      } catch {
        registration.abort()
        break
      }
    }
  }
  return () => {
    controller.abort()
    if (target.zerroAgent === page) delete target.zerroAgent
  }
}
