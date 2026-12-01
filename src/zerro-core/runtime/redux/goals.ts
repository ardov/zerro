export {
  stopGoal as stop,
  clearGoalOverride as clearOverride,
} from './commands'
export { setGoal as set } from './commands'
import { fromGraph, graph } from './graph'

export const selectAll = fromGraph(graph.goals)
export const selectTotals = fromGraph(graph.goalTotals)
export { formatGoal } from './goalPresentation'
export {
  goalType,
  type TGoal,
  type TGoalInfo,
} from '../../internal/domain/zerro'

export { compileSetGoal as compileSet } from '../../internal/domain/zerro'
