import { useTranslation } from 'react-i18next'
import type { TFxCode } from '@/6-shared/types'
import { Amount } from '@/6-shared/ui/Amount'
import { ButtonBase } from '@/6-shared/ui/kit/ButtonBase'
import { TextSwap } from '@/6-shared/ui/kit/TextSwap'
import { Tooltip } from '@/6-shared/ui/kit/Tooltip'
import { formatMoney } from '@/6-shared/helpers/money'
import { DataLine } from '@/3-widgets/DataLine'
import { useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import type { TFlowTotal, TSummary } from './model'

export function TotalsCard(props: {
  summary: TSummary
  onCycleCurrency?: () => void
}) {
  const { summary, onCycleCurrency } = props
  const { t } = useTranslation('transactionSummary')
  // Rates saved for a month in the budget apply from that month on. Without
  // any, every transaction is converted at today's rates.
  const historical = useAppSelector(state =>
    Object.values(core.fxRates.selectRates(state)).some(
      rates => rates.type === 'saved'
    )
  )
  const { currency, converted } = summary
  const transfers = summary.flows.find(total => total.flow === 'transfer')
  const money = summary.flows.filter(total => total.flow !== 'transfer')
  const headline = summary.spending
    ? { label: t('netSpending'), value: summary.spending.net, sign: false }
    : summary.net !== null
      ? { label: t('net'), value: summary.net, sign: true }
      : money[0]
        ? {
            label: t(`flow_${money[0].flow}`),
            value: money[0].value,
            sign: true,
          }
        : {
            label: t('flow_transfer'),
            value: transfers?.value ?? 0,
            sign: false,
          }
  const single = summary.net === null ? (money[0] ?? transfers) : undefined
  if (summary.unvalued) {
    const unavailable = t('totalUnavailable', { currency })
    return (
      <div className="flex flex-col gap-3 rounded-lg bg-ui-base p-4">
        <ButtonBase onClick={onCycleCurrency} disabled={!onCycleCurrency}>
          {unavailable}
        </ButtonBase>
        {summary.flows.flatMap(flow =>
          flow.native.map(sum => (
            <DataLine
              key={flow.flow + sum.currency}
              name={t(`flow_${flow.flow}`)}
              amount={sum.amount}
              currency={sum.currency}
              sign={flow.flow !== 'transfer'}
            />
          ))
        )}
      </div>
    )
  }
  const estimate = `≈ ${formatSigned(headline.value, currency, headline.sign)}`
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-ui-base p-4">
      <div className="text-center">
        <p className="m-0 text-body-sm text-ui-secondary">{headline.label}</p>
        {converted ? (
          <Tooltip
            content={t(historical ? 'convertedSaved' : 'convertedCurrent')}
          >
            <ButtonBase
              aria-label={estimate}
              className="-mx-2 rounded-lg px-2"
              disabled={!onCycleCurrency}
              onClick={onCycleCurrency}
            >
              <TextSwap value={estimate} className="text-title-lg" />
            </ButtonBase>
          </Tooltip>
        ) : (
          <span className="text-title-lg">
            <Amount
              value={headline.value}
              currency={currency}
              sign={headline.sign}
              decimals="ifAny"
              noShade
            />
          </span>
        )}
      </div>

      {(summary.net !== null || converted || (transfers && money[0])) && (
        <hr className="m-0 w-full border-0 border-t border-ui-border" />
      )}

      {summary.net !== null &&
        money.map(total => (
          <FlowLine
            key={total.flow}
            total={total}
            currency={currency}
            converted={converted}
          />
        ))}

      {single &&
        converted &&
        single.native.map(sum => (
          <DataLine
            key={sum.currency}
            name={sum.currency}
            amount={sum.amount}
            currency={sum.currency}
            sign={single.flow !== 'transfer'}
          />
        ))}

      {transfers && money[0] && (
        <FlowLine
          total={transfers}
          currency={currency}
          converted={converted}
          className="text-ui-secondary"
        />
      )}
    </div>
  )
}

function FlowLine(props: {
  total: TFlowTotal
  currency: TFxCode
  converted: boolean
  className?: string
}) {
  const { total, currency, converted, className } = props
  const { t } = useTranslation('transactionSummary')
  const signed = total.flow !== 'transfer'
  return (
    <div className={className}>
      <DataLine
        name={t(`flow_${total.flow}`)}
        amount={total.value}
        currency={currency}
        sign={signed}
      />
      {converted &&
        (total.native.length > 1 || total.native[0].currency !== currency) && (
          <p className="m-0 text-right text-caption text-ui-secondary">
            {total.native.map((sum, index) => (
              <span key={sum.currency}>
                {index > 0 && ' · '}
                <Amount
                  value={sum.amount}
                  currency={sum.currency}
                  sign={signed}
                  decimals="ifAny"
                  noShade
                />
              </span>
            ))}
          </p>
        )}
    </div>
  )
}

function formatSigned(value: number, currency: TFxCode, sign: boolean) {
  const text = formatMoney(value, currency, 'ifAny').replace(/^-/, '−')
  return value > 0 && sign ? `+${text}` : text
}
