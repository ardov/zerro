import { defineScreen } from '@/6-shared/overlays'
import type { TAccountId } from '@/6-shared/types'

export const accountEditScreen = defineScreen<TAccountId>('accountEdit')
export const useEditAccount = accountEditScreen.useOpen
