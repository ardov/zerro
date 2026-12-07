import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { core } from '@/zerro-core/redux'
import type { PopupController } from '@/6-shared/overlays'
import { DeselectGroupIcon, SelectGroupIcon } from '@/6-shared/ui/Icons'
import { IconButton } from '@/6-shared/ui/kit/Button'
import { MultiSelect } from '@/6-shared/ui/kit/MultiSelect'
import type { TTagId } from '@/6-shared/types'
import { useCategoryOptions } from './useCategoryOptions'

export type CategoryMultiSelectProps = {
  value: TTagId[]
  onChange: (ids: TTagId[]) => void
  trigger: ReactElement
  popup?: PopupController
}

export function CategoryMultiSelect(props: CategoryMultiSelectProps) {
  const { value, onChange, trigger, popup } = props
  const { t } = useTranslation()
  const tags = core.tags.usePopulated()
  const selected = new Set(value)
  const options = useCategoryOptions({
    includeUncategorized: true,
  })
  return (
    <MultiSelect
      {...options}
      search={{
        ...options.search,
        renderOptionAction: item => {
          const children = tags[item.value]?.children
          if (!children?.length) return null
          const group = [item.value, ...children]
          const all = group.every(id => selected.has(id))
          const Icon = all ? DeselectGroupIcon : SelectGroupIcon
          return (
            <IconButton
              type="button"
              size="sm"
              variant="ghost"
              muted
              label={t(all ? 'deselectCategoryGroup' : 'selectCategoryGroup', {
                name: item.label,
              })}
              onClick={() => {
                const next = new Set(value)
                for (const id of group) {
                  if (all) next.delete(id)
                  else next.add(id)
                }
                onChange([...next])
              }}
            >
              <Icon />
            </IconButton>
          )
        },
      }}
      value={value}
      onChange={onChange}
      trigger={trigger}
      popup={popup}
    />
  )
}
