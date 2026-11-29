import { useImperativeHandle, type ReactNode } from 'react'
import {
  formatAmountToFourDecimals,
  formatMoney,
} from '@/6-shared/helpers/money/format'
import { useAmountExpression } from './useAmountExpression'
import { cn } from '@/6-shared/ui/shadcn/utils'
import { Button } from './Button'
import { InlineField, type InlineFieldProps } from './InlineField'
import { Input, type InputProps } from './Input'

type AmountEditingProps = {
  /** Related actions stay in the same editing session, preserving the expression
   * while keyboard focus moves between them and the input. */
  children?: ReactNode
  value: number
  onChange: (value: number) => void
  onEnter?: (value: number) => void
  /** A finished expression, on Enter or when focus leaves the whole field. */
  onCommit?: (value: number) => void
  selectOnFocus?: boolean
  operators?: boolean
  precision?: 2 | 4
}

export type AmountInputProps = Omit<
  InputProps,
  | keyof AmountEditingProps
  | 'onValueChange'
  | 'defaultValue'
  | 'type'
  | 'inputMode'
  | 'min'
  | 'max'
  | 'step'
> &
  AmountEditingProps

export type AmountInlineFieldProps = Omit<
  InlineFieldProps,
  | keyof AmountEditingProps
  | 'onValueChange'
  | 'inputMode'
  | 'min'
  | 'max'
  | 'step'
> &
  AmountEditingProps

export function AmountInput(props: AmountInputProps) {
  return <AmountEditor {...props} presentation="field" />
}

export function AmountInlineField(props: AmountInlineFieldProps) {
  return <AmountEditor {...props} presentation="inline" />
}

const operators = [
  { value: '+', label: '+' },
  { value: '-', label: '−' },
  { value: '*', label: '×' },
  { value: '/', label: '÷' },
] as const

function AmountEditor(
  props: AmountInputProps & { presentation: 'field' | 'inline' }
) {
  const {
    value,
    children,
    onChange,
    onEnter,
    onCommit,
    selectOnFocus = false,
    precision = 2,
    operators: showOperators,
    presentation,
    ref,
    className,
    style,
    size,
    labelMode,
    error,
    description,
    controlClassName,
    controlStyle,
    onFocus,
    onBlur,
    onBeforeInput,
    onKeyDown,
    onSelect,
    disabled,
    readOnly,
    placeholder = '0',
    ...restProps
  } = props
  const { inputProps, editorProps, insertOperator } = useAmountExpression({
    value,
    onChange,
    onEnter,
    onCommit,
    selectOnFocus,
    precision,
    format:
      precision === 4
        ? formatAmountToFourDecimals
        : amount => formatMoney(amount, null, 'ifAny'),
    onFocus,
    onBlur,
    onBeforeInput,
    onKeyDown,
  })
  useImperativeHandle(ref, () => inputProps.ref.current!)
  const controlProps: InputProps = {
    ...restProps,
    ...inputProps,
    disabled,
    readOnly,
    placeholder,
    onSelect: event => {
      inputProps.onSelect(event)
      onSelect?.(event)
    },
  }

  return (
    <div
      {...editorProps}
      className={cn(
        presentation === 'inline' &&
          'inline-block min-w-0 max-w-full align-baseline',
        className
      )}
      style={style}
    >
      {presentation === 'field' ? (
        <Input
          {...controlProps}
          size={size}
          labelMode={labelMode}
          error={error}
          description={description}
          controlClassName={controlClassName}
          controlStyle={controlStyle}
        />
      ) : (
        <InlineField {...controlProps} value={inputProps.value} />
      )}
      {showOperators && (
        <div className="mt-1 flex gap-1">
          {operators.map(operator => (
            <Button
              key={operator.value}
              type="button"
              variant="ghost"
              size="sm"
              className="min-w-0 flex-1 px-0"
              disabled={disabled || readOnly}
              onMouseDown={event => event.preventDefault()}
              onClick={() => insertOperator(operator.value)}
            >
              {operator.label}
            </Button>
          ))}
        </div>
      )}
      {children}
    </div>
  )
}
