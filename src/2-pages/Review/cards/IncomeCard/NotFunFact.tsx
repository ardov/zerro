import { useTranslation } from 'react-i18next'
import { core } from '@/zerro-core/redux'
import { useAppSelector } from '@/store'
import { formatMoney } from '@/6-shared/helpers/money/format'
import type { TFxAmount } from '@/6-shared/types'
import { HelpOutlineIcon } from '@/6-shared/ui/Icons'
import { IconButton } from '@/6-shared/ui/kit/Button'
import { Dialog } from '@/6-shared/ui/kit/Dialog'
import { Link } from '@/6-shared/ui/kit/Link'

const medianWageSource =
  'https://rosstat.gov.ru/storage/mediabank/Mediana_2019-2025.xlsx'

// Monthly gross wages per job, from Rosstat’s annual Social Fund series.
const medianWages = [
  { year: 2025, rub: 65_307 },
  { year: 2024, rub: 56_443 },
  { year: 2023, rub: 46_751 },
  { year: 2022, rub: 40_368 },
  { year: 2021, rub: 35_370 },
  { year: 2020, rub: 32_422 },
  { year: 2019, rub: 30_458 },
]

const people = [
  '👩🏼',
  '👨🏼‍🦳',
  '👨🏻',
  '👨🏼‍🦲',
  '👦🏽',
  '👩🏻',
  '👵🏻',
  '👴🏼',
  '👨🏻',
  '👨🏼‍🦲',
  '👵🏻',
  '👵',
  '👨🏼‍🦳',
  '👩‍🦳',
]

export function NotFunFact({
  income,
  year,
}: {
  income: TFxAmount
  year: number
}) {
  const { t } = useTranslation('yearReview', { keyPrefix: 'incomeCard' })
  const convert = useAppSelector(core.currency.selectConvertFx)
  const median = medianWages.find(wage => wage.year <= year)
  if (!median || (income.RUB ?? 0) < median.rub) return null

  const monthlyIncome = convert(income, 'RUB', 'current', 'unrounded') / 12
  const ratio = monthlyIncome / median.rub
  const count = Math.round(ratio)
  if (!Number.isFinite(ratio) || count < 1) return null

  return (
    <div className="flex flex-col gap-2 p-6">
      <div
        aria-hidden="true"
        className="text-center text-title-lg text-balance"
      >
        {people.slice(0, count).join(' ')}
        {count > people.length && ' …'}
      </div>
      <p className="m-0 text-center text-body">
        {t('medianComparison', {
          percent: Math.round(ratio * 100),
          year: median.year,
        })}{' '}
        <Dialog
          title={t('medianWage')}
          className="max-w-90"
          trigger={
            <IconButton label={t('medianWageSource')} variant="ghost" size="xs">
              <HelpOutlineIcon />
            </IconButton>
          }
        >
          <p className="m-0 text-body text-balance">
            {t('medianDefinition', {
              year: median.year,
              amount: formatMoney(median.rub, 'RUB', 0),
            })}{' '}
            <Link href={medianWageSource}>{t('rosstatTable')}</Link>
          </p>
        </Dialog>
      </p>
    </div>
  )
}
