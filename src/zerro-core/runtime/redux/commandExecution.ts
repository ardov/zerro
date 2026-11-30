/** Running compiled commands for callers that compile their own: they get the
 * outcome instead of a toast, and can preview a command without staging it. */
import type { TDataStore } from '../../internal/domain/zenmoney/model/store'
import type { TOperation } from '../../types'
import { applyCompiledCommand } from '../../internal/operations/materialization'
import { coreContext } from './executeCommand'

export {
  executeReduxCommandWithStatus as execute,
  type TCommandExecution,
  type TExecuteOptions,
} from './executeCommand'
export type { TCommandLabel } from '../../internal/operations/materialization'
export type { TCompiled, TCoreContext } from '../../types'

/** The replica as it would be after the operations, or null when they change nothing. */
export function simulate(
  data: TDataStore,
  operations: readonly TOperation[]
): TDataStore | null {
  return applyCompiledCommand(data, operations, coreContext.now())?.data ?? null
}
