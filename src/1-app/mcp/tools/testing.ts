import { configureStore } from '@reduxjs/toolkit'
import { vi } from 'vitest'
import { rootReducer } from '@/store/rootReducer'
import { makeTestRootState } from '@/store/testing'
import { selectDisplayedData } from '@/store/history'
import type { TDataStore } from '@/6-shared/types'
import {
  createRegistry,
  type AgentListRequest,
  type AgentTool,
} from './registry'
import { viewOf } from './replicaView'

/** A real store over the given replica, for tool tests. `now` fixes the clock;
 * call `vi.useRealTimers()` after the test. */
export function makeAgentHarness(data: TDataStore, now?: number | string) {
  if (now !== undefined) {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  }
  const store = configureStore({
    reducer: rootReducer,
    preloadedState: makeTestRootState(data),
  })
  const lists: AgentListRequest[] = []
  return {
    store,
    lists,
    get data() {
      return selectDisplayedData(store.getState())
    },
    get commands() {
      return store.getState().data.outbox
    },
    view: () => viewOf(store.getState()),
    registry: (tools: readonly AgentTool[]) =>
      createRegistry(tools, { store, showList: list => lists.push(list) }),
  }
}
