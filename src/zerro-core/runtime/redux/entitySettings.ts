import {
  compileOpeningBalanceAdjustment,
  type OpeningBalanceAdjustment,
} from '../../internal/domain/zenmoney/openingBalance'
import type { TDataStore } from '../../internal/domain/zenmoney/model/store'
import type { AppThunk } from '@/store'
import {
  categoryArchivePatch,
  type TCategoryArchiveAction,
} from '../../internal/domain/zenmoney/categorySettings'
import {
  compilePatchAccount,
  type TAccountPatch,
} from '../../internal/domain/zenmoney/entities/accounts'
import { entityOperations } from '../../internal/domain/zenmoney/operations'
import {
  canEditAccount,
  isZerroDataAccount,
} from '../../internal/domain/zerro/accounts'
import { makeTag } from '../../internal/domain/zenmoney/entities/tags'
import { coreContext, executeReduxCommand } from './executeCommand'
import { selectData } from './state'

export type AccountSettingsPatch = Pick<
  TAccountPatch,
  | 'title'
  | 'company'
  | 'type'
  | 'instrument'
  | 'inBalance'
  | 'savings'
  | 'startBalance'
  | 'creditLimit'
  | 'balanceCorrectionType'
  | 'archive'
>

export function patchAccountSettings(
  id: string,
  changes: AccountSettingsPatch
): AppThunk {
  return executeReduxCommand(
    state => compileAccountSettings(selectData(state), id, changes),
    { label: { verb: 'account-settings-changed', args: { id } } }
  )
}

export function compileAccountSettings(
  data: TDataStore,
  id: string,
  changes: AccountSettingsPatch
) {
  if (!canEditAccount(data.account[id]) || isZerroDataAccount(changes))
    return { operations: [] }
  return {
    operations: entityOperations(
      data,
      compilePatchAccount(data.account, { ...changes, id })
    ),
  }
}

export function removeAccount(id: string): AppThunk {
  return executeReduxCommand(
    state => {
      const data = selectData(state)
      const account = data.account[id]
      if (!canEditAccount(account)) return { operations: [] }
      return {
        operations: entityOperations(data, {
          deletion: [{ object: 'account', id }],
        }),
      }
    },
    { label: { verb: 'account-deleted', args: { id } } }
  )
}

export function patchCategoryUsage(
  id: string,
  changes: { showOutcome?: boolean; showIncome?: boolean }
): AppThunk {
  return executeReduxCommand(
    state => {
      const data = selectData(state)
      if (!data.tag[id] || id === 'null') return { operations: [] }
      return {
        operations: entityOperations(data, { tag: [{ id, ...changes }] }),
      }
    },
    { label: { verb: 'settings-changed' } }
  )
}

export function archiveCategory(
  id: string,
  action: TCategoryArchiveAction
): AppThunk {
  return executeReduxCommand(
    state => {
      const data = selectData(state)
      const tag = data.tag[id]
      if (!tag || id === 'null') return { operations: [] }
      return {
        operations: entityOperations(
          data,
          categoryArchivePatch(data.tag, tag, action)
        ),
      }
    },
    { label: { verb: 'settings-changed' } }
  )
}

export function removeCategory(
  id: string,
  replacement: string | null
): AppThunk {
  return executeReduxCommand(
    () => ({ operations: [{ type: 'category.remove', id, replacement }] }),
    { label: { verb: 'category-deleted', args: { id } } }
  )
}

export function draftAdjustmentCategory(user: number, title: string) {
  return makeTag(
    { user, title, showIncome: true, showOutcome: true },
    coreContext
  )
}

export function createOpeningAdjustment(input: OpeningBalanceAdjustment) {
  return executeReduxCommand<{ transactionId: string } | undefined>(
    (state, ctx) =>
      compileOpeningBalanceAdjustment(selectData(state), input, ctx),
    { label: { verb: 'transaction-created' } }
  )
}
