import { createSelector } from '@reduxjs/toolkit'
import { useAppSelector } from '@/store'
import type { RootState } from '@/store'
import { getPopulatedAccounts } from '../../internal/domain/zerro/accounts/read'
import { fromGraph, graph } from './graph'
import { ZERRO_DATA_ACCOUNT_NAME } from '../../constants'
import * as instruments from './instruments'
import { selectData } from './state'

export const selectDebtAccountId = fromGraph(graph.debtAccountId)
export const selectAll = (state: RootState) => selectData(state).account
const selectPopulated = createSelector(
  [selectAll, instruments.selectCodeMap],
  (account, instrumentCodeById) =>
    getPopulatedAccounts(account, instrumentCodeById)
)
const selectList = createSelector([selectPopulated], accounts =>
  Object.values(accounts)
)
export const selectInBudget = createSelector([selectList], accounts =>
  accounts.filter(account => account.inBudget)
)
const selectSaving = createSelector([selectList], accounts =>
  accounts.filter(
    account =>
      !account.inBudget &&
      account.type !== 'debt' &&
      account.title !== ZERRO_DATA_ACCOUNT_NAME
  )
)
export const useAll = () => useAppSelector(selectAll)
export const usePopulated = () => useAppSelector(selectPopulated)
export const useInBudget = () => useAppSelector(selectInBudget)
export const useSaving = () => useAppSelector(selectSaving)
export type { TAccountPopulated } from '../../internal/domain/zerro/accounts/read'

export {
  canEditAccount,
  accountFormFields,
  isZerroDataAccount,
  isZerroInBudgetAccount,
} from '../../internal/domain/zerro/accounts/read'

export {
  patchAccountSettings as update,
  compileAccountSettings as compileSettings,
  removeAccount as remove,
  type AccountSettingsPatch,
} from './entitySettings'
export const selectCompanies = (state: RootState) => selectData(state).company

export { getAccountCorrectionMode as getCorrectionMode } from '../../internal/domain/zenmoney/entities/accounts'

export {
  createOpeningAdjustment,
  draftAdjustmentCategory,
} from './entitySettings'
export {
  hasOpeningBalance,
  linkedBalance,
  findAdjustmentCategory,
} from '../../internal/domain/zenmoney/openingBalance'
