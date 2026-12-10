import { useState } from 'react'
import { core } from '@/zerro-core/redux'

import { Chip } from '@/6-shared/ui/kit/Chip'
import { entries } from '@/6-shared/helpers/keys'
import { addFxAmount } from '@/6-shared/helpers/money'
import { useAppSelector } from '@/store'

import { DisplayAmount } from '@/3-widgets/DisplayAmount'

import type { TCardProps } from '../../shared/Card'
import { Card } from '../../shared/Card'
import { useStats } from '../../shared/getFacts'
import { NotFunFact } from './NotFunFact'
import { useTranslation } from 'react-i18next'

export function IncomeCard(props: TCardProps) {
  const { t } = useTranslation('yearReview', { keyPrefix: 'incomeCard' })
  const yearStats = useStats(props.year)
  const toDisplay = core.currency.useToDisplay('current')
  const tags = useAppSelector(core.tags.selectPopulated)

  const incomeTags = entries(yearStats.byTag)
    .map(([id, info]) => {
      return {
        id,
        name: tags[id]?.uniqueName ?? id,
        incomeFx: info.income,
        income: toDisplay(info.income),
      }
    })
    .filter(tagInfo => tagInfo.income > 0)
    .sort((a, b) => b.income - a.income)

  const [checked, setChecked] = useState(incomeTags.map(t => t.id))

  const totalIncomeFx = incomeTags
    .filter(t => checked.includes(t.id))
    .reduce((sum, t) => addFxAmount(sum, t.incomeFx), {})

  const monthlyIncome = toDisplay(totalIncomeFx) / 12

  const toggle = (id: string) => {
    if (checked.includes(id)) {
      setChecked(checked.filter(tagId => tagId !== id))
    } else {
      setChecked([...checked, id])
    }
  }

  return (
    <Card>
      <div className="flex flex-col items-center gap-2">
        <p className="m-0 text-center text-body">{t('youEarned')}</p>
        <h2 className="green-gradient m-0 text-center text-display">
          <DisplayAmount value={totalIncomeFx} noShade decimals="ifOnly" />
        </h2>
        <p className="m-0 text-center text-body-sm text-ui-secondary">
          <DisplayAmount value={monthlyIncome} noShade decimals="ifOnly" />{' '}
          {t('perMonth')}
        </p>
        <NotFunFact income={totalIncomeFx} year={Number(props.year)} />
      </div>
      <div className="mt-6 text-center">
        {incomeTags.map(tagInfo => (
          <span key={tagInfo.id} className="m-1 inline-block">
            <Chip
              checked={checked.includes(tagInfo.id)}
              onClick={() => toggle(tagInfo.id)}
              onDoubleClick={() =>
                props.onShowTransactions(
                  {
                    kind: 'type',
                    values: [core.transactions.TrFilterType.Income],
                  },
                  { kind: 'tag', ids: [tagInfo.id], primaryOnly: true }
                )
              }
            >
              {tagInfo.name} (
              <DisplayAmount
                value={tagInfo.incomeFx}
                noShade
                decimals="ifOnly"
              />
              )
            </Chip>
          </span>
        ))}
      </div>
    </Card>
  )
}
