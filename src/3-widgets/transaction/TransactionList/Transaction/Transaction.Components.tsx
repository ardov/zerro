import type { TTransaction } from '@/6-shared/types'
import type { FC, ReactNode } from 'react'
import React, { Children, Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/6-shared/ui/shadcn/utils'
import {
  ArrowForwardIcon,
  IncomeDebtIcon,
  OutcomeDebtIcon,
  TransferIcon,
} from '@/6-shared/ui/Icons'
import { TagIcon } from '@/6-shared/ui/TagIcon'
import { Tooltip } from '@/6-shared/ui/kit/Tooltip'
import { useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'

import { SmartAmount } from '@/3-widgets/Amount'

type HTMLDivProps = React.DetailedHTMLProps<
  React.HTMLAttributes<HTMLDivElement>,
  HTMLDivElement
>
type TrElementProps = Omit<HTMLDivProps, 'onToggle'> & {
  tr: TTransaction
  trType: core.transactions.TrType
}

type SymbolProps = TrElementProps & {
  isChecked: boolean
  isInSelectionMode: boolean
  onToggle?: (id: string, extendRange?: boolean) => void
}

export const Symbol: FC<SymbolProps> = ({
  tr,
  trType,
  isChecked,
  isInSelectionMode,
  onToggle,
}) => {
  const tags = useAppSelector(core.tags.selectPopulated)
  const mainTagId = tr.tag?.length ? tr.tag[0] : 'null'
  const tag = tags[mainTagId]
  const { symbol, color } = getSymAndColor(trType, tag)
  return (
    <SymbolWrapper>
      <TagIcon
        symbol={symbol}
        showCheckBox={isInSelectionMode}
        checked={isChecked}
        onCheckedChange={(_, { event }) =>
          onToggle?.(tr.id, 'shiftKey' in event && event.shiftKey === true)
        }
        color={color}
        size="m"
      />
      <NewIndicator viewed={core.transactions.isViewed(tr)} />
      {tr.qrCode && <Receipt>🧾</Receipt>}
    </SymbolWrapper>
  )

  function getSymAndColor(
    type: core.transactions.TrType,
    tag: core.tags.TTagPopulated
  ) {
    switch (type) {
      case core.transactions.TrType.Income:
      case core.transactions.TrType.Outcome:
        return { symbol: tag.symbol, color: tag.colorHEX }
      case core.transactions.TrType.Transfer:
        return { symbol: <TransferIcon size={24} /> }
      case core.transactions.TrType.OutcomeDebt:
        return { symbol: <OutcomeDebtIcon size={24} /> }
      case core.transactions.TrType.IncomeDebt:
        return { symbol: <IncomeDebtIcon size={24} /> }
      default:
        return { symbol: '' }
    }
  }
}

export const Tags: FC<TrElementProps> = ({ tr, trType, ...rest }) => {
  const { t } = useTranslation()
  const tags = useAppSelector(core.tags.selectPopulated)
  switch (trType) {
    case 'income':
    case 'outcome':
      if (!tr.tag?.length)
        return (
          <TagsWrapper {...rest}>
            <NoCategory>{t('noCategory')}</NoCategory>
          </TagsWrapper>
        )
      else
        return (
          <TagsWrapper {...rest}>
            {tr.tag.map(id => (
              <span key={id}>{tags[id]?.name}</span>
            ))}
          </TagsWrapper>
        )
    case 'transfer':
      return <TagsWrapper {...rest}>{t('transfer')}</TagsWrapper>
    case 'outcomeDebt':
    case 'incomeDebt':
      return <TagsWrapper {...rest}>{t('debt')}</TagsWrapper>
    default:
      return null
  }
}

export const Amounts: FC<TrElementProps> = ({ tr, trType, ...rest }) => {
  const instruments = core.instruments.useAll()
  const { opIncomeInstrument, opOutcomeInstrument } = tr
  const hasOriginalIncome =
    !!opIncomeInstrument && !!instruments[opIncomeInstrument]
  const hasOriginalOutcome =
    !!opOutcomeInstrument && !!instruments[opOutcomeInstrument]
  switch (trType) {
    case 'outcome':
    case 'outcomeDebt':
      return (
        <AmountsWrapper type="outcome" {...rest}>
          {!!tr.opOutcome && hasOriginalOutcome && (
            <Tooltip
              content={
                <ExchangeRate
                  sum1={tr.opOutcome}
                  inst1={opOutcomeInstrument}
                  sum2={tr.outcome}
                  inst2={tr.outcomeInstrument}
                />
              }
              side="top"
            >
              <span className="text-body-sm text-ui-secondary">
                <SmartAmount
                  value={tr.opOutcome}
                  instrument={opOutcomeInstrument}
                  decimals="ifAny"
                />
              </span>
            </Tooltip>
          )}
          <SmartAmount value={tr.outcome} instrument={tr.outcomeInstrument} />
        </AmountsWrapper>
      )
    case 'income':
    case 'incomeDebt':
      return (
        <AmountsWrapper type="income" {...rest}>
          {!!tr.opIncome && hasOriginalIncome && (
            <Tooltip
              content={
                <ExchangeRate
                  sum1={tr.opIncome}
                  inst1={opIncomeInstrument}
                  sum2={tr.income}
                  inst2={tr.incomeInstrument}
                />
              }
              side="top"
            >
              <span className="text-body-sm text-ui-secondary">
                <SmartAmount
                  value={tr.opIncome}
                  instrument={opIncomeInstrument}
                  decimals="ifAny"
                  sign
                />
              </span>
            </Tooltip>
          )}
          <SmartAmount
            value={tr.income}
            instrument={tr.incomeInstrument}
            sign
          />
        </AmountsWrapper>
      )
    case 'transfer': {
      const isEqual =
        tr.income === tr.outcome && tr.incomeInstrument === tr.outcomeInstrument
      return (
        <AmountsWrapper type="transfer" {...rest}>
          {!isEqual && (
            <SmartAmount value={tr.outcome} instrument={tr.outcomeInstrument} />
          )}
          <SmartAmount value={tr.income} instrument={tr.incomeInstrument} />
        </AmountsWrapper>
      )
    }
    default:
      return null
  }
}

type InfoProps = TrElementProps & { onPayeeClick?: () => void }

export const Info: FC<InfoProps> = ({ tr, trType, onPayeeClick }) => {
  return (
    <InfoWrapper>
      {trType !== 'incomeDebt' && trType !== 'outcomeDebt' && (
        <Payee payee={tr.payee} merchant={tr.merchant} onClick={onPayeeClick} />
      )}
      {!!tr.comment && <span title={tr.comment}>{tr.comment}</span>}
    </InfoWrapper>
  )
}

export const Accounts: FC<InfoProps> = ({
  tr,
  trType,
  onPayeeClick,
  ...rest
}) => {
  switch (trType) {
    case 'income':
      return (
        <div>
          <Account id={tr.incomeAccount} />
        </div>
      )
    case 'outcome':
      return (
        <div>
          <Account id={tr.outcomeAccount} />
        </div>
      )
    case 'transfer':
      return (
        <AmountsWrapper type="transfer" {...rest}>
          <Account id={tr.outcomeAccount} />
          <Account id={tr.incomeAccount} />
        </AmountsWrapper>
      )
    case 'outcomeDebt':
      return (
        <AmountsWrapper type="transfer" {...rest}>
          <Account id={tr.outcomeAccount} />
          <Payee
            payee={tr.payee}
            merchant={tr.merchant}
            onClick={onPayeeClick}
          />
        </AmountsWrapper>
      )
    case 'incomeDebt':
      return (
        <AmountsWrapper type="transfer" {...rest}>
          <Payee
            payee={tr.payee}
            merchant={tr.merchant}
            onClick={onPayeeClick}
          />
          <Account id={tr.incomeAccount} />
        </AmountsWrapper>
      )
    default:
      return null
  }
}

const Account: FC<{ id: string | null }> = ({ id, ...rest }) => {
  const accounts = core.accounts.usePopulated()
  // The leg is null when an account deletion nulled it on a soft-deleted row,
  // and such a row is only on screen because deleted rows are being shown.
  const account = id === null ? undefined : accounts[id]
  if (!account) return null
  return <span {...rest}>{account.title}</span>
}

const Payee: FC<{
  payee: string | null
  merchant: string | null
  onClick?: () => void
}> = ({ payee, merchant, onClick }) => {
  const merchants = core.merchants.useAll()
  if (!payee && !merchant) return null
  const name = (merchant && merchants[merchant]?.title) || payee
  if (!onClick) return <span>{name}</span>
  return (
    <button
      type="button"
      className="relative cursor-pointer border-0 bg-transparent p-0 text-inherit hover:text-ui-primary focusable after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-current after:opacity-20"
      onClick={event => {
        event.stopPropagation()
        onClick()
      }}
    >
      {name}
    </button>
  )
}

const SymbolWrapper: FC<HTMLDivProps> = props => (
  <div {...props} className="relative shrink-0 self-center" />
)

/** The dot on a transaction nobody has looked at yet. It is scaled away
 * rather than unmounted, so that viewing one is animated. */
const NewIndicator: FC<{ viewed?: boolean }> = ({ viewed }) => (
  <div
    className={cn(
      'absolute -top-px -left-0.5 h-3 w-3 scale-100 rounded-full border-2 border-solid border-ui-card bg-ui-error opacity-100 transition-all duration-200',
      viewed && 'scale-0 opacity-0'
    )}
  />
)

/* `text-[1rem]`, not `text-base`: the named size carries a line height with
   it, and this only ever set the size. */
const Receipt: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="absolute -right-1.5 -bottom-[3px] text-[1rem] text-black [text-shadow:0_0_2px_var(--color-ui-card)]">
    {children}
  </div>
)

const TagsWrapper: FC<HTMLDivProps> = ({ className, ...props }) => (
  <div
    {...props}
    className={cn(
      '[&>:not(:first-of-type)]:ml-2 [&>:not(:first-of-type)]:text-ui-tertiary',
      className
    )}
  />
)

const NoCategory: FC<{ children: ReactNode }> = ({ children }) => (
  <span className="text-ui-error">{children}</span>
)

const amountColors = {
  income: 'text-ui-success',
  transfer: 'text-ui-secondary',
  outcome: 'text-ui-primary',
}

const AmountsWrapper: FC<
  HTMLDivProps & { type: 'income' | 'outcome' | 'transfer' }
> = ({ type, className, children, ...props }) => (
  <div
    {...props}
    className={cn(
      'transaction-amounts inline-flex items-center gap-2',
      amountColors[type],
      className
    )}
  >
    {Children.toArray(children).map((child, index) => (
      <Fragment key={React.isValidElement(child) ? child.key : index}>
        {type === 'transfer' && index > 0 && (
          <ArrowForwardIcon size={16} className="transaction-direction -mx-1" />
        )}
        {child}
      </Fragment>
    ))}
  </div>
)

const InfoWrapper: FC<HTMLDivProps> = props => (
  <div {...props} className="[&>:not(:first-child)]:ml-2" />
)

type ExchangeRateProps = React.DetailedHTMLProps<
  React.HTMLAttributes<HTMLDivElement>,
  HTMLDivElement
> & {
  sum1: number
  inst1: number
  sum2: number
  inst2: number
}
const ExchangeRate: FC<ExchangeRateProps> = props => {
  const { sum1, inst1, sum2, inst2, ...rest } = props
  if (sum1 < sum2) {
    return (
      <span {...rest}>
        <SmartAmount value={1} instrument={inst1} decimals="ifAny" noShade />
         =
        <SmartAmount
          value={sum2 / sum1}
          instrument={inst2}
          decimals="ifAny"
          noShade
        />
      </span>
    )
  } else {
    return (
      <span {...rest}>
        <SmartAmount value={1} instrument={inst2} decimals="ifAny" noShade />
         =
        <SmartAmount
          value={sum1 / sum2}
          instrument={inst1}
          decimals="ifAny"
          noShade
        />
      </span>
    )
  }
}
