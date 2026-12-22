import { useEditAccount } from '../account/accountEditScreen'
import { useChangeAccountBudget } from '../account/useChangeAccountBudget'
import type { TAccountId } from '@/6-shared/types'
import type { FC } from 'react'
import { MenuSurface, type MenuSurfaceProps } from '@/6-shared/ui/kit/Menu'
import { useAsked } from '@/6-shared/overlays'
import { track } from '@/6-shared/analytics'
import { useTranslation } from 'react-i18next'
import { core } from '@/zerro-core/redux'

export type AccountMenuProps = {
  id: TAccountId
  anchor: MenuSurfaceProps['anchor']
}

export const AccountMenu: FC<AccountMenuProps> = ({ id, anchor }) => {
  const { t } = useTranslation([
    'accountContextMenu',
    'entitySettings',
    'common',
  ])
  const { controller } = useAsked<void>()
  const edit = useEditAccount()
  const changeBudget = useChangeAccountBudget()
  const account = core.accounts.usePopulated()[id]

  const items = core.accounts.canEditAccount(account)
    ? [
        {
          id: 'settings',
          label: t('entitySettings:editAccount'),
          onSelect: () => edit(id),
        },
        {
          id: 'inBalance',
          label: t(account.inBudget ? 'moveFromBalance' : 'moveInBalance'),
          onSelect: async () => {
            const inBudget = !account.inBudget
            if (await changeBudget(id, inBudget))
              track('account_budget_membership_changed', {
                in_budget: inBudget,
                source: 'context_menu',
              })
          },
        },
      ]
    : []

  return (
    <MenuSurface
      label={t('common:actions')}
      controller={controller}
      anchor={anchor}
      items={items}
    />
  )
}
