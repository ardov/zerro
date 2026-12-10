import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ContextMenu, type MenuItem } from '@/6-shared/ui/kit/Menu'

/** The wrapper stays mounted when the items run out. Swapping it for the bare
 * field would remount the field, and a field just used would lose focus. */
export function FieldContextMenu({
  children,
  items = [],
}: {
  children: ReactNode
  items?: readonly MenuItem[]
}) {
  const { t } = useTranslation('common')
  return (
    <ContextMenu
      label={t('actions')}
      items={items}
      disabled={!items.length}
      trigger={
        <div tabIndex={-1} className="min-w-0 max-w-full">
          {children}
        </div>
      }
    />
  )
}
