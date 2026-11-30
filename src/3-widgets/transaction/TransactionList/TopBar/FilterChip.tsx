import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type Ref,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ExpressionRules } from './ExpressionRules'
import type { ClauseLabelContext } from './filterModel'
import { usePopup } from '@/6-shared/overlays'
import { Chip } from '@/6-shared/ui/kit/Chip'
import { EnvelopeIcon, SearchIcon, TransferIcon } from '@/6-shared/ui/Icons'
import { Popover } from '@/6-shared/ui/kit/Popover'
import { Select } from '@/6-shared/ui/kit/Select'
import { FilterIcon } from './FilterIcon'
import { MultiSelect } from '@/6-shared/ui/kit/MultiSelect'
import { AccountMultiSelect } from '../../../account/AccountMultiSelect'
import { CategoryMultiSelect } from '../../../category/CategoryMultiSelect'
import { DebtorMultiSelect } from '../../../DebtorList/DebtorMultiSelect'
import { MerchantMultiSelect } from '../../../merchant/MerchantMultiSelect'
import { core } from '@/zerro-core/redux'
import { AmountFilterEditor, DateFilterEditor } from './RangeFilterEditors'
import {
  getTypeLabel,
  getChangedPeriodLabel,
  isEmptyClause,
  type Clause,
} from './filterModel'

export function FilterChip({
  clause,
  label: baseLabel,
  labels,
  autoOpen,
  draftTrigger,
  onEditorClose,
  onChange,
  onRemove,
  ref,
}: {
  clause: Clause
  labels: ClauseLabelContext
  label: string
  autoOpen?: boolean
  draftTrigger?: ReactElement
  onEditorClose?: () => void
  onChange: (clause: Clause) => void
  onRemove: () => void
  ref: Ref<HTMLElement>
}) {
  const { t } = useTranslation('filterDrawer')
  const label =
    clause.kind === 'activity' && clause.month
      ? `${baseLabel} · ${clause.month}`
      : baseLabel
  const popup = usePopup()
  const wasOpen = useRef(false)
  useLayoutEffect(() => {
    const closed = wasOpen.current && !popup.open
    wasOpen.current = popup.open
    // Inspect the committed render so choosing a value never looks like
    // dismissing an empty draft.
    if (closed) {
      if (onEditorClose) onEditorClose()
      else if (isEmptyClause(clause)) onRemove()
    }
  }, [popup.open, clause, onRemove, onEditorClose])
  const started = useRef(false)
  // Open after OverlayHost has synchronized the arriving history entry.
  // A child layout effect opens too early and the host can dismiss its popup.
  useEffect(() => {
    if (autoOpen && !started.current) popup.setOpen(true)
    started.current = !!autoOpen
  }, [autoOpen, popup])
  const isEnvelope =
    clause.kind === 'activity' &&
    clause.mode === core.transactions.TrFilterMode.Envelope
  const isTransferDifference =
    clause.kind === 'activity' &&
    clause.mode === core.transactions.TrFilterMode.TransferFees
  const chip = draftTrigger ?? (
    <Chip
      className="min-w-0 shrink"
      ref={ref}
      variant={isEmptyClause(clause) ? 'outline-draft' : 'filled'}
      removeOnHover
      start={
        isTransferDifference ? (
          <TransferIcon />
        ) : clause.kind === 'activity' ? (
          <EnvelopeIcon />
        ) : clause.kind === 'search' ? (
          <SearchIcon />
        ) : (
          clause.kind !== 'expression' && <FilterIcon kind={clause.kind} />
        )
      }
      onClick={() => {}}
      onRemove={onRemove}
    >
      {isEnvelope ? (
        <>
          <span className="sr-only">{t('envelope')} </span>
          {label}
        </>
      ) : (
        label
      )}
    </Chip>
  )
  switch (clause.kind) {
    case 'expression':
      return (
        <Popover label={label} popup={popup} trigger={chip} contentScrolls>
          <ExpressionRules rule={clause.rule} labels={labels} />
        </Popover>
      )
    case 'account':
      return (
        <AccountMultiSelect
          value={clause.ids}
          onChange={ids => onChange({ ...clause, ids })}
          popup={popup}
          trigger={chip}
        />
      )
    case 'tag':
      return (
        <CategoryMultiSelect
          value={clause.ids}
          onChange={ids => onChange({ ...clause, ids })}
          popup={popup}
          trigger={chip}
        />
      )
    case 'debtor':
      return (
        <DebtorMultiSelect
          value={clause.ids}
          onChange={ids => onChange({ ...clause, ids })}
          popup={popup}
          trigger={chip}
        />
      )
    case 'merchant':
      return (
        <MerchantMultiSelect
          value={clause.ids}
          onChange={ids => onChange({ ...clause, ids })}
          popup={popup}
          trigger={chip}
        />
      )
    case 'type':
      return (
        <MultiSelect
          label={t('transactionType')}
          value={clause.values}
          onChange={values => onChange({ ...clause, values })}
          popup={popup}
          trigger={chip}
          items={Object.values(core.transactions.TrFilterType).map(value => ({
            value,
            label: getTypeLabel(value, t),
          }))}
        />
      )
    case 'changed':
      return (
        <Select
          label={t('lastChanged')}
          value={clause.period ?? null}
          clearable={false}
          onChange={period => {
            // Choosing a period replaces an exact update time.
            onChange({ kind: 'changed', period })
            popup.setOpen(false)
          }}
          popup={popup}
          trigger={chip}
          items={core.transactions.changedPeriods.map(({ value: period }) => ({
            value: period,
            label: getChangedPeriodLabel(period, t),
          }))}
        />
      )
    case 'amount':
      return (
        <Popover label={t('amount')} popup={popup} trigger={chip}>
          <AmountFilterEditor clause={clause} onChange={onChange} />
        </Popover>
      )
    case 'date':
      return (
        <Popover label={t('date')} popup={popup} trigger={chip}>
          {popup.open && (
            <DateFilterEditor clause={clause} onChange={onChange} />
          )}
        </Popover>
      )
    default:
      return chip
  }
}
