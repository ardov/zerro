import { ButtonBase } from '@/6-shared/ui/kit/ButtonBase'
import { useTranslation } from 'react-i18next'
import type { TCardProps } from '../shared/Card'
import { Card } from '../shared/Card'
import { useStats } from '../shared/getFacts'
import { core } from '@/zerro-core/redux'

export function QRCard(props: TCardProps) {
  const { t } = useTranslation('yearReview', { keyPrefix: 'qrCard' })
  const yearStats = useStats(props.year)
  const hasReceipt = yearStats.total.outcomeTransactions.filter(tr => tr.qrCode)
  const value = hasReceipt.length

  if (!value) return null
  return (
    <Card>
      <ButtonBase
        className="rounded-lg px-2"
        onClick={() =>
          props.onShowTransactions(
            { kind: 'type', values: [core.transactions.TrFilterType.Outcome] },
            { kind: 'receipt' }
          )
        }
      >
        <div className="flex flex-col gap-2">
          <p className="m-0 text-center text-body font-sans">
            {t('youAttached')}
          </p>
          <h2 className="m-0 text-center text-display font-sans">
            {t('receipt', { count: value })}
          </h2>
        </div>
      </ButtonBase>
    </Card>
  )
}
