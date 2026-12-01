import type { FC } from 'react'
import { core } from '@/zerro-core/redux'

import { useAppSelector } from '@/store'
import type { TFxCode } from '@/6-shared/types'
import { CurrencyCodeSelect as CurrencySelect } from '@/3-widgets/currency/CurrencyCodeSelect'

type CurrencyCodeSelectProps = {
  value: TFxCode
  onChange: (value: TFxCode) => void
  label: string
  className?: string
}

export const CurrencyCodeSelect: FC<CurrencyCodeSelectProps> = props => {
  const { value, onChange, ...rest } = props
  const currencies = useAppSelector(state =>
    core.envelopes.selectCurrencyOptions(state, value)
  )

  return (
    <CurrencySelect
      {...rest}
      required
      value={value}
      labelMode="floating"
      onChange={onChange}
      currencies={currencies}
    />
  )
}
