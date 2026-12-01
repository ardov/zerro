import { IconButton } from '@/6-shared/ui/kit/Button'
import { ButtonBase } from '@/6-shared/ui/kit/ButtonBase'
import { core } from '@/zerro-core/redux'

import { useTranslation } from 'react-i18next'

import type { TCardProps } from '../shared/Card'
import { Card } from '../shared/Card'
import { usePayeeTotals } from '../shared/usePayeeTotals'
import { useRankingIndex } from '../shared/useRankingIndex'
import { DisplayAmount } from '@/3-widgets/DisplayAmount'
import { ArrowForwardIcon, ArrowBackIcon } from '@/6-shared/ui/Icons'

export function PayeeByFrequencyCard(props: TCardProps) {
  const { t: uiT } = useTranslation('common')
  const { t } = useTranslation('yearReview', { keyPrefix: 'payeeByFrequency' })
  const topPayees = usePayeeTotals(props.year)
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
  const { index, next, previous } = useRankingIndex(topPayees.length)

  if (!topPayees.length) return null
  const { payee, count, outcome, filter } = topPayees[index]

  return (
    <Card>
      <div className="flex flex-col items-center gap-2">
        <p className="m-0 text-center text-body">
          {t('favouritePlace', { number: index + 1 })}
        </p>

        <ButtonBase
          className="rounded-lg px-2"
          onClick={() =>
            props.onShowTransactions(
              {
                kind: 'type',
                values: [core.transactions.TrFilterType.Outcome],
              },
              filter
            )
          }
        >
          <div className="flex flex-col items-center gap-2">
            <h2 className="info-gradient m-0 text-center text-display font-sans">
              {payee}
            </h2>

            <p className="m-0 text-center text-body font-sans">
              {t('purchase', { count })}
              <DisplayAmount
                value={outcome / count}
                noShade
                decimals="ifOnly"
              />
              <br />
              {t('andTotalSpend')}
              <DisplayAmount value={outcome} noShade decimals="ifAny" />
            </p>
          </div>
        </ButtonBase>

        <div className="flex flex-row items-center gap-2 opacity-30 transition-opacity duration-200 hover:opacity-100">
          <IconButton
            label={uiT('previousItem')}
            variant="ghost"
            size="sm"
            onClick={previous}
          >
            <ArrowBackIcon />
          </IconButton>

          <IconButton
            label={uiT('nextItem')}
            variant="ghost"
            size="sm"
            onClick={next}
          >
            <ArrowForwardIcon />
          </IconButton>
        </div>
      </div>
    </Card>
  )
}
