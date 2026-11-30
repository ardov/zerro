import { useEffectEvent, useLayoutEffect } from 'react'
import { useStore } from 'react-redux'
import { useTransactionDrawer } from '@/3-widgets/global/TransactionListDrawer'
import { createTransactionListView } from '@/3-widgets/global/useTransactionListView'
import { createAgentRegistry, type AgentListRequest } from '@/4-features/agent'
import type { AppStore } from '@/store'
import { installAgentTransport } from './agentTransport'
import { selectReplicaScope } from './replicaScope'

/** Exposes the tools while a replica is ready. A new sign-in or another
 * replica closes the previous transports, including retained references. */
export function bindAgentSession(
  store: AppStore,
  showList: (list: AgentListRequest) => void
) {
  let dispose: (() => void) | undefined
  let key: string | null = null
  function reconcile() {
    const state = store.getState()
    const scope = state.data.current.serverTimestamp
      ? selectReplicaScope(state)
      : null
    const next = scope && `${scope}|${state.token}`
    if (next === key) return
    dispose?.()
    dispose = undefined
    key = next
    if (next)
      dispose = installAgentTransport(createAgentRegistry(store, showList))
  }
  reconcile()
  const unsubscribe = store.subscribe(reconcile)
  return () => {
    unsubscribe()
    dispose?.()
  }
}

/** Discovery lives in the document head (`rel="help"`) and in WebMCP. */
export default function AgentTools() {
  const store = useStore() as AppStore
  const openDrawer = useTransactionDrawer()
  const showList = useEffectEvent(
    ({ title, currency, query }: AgentListRequest) => {
      openDrawer({
        title,
        view: {
          ...createTransactionListView(query),
          summary: { currency, pinCurrency: !!currency },
        },
      })
    }
  )
  useLayoutEffect(
    () => bindAgentSession(store, list => showList(list)),
    [store]
  )
  return null
}
