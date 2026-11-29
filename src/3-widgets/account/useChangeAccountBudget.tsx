import { useStore } from 'react-redux'
import { useTranslation } from 'react-i18next'
import { useAsk } from '@/6-shared/overlays'
import { Confirm } from '@/6-shared/ui/kit/Confirm'
import { useAppCommand, type RootState } from '@/store'
import { core } from '@/zerro-core/redux'

export function useChangeAccountBudget() {
  const store = useStore<RootState>()
  const update = useAppCommand(core.accounts.update)
  const ask = useAsk()
  const { t } = useTranslation('entitySettings')

  return async (id: string, inBudget: boolean) => {
    const account = core.accounts.selectAll(store.getState())[id]
    if (!account) return false
    if (inBudget || !account.title.endsWith('📍')) {
      update(id, { inBalance: inBudget })
      return true
    }

    const title = account.title.slice(0, -'📍'.length).trimEnd()
    if (!title) {
      await ask(<Confirm title={t('renamePinned')} />)
      return false
    }
    const confirmed = await ask(
      <Confirm title={t('unpin')} description={t('unpinDetails')} />
    )
    if (
      !confirmed ||
      core.accounts.selectAll(store.getState())[id]?.title !== account.title
    )
      return false
    update(id, { title, inBalance: false })
    return true
  }
}
