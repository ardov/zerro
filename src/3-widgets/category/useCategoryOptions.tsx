import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { core } from '@/zerro-core/redux'
import type { TTagId } from '@/6-shared/types'
import { CategoryIcon } from '@/6-shared/ui/CategoryIcon'
import type { SelectOption } from '@/6-shared/ui/kit/Select'
import type { SelectSearchOptions } from '@/6-shared/ui/kit/SelectCombobox'
import { categoryChoices, type CategoryChoicesOptions } from './model'

export function useCategoryOptions(
  options: Omit<CategoryChoicesOptions, 'query'> & {
    omitCategoryId?: TTagId
    /** A category that is not saved yet but may be chosen. */
    extraCategory?: core.tags.TTagPopulated
  }
) {
  const { t } = useTranslation()
  const tags = core.tags.usePopulated()
  const { omitCategoryId, extraCategory, ...choiceOptions } = options
  const { categories, items, byId } = useMemo(() => {
    const categories = Object.values(tags).filter(
      tag => tag.id !== omitCategoryId
    )
    if (
      extraCategory &&
      extraCategory.id !== omitCategoryId &&
      !tags[extraCategory.id]
    )
      categories.push(extraCategory)
    const items = categories.map((category): SelectOption<TTagId> => ({
      value: category.id,
      label: category.name,
      start: (
        <CategoryIcon symbol={category.symbol} color={category.colorHEX} />
      ),
    }))
    const byId = new Map(items.map(item => [item.value, item]))
    return { categories, items, byId }
  }, [tags, extraCategory, omitCategoryId])
  const search: SelectSearchOptions<TTagId> = {
    label: t('selectCategory'),
    showMoreLabel: t('showAllCategories'),
    filter: (_, query, { expanded }) => {
      const { choices, hasMore } = categoryChoices(categories, {
        ...choiceOptions,
        query,
        showAll: choiceOptions.showAll || expanded,
      })
      return {
        items: choices.flatMap(({ category, indent }) => {
          const option = byId.get(category.id)
          return option ? [{ ...option, indent }] : []
        }),
        hasMore,
      }
    },
  }
  return {
    label: t('selectCategory'),
    items,
    search,
    emptyText: t('noCategoriesFound'),
    popupMinWidth: 280,
  }
}
