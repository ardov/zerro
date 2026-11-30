import type { RootState } from '@/store'
import { fakeToken } from '@/6-shared/api/zenmoney/fetchDiff'
import { getRootUserId } from '@/zerro-core/replica'

/** Names the replica that open screens belong to, without its credential.
 * Screens recorded for another replica are cleared when it is known. */
export function selectReplicaScope(state: RootState): string | null {
  if (!state.token) return null
  const root = getRootUserId(state.data.current.user)
  if (root === null) return null
  return (state.token === fakeToken ? 'demo:' : 'user:') + root
}
