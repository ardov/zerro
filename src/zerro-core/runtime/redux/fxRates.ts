export { patchFxRates as patch } from './commands'
export {
  editFxRates as edit,
  resetFxRates as reset,
  setFxQuote as setQuote,
} from './commands'
import { fromGraph, graph } from './graph'

export const selectCurrent = fromGraph(graph.currentFxRates)
export const selectRates = fromGraph(graph.fxRates)
export const selectGetter = fromGraph(graph.fxRatesGetter)
export const selectConvertFx = fromGraph(graph.convertFx)
export type { TFxRates } from '../../internal/domain/zerro'
export {
  convertFx as convert,
  convertFxUnrounded as convertUnrounded,
  type TFxAmount,
} from '../../internal/domain/zenmoney/model/money'
