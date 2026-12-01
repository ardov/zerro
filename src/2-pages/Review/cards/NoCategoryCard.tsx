import { ButtonBase } from '@/6-shared/ui/kit/ButtonBase'
import type { TCardProps } from '../shared/Card'
import { Card } from '../shared/Card'
import { useStats } from '../shared/getFacts'
import { useTranslation } from 'react-i18next'

export function NoCategoryCard(props: TCardProps) {
  const yearStats = useStats(props.year)
  const { t } = useTranslation('yearReview', { keyPrefix: 'noCategory' })
  const noCategory = yearStats.byTag.null
  const count = noCategory
    ? noCategory.incomeTransactions.length +
      noCategory.outcomeTransactions.length
    : 0
  return (
    <Card>
      <div className="flex flex-col gap-2">
        {count ? (
          <>
            <ButtonBase
              className="rounded-lg px-2"
              onClick={() =>
                props.onShowTransactions({
                  kind: 'tag',
                  ids: ['null'],
                  primaryOnly: true,
                })
              }
            >
              <h2 className="m-0 text-center text-display font-sans">
                {t('title', { count })}
              </h2>
            </ButtonBase>
            <p className="m-0 text-center text-body">
              {t('withoutCategory', { count })}
            </p>
          </>
        ) : (
          <>
            <p className="m-0 text-center text-display">👍</p>
            <p className="m-0 text-center text-body">
              {t('allTransactionsHaveCategories')}
            </p>
          </>
        )}
      </div>
    </Card>
  )
}
