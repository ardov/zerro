import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowForwardIcon, WarningIcon } from '@/6-shared/ui/Icons'
import { useAsk, useAsked } from '@/6-shared/overlays'
import { AccountType, balanceCorrectionTypes } from '@/6-shared/types'
import { TransactionCreate } from '../transaction/TransactionPreview'
import { getCurrencySymbol } from '@/6-shared/helpers/money'
import { formatAmountToFourDecimals } from '@/6-shared/helpers/money/format'
import { Confirm } from '@/6-shared/ui/kit/Confirm'
import { useBottomSheetLayout } from '@/6-shared/ui/kit/useBottomSheetLayout'
import { DialogSurface } from '@/6-shared/ui/kit/Dialog'
import { Input } from '@/6-shared/ui/kit/Input'
import { FieldAddon } from '@/6-shared/ui/kit/Field'
import { Select, type SelectOption } from '@/6-shared/ui/kit/Select'
import { SwitchField } from '@/6-shared/ui/kit/Switch'
import { useAppDispatch, useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import { EntityActions } from '../EntityActions'
import { useRemoveWhenGone } from '../useRemoveWhenGone'
import { CurrencyCodeSelect } from '../currency/CurrencyCodeSelect'
import { AccountIcon } from './AccountIcon'

import { accountEditScreen as screen } from './accountEditScreen'

const ordinaryTypes = [
  AccountType.Cash,
  AccountType.Ccard,
  AccountType.Checking,
]
type BalanceField = 'startBalance' | 'balance' | 'creditLimit'
type DraftField = 'title' | BalanceField

function parseAmount(text: string) {
  const number = text.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^[+-]?(?:\d+(?:\.\d{0,4})?|\.\d{1,4})$/.test(number)) return null
  const value = Number(number)
  return Number.isFinite(value) ? value : null
}

export function AccountEditDialog() {
  const id = screen.useValue()
  const [retainedId, setRetainedId] = useState(id)
  if (id && retainedId !== id) setRetainedId(id)
  const shown = id ?? retainedId
  return shown ? (
    <AccountEditor
      key={shown}
      id={shown}
      open={!!id}
      onExited={() => setRetainedId(undefined)}
    />
  ) : null
}

function AccountEditor({
  id,
  open,
  onExited,
}: {
  id: string
  open: boolean
  onExited: () => void
}) {
  const account = core.accounts.usePopulated()[id]
  const removeScreen = screen.useRemove()
  const editable = core.accounts.canEditAccount(account)
  useRemoveWhenGone(open && !editable, removeScreen)
  return editable ? (
    <AccountForm account={account} open={open} onExited={onExited} />
  ) : null
}

function AccountForm({
  account,
  open,
  onExited,
}: {
  account: core.accounts.TAccountPopulated
  open: boolean
  onExited: () => void
}) {
  const { t } = useTranslation('entitySettings')
  const narrow = useBottomSheetLayout()
  const nameRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const dispatch = useAppDispatch()
  const ask = useAsk()
  const [draft, setDraft] = useState<{
    field: DraftField
    text: string
  } | null>(null)
  const [invalid, setInvalid] = useState(false)
  const { type, company, fxCode } = account
  const currencySymbol = getCurrencySymbol(fxCode)
  const ordinary = ordinaryTypes.some(value => value === type)
  const bankForm = type === AccountType.Ccard || type === AccountType.Checking
  const hasBank =
    bankForm || type === AccountType.Loan || type === AccountType.Deposit
  const instruments = core.instruments.useByCode()
  const companies = useAppSelector(core.accounts.selectCompanies)
  const bankItems = useMemo(() => {
    if (!hasBank) return []
    const options: SelectOption[] = Object.values(companies)
      .filter(bank => !bank.deleted || bank.id === company)
      .sort((a, b) => a.title.localeCompare(b.title))
      .map(bank => ({
        label: bank.title,
        value: String(bank.id),
        truncateLabel: true,
        end: bank.countryCode ?? undefined,
        keywords: [bank.fullTitle ?? '', bank.countryCode ?? ''],
        start: <AccountIcon account={{ type, company: bank.id }} />,
      }))
    if (company != null && !companies[company])
      options.push({
        label: String(company),
        value: String(company),
        truncateLabel: true,
        start: <AccountIcon account={{ type, company }} />,
      })
    return options
  }, [companies, company, type, hasBank])
  const update = (patch: core.accounts.AccountSettingsPatch) =>
    dispatch(core.accounts.update(account.id, patch))
  const draftAmount =
    draft && draft.field !== 'title'
      ? parseAmount(
          draft.field !== 'creditLimit' && !draft.text.trim() ? '0' : draft.text
        )
      : null
  const opening =
    draftAmount !== null && draft?.field === 'balance'
      ? core.accounts.linkedBalance(
          draftAmount,
          account.balance,
          account.startBalance
        )
      : draftAmount !== null && draft?.field === 'startBalance'
        ? draftAmount
        : account.startBalance
  const current =
    draftAmount !== null && draft?.field === 'startBalance'
      ? core.accounts.linkedBalance(
          opening,
          account.startBalance,
          account.balance
        )
      : account.balance
  const hasOpening = core.accounts.hasOpeningBalance(account)
  const commit = () => {
    if (!draft) return
    const { field, text } = draft
    const title = text.trim()
    if (field === 'title') {
      if (!title || core.accounts.isZerroDataAccount({ title })) {
        setInvalid(true)
        return
      }
      if (title !== account.title) update({ title })
    } else {
      if (
        draftAmount === null ||
        (field === 'creditLimit' && draftAmount < 0)
      ) {
        setInvalid(true)
        return
      }
      if (field === 'creditLimit') {
        if (draftAmount !== account.creditLimit)
          update({ creditLimit: draftAmount })
      } else if (hasOpening && opening !== account.startBalance)
        update({ startBalance: opening })
    }
    setDraft(null)
    setInvalid(false)
  }
  const [, setScreen] = screen.use(commit)
  const draftInput = (field: DraftField, value: string) => ({
    value: draft?.field === field ? draft.text : value,
    error:
      invalid && draft?.field === field
        ? t(field === 'title' ? 'invalidTitle' : 'invalidAmount')
        : undefined,
    onValueChange: (text: string) => {
      setDraft({ field, text })
      setInvalid(false)
    },
    onBlur: commit,
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') event.currentTarget.blur()
    },
  })
  const balanceInput = (field: BalanceField, amount: number) => (
    <Input
      {...draftInput(field, formatAmountToFourDecimals(amount))}
      label={t(field)}
      className="not-first:rounded-t-sm not-last:rounded-b-sm"
      controlClassName="text-right tabular-nums"
      start={<FieldAddon aria-hidden>{t(field)}</FieldAddon>}
      end={<FieldAddon>{currencySymbol}</FieldAddon>}
      aria-description={fxCode}
      readOnly={field === 'balance' && !hasOpening}
      inputMode="decimal"
    />
  )
  const mode = core.accounts.getCorrectionMode(account)
  return (
    <DialogSurface
      title={t(account.archive ? 'archivedAccount' : 'account')}
      mobile="drawer"
      initialFocus={narrow ? formRef : nameRef}
      className="max-w-112"
      onOpenChangeComplete={shown => {
        if (!shown && !open) onExited()
      }}
      controller={{
        open,
        setOpen: open => {
          if (!open) setScreen(null)
        },
      }}
      headerActions={
        <EntityActions
          archived={account.archive}
          onArchive={() => update({ archive: !account.archive })}
          onDelete={async () => {
            if (
              await ask(
                <Confirm
                  intent="danger"
                  title={t('removeNamed', { name: account.title })}
                  description={t('removeAccountDetails')}
                  okText={t('remove')}
                />
              )
            )
              dispatch(core.accounts.remove(account.id))
          }}
        />
      }
    >
      <div ref={formRef} tabIndex={-1} className="grid gap-4 outline-none">
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
          <Input
            {...draftInput('title', account.title)}
            ref={nameRef}
            label={t('title')}
          />
          <CurrencyCodeSelect
            required
            search={{ label: t('searchCurrency') }}
            label={t('currency')}
            currencies={Object.keys(instruments)}
            value={fxCode}
            onChange={async code => {
              if (
                await ask(
                  <Confirm
                    title={t('changeCurrency', { code })}
                    description={t('currencyDetails')}
                    okText={t('change')}
                  />
                )
              )
                update({ instrument: instruments[code].id })
            }}
          />
        </div>
        <div className={hasBank ? 'grid grid-cols-2 gap-2' : 'grid'}>
          <Select
            required
            readOnly={!ordinary}
            label={t('type')}
            value={type}
            onChange={type => update({ type })}
            items={(ordinary ? ordinaryTypes : [type]).map(value => ({
              value,
              label: t(`types.${value}`, { defaultValue: value }),
              start: <AccountIcon account={{ type: value, company: null }} />,
            }))}
          />
          {hasBank && (
            <Select
              label={t('bank')}
              placeholder={t('bank')}
              search={{ label: t('searchBank') }}
              clearLabel={t('clearSelection')}
              items={bankItems}
              value={company == null ? null : String(company)}
              onChange={value =>
                update({ company: value === null ? null : Number(value) })
              }
            />
          )}
        </div>
        <div>
          <div className="grid gap-0.5">
            {balanceInput('balance', current)}
            {bankForm && balanceInput('creditLimit', account.creditLimit)}
            {hasOpening && balanceInput('startBalance', opening)}
          </div>
          {hasOpening && opening !== 0 && (
            <button
              type="button"
              className="focusable ms-4 mt-2 inline-flex items-center gap-1 text-left text-ui-14 text-ui-link"
              onClick={() =>
                ask(
                  <AccountAdjustmentTransaction
                    account={account}
                    opening={opening}
                  />
                )
              }
            >
              {t('createAdjustment', {
                amount:
                  formatAmountToFourDecimals(opening) + ' ' + currencySymbol,
              })}
              <ArrowForwardIcon size={16} />
            </button>
          )}
        </div>
        <SwitchField
          label={t('inBalance')}
          checked={account.inBalance}
          onCheckedChange={inBalance => update({ inBalance })}
        />
        {ordinary && (
          <SwitchField
            label={t('savings')}
            checked={!!account.savings}
            onCheckedChange={savings => update({ savings })}
          />
        )}
        {hasBank && (
          <>
            <Select
              required
              label={t('correction')}
              labelMode="floating"
              value={mode}
              onChange={balanceCorrectionType =>
                update({ balanceCorrectionType })
              }
              items={[...new Set([...balanceCorrectionTypes, mode])].map(
                value => ({
                  value,
                  label: t(`modes.${value}`, { defaultValue: value }),
                })
              )}
            />
            {mode === 'updateBalance' && (
              <p role="status" className="flex items-start gap-2 text-ui-14">
                <WarningIcon
                  aria-hidden
                  className="size-5 shrink-0 text-ui-warning"
                />
                {t('correctionWarning')}
              </p>
            )}
          </>
        )}
      </div>
    </DialogSurface>
  )
}

function AccountAdjustmentTransaction({
  account,
  opening,
}: {
  account: core.accounts.TAccountPopulated
  opening: number
}) {
  const { t, i18n } = useTranslation('entitySettings')
  const { controller, answer } = useAsked<void>()
  const dispatch = useAppDispatch()
  const tags = useAppSelector(core.tags.selectAll)
  const [category] = useState(
    () =>
      core.accounts.findAdjustmentCategory(tags) ??
      core.accounts.draftAdjustmentCategory(
        account.user,
        t('adjustmentCategory')
      )
  )
  const extraCategory = useMemo(
    () =>
      core.tags.presentTags({ [category.id]: category }, i18n.language)[
        category.id
      ],
    [category, i18n.language]
  )
  return (
    <TransactionCreate
      popup={controller}
      onCreated={answer}
      preset={{
        defaults: {
          type: opening > 0 ? 'income' : 'outcome',
          account: account.id,
          amount: Math.abs(opening),
          tag: [category.id],
        },
        extraCategory,
        savePosting: posting =>
          dispatch(
            core.accounts.createOpeningAdjustment({
              accountId: account.id,
              instrument: account.instrument,
              opening,
              category,
              posting,
            })
          )
            ? undefined
            : t('adjustmentFailed'),
      }}
    />
  )
}
