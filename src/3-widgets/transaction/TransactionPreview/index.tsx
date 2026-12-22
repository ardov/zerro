import { TextFade } from '@/6-shared/ui/kit/TextFade'
import { useCachedValue } from '@/6-shared/hooks/useCachedValue'
import type { FC, ReactNode } from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import type { RootState } from '@/store'
import type { TPendingEdit } from './usePendingEdit'
import { useTranslation } from 'react-i18next'
import type {
  TAccountId,
  TTagId,
  TTransaction,
  TTransactionId,
} from '@/6-shared/types'
import { Button, IconButton } from '@/6-shared/ui/kit/Button'
import { AmountInlineField } from '@/6-shared/ui/kit/AmountInput'
import { useBottomSheetLayout } from '@/6-shared/ui/kit/useBottomSheetLayout'
import { DrawerSurface } from '@/6-shared/ui/kit/Drawer'
import { Tooltip } from '@/6-shared/ui/kit/Tooltip'
import { useShake } from '@/6-shared/ui/useShake'
import type { SurfaceController } from '@/6-shared/overlays'
import { useAsk, useAsked } from '@/6-shared/overlays'
import { FieldAddon } from '@/6-shared/ui/kit/Field'
import { Textarea } from '@/6-shared/ui/kit/Textarea'
import {
  CloseIcon,
  NotesIcon,
  MoneyInIcon,
  MoneyOutIcon,
  EditIcon,
  SearchIcon,
  TransferDirectionIcon,
} from '@/6-shared/ui/Icons'
import { cn } from '@/6-shared/ui/shadcn/utils'
import { formatTransactionTimestamp } from '@/6-shared/helpers/date'
import { rateToWords } from '@/6-shared/helpers/money'
import { track } from '@/6-shared/analytics'
import { useAppCommand, useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import { SmartAmount } from '@/3-widgets/Amount'
import { FieldContextMenu } from '@/3-widgets/FieldContextMenu'
import type { MenuItem } from '@/6-shared/ui/kit/Menu'
import { useEditAccount } from '../../account/accountEditScreen'
import { useEditDialog as useEditCategory } from '../../category/EnvelopeEditDialog/screen'
import {
  accountTransactions,
  categoryTransactions,
  type TRelatedTransactions,
} from '../relatedTransactionFilters'

import { AccountField } from './AccountField'
import { ActionsMenu } from './ActionsMenu'
import { AmountField } from './AmountField'
import { CategoryRow } from '../../category/CategoryRow'
import { applyCategoryAction } from '../../category/model'
import { DateTimeField } from './DateTimeField'
import { MerchantField } from './MerchantField'
import { TypeSelect, draftTypes } from './TypeSelect'
import { Receipt } from './Receipt'
import { Map } from './Map'
import type {
  TCreateDraftDefaults,
  TDraftContext,
  TDraftField,
  TDraftIssues,
  TTransactionDraft,
} from './draft'
import {
  changedFields,
  fixDraft,
  draftCreated,
  emptyDraft,
  toCreateInput,
  draftIssues,
  hasIssues,
  isDebt,
  isIncoming,
  newMerchantTitle,
  setDraftMerchant,
  setDraftType,
  setTransferAccount,
  setTransferAmount,
  swapTransferSides,
  staleRates,
  timeChanged,
  toDraft,
  toPatch,
} from './draft'
import { createDefaultsFromQuery } from './createDefaults'
import { relatedLists } from './relatedLists'
import {
  loadLastTransactionAccount,
  saveLastTransactionAccount,
} from './createStorage'

export const TrEmptyState = () => {
  const { t } = useTranslation('transaction')
  return (
    <div className="flex min-h-full grow items-center justify-center p-6 text-ui-placeholder">
      <p className="m-0 text-center text-ui-14 text-inherit">
        {t('fullEmptyState')}
      </p>
    </div>
  )
}

export type TransactionPreviewProps = {
  id: string
  onClose: () => void
  onOpenOther: (id: TTransactionId) => void
  onPendingEdit?: TPendingEdit
  onOpenList?: (list: TRelatedTransactions) => void
}

export const TransactionPreview: FC<TransactionPreviewProps> = props => {
  const [editor, setEditor] = useState({
    id: props.id,
    key: props.id,
    replacement: undefined as string | undefined,
  })
  if (editor.id !== props.id)
    setEditor({
      id: props.id,
      key: editor.replacement === props.id ? editor.key : props.id,
      replacement: undefined,
    })
  const transaction = useAppSelector(
    state => core.transactions.selectAll(state)[props.id]
  )
  // Time edits replace the entity before navigation names its new id. Keep
  // the editor and its focused action alive during that brief handover.
  const shown = useCachedValue(transaction, !!transaction)
  const current = transaction ?? (shown?.id === props.id ? shown : undefined)
  return current ? (
    <TransactionEditor
      key={editor.key}
      {...props}
      tr={current}
      onOpenOther={id => {
        // A time edit recreates this operation; keep its fields and focus.
        // Selecting an unrelated operation starts a fresh local Undo session.
        setEditor(previous => ({ ...previous, replacement: id }))
        props.onOpenOther(id)
      }}
    />
  ) : (
    <TrEmptyState />
  )
}

type TransactionCreatePreset = {
  defaults: TCreateDraftDefaults
  extraCategory?: core.tags.TTagPopulated
  savePosting: (
    input: core.transactions.TCreatePostingInput
  ) => string | undefined
}

export const TransactionCreate = ({
  popup,
  query,
  copyFrom,
  preset,
  onCreated,
}: {
  popup: SurfaceController
  onCreated: () => void
} & (
  | {
      query: core.transactions.TTransactionQuery
      copyFrom?: never
      preset?: never
    }
  | { copyFrom: TTransaction; query?: never; preset?: never }
  | { preset: TransactionCreatePreset; query?: never; copyFrom?: never }
)) => (
  <TransactionEditor
    onClose={() => popup.setOpen(false)}
    onOpenOther={() => {}}
    createQuery={query}
    createFrom={copyFrom}
    preset={preset}
    createPopup={popup}
    onCreated={onCreated}
  />
)

/** A fresh creation popup per request. The source is only a snapshot for
 * `toDraft`; it never becomes the entity being edited or a creation payload. */
export function TransactionCopy({
  transaction,
}: {
  transaction: TTransaction
}) {
  const { controller, answer } = useAsked<void>()
  return (
    <TransactionCreate
      popup={controller}
      copyFrom={transaction}
      onCreated={answer}
    />
  )
}

const TransactionEditor = ({
  tr,
  onClose,
  onOpenOther,
  onPendingEdit,
  onOpenList,
  createQuery,
  preset,
  createFrom,
  createPopup,
  onCreated,
}: {
  tr?: TTransaction
  onClose: () => void
  onOpenOther: (id: TTransactionId) => void
  onPendingEdit?: TPendingEdit
  onOpenList?: TransactionPreviewProps['onOpenList']
  preset?: TransactionCreatePreset
  createQuery?: core.transactions.TTransactionQuery
  createFrom?: TTransaction
  createPopup?: SurfaceController
  onCreated?: () => void
}) => {
  const store = useStore<RootState>()
  const ask = useAsk()
  const editAccount = useEditAccount()
  const editCategory = useEditCategory()
  const narrow = useBottomSheetLayout()
  const id = tr?.id ?? ''
  const { t } = useTranslation(['transaction', 'entitySettings'])
  const createPosting = useAppCommand(core.transactions.createPosting)
  const createTransfer = useAppCommand(core.transactions.createTransfer)
  const [startedAt] = useState(Date.now)
  const remove = useAppCommand(core.transactions.remove)
  const restore = useAppCommand(core.transactions.restore)
  const recreate = useAppCommand(core.transactions.recreate)
  const update = useAppCommand(core.transactions.update)
  const setViewed = useAppCommand(core.transactions.setViewed)

  const accounts = core.accounts.usePopulated()
  const allAccounts = core.accounts.useAll()
  const tags = useAppSelector(core.tags.selectAll)
  const tagNames = useAppSelector(core.tags.selectPopulated)
  const merchants = core.merchants.useAll()
  const instruments = core.instruments.useAll()
  const debtAccountId = useAppSelector(core.accounts.selectDebtAccountId)

  const excludedAccounts = debtAccountId ? [debtAccountId] : []
  const options = useMemo(
    () =>
      Object.values(accounts)
        .filter(
          account =>
            account.id !== debtAccountId &&
            (!core.accounts.isZerroDataAccount(account) ||
              account.id === tr?.incomeAccount ||
              account.id === tr?.outcomeAccount)
        )
        .sort((a, b) => Number(a.archive) - Number(b.archive)),
    [accounts, debtAccountId, tr]
  )

  const ctx: TDraftContext = useMemo(
    () => ({
      accountIds: options.map(option => option.id),
      instrumentOf: (accountId: TAccountId) => accounts[accountId]?.instrument,
      debtAccountId,
    }),
    [options, accounts, debtAccountId]
  )

  const [storedDraft, setDraft] = useState(() => {
    if (tr) return toDraft(tr, ctx)
    if (createFrom) return toDraft(createFrom, ctx)

    const defaults =
      preset?.defaults ??
      (createQuery ? createDefaultsFromQuery(createQuery) : {})
    const lastAccount = loadLastTransactionAccount()
    const preferredAccount =
      defaults.account ??
      (lastAccount && ctx.accountIds.includes(lastAccount)
        ? lastAccount
        : undefined)
    return emptyDraft(ctx, startedAt, {
      ...defaults,
      account: preferredAccount,
    })
  })
  const extraCategory = preset?.extraCategory
  const draft = fixDraft(storedDraft, {
    accounts: allAccounts,
    tags,
    merchants,
    // Saving the preset creates its category, so the draft may keep it.
    extraTagId: extraCategory?.id,
  })
  if (draft !== storedDraft) setDraft(draft)
  // Clear each marked field once it becomes valid; only another rejected save may mark it again.
  const [marked, setMarked] = useState<readonly TDraftField[]>([])
  if (createPopup?.open === false && marked.length) setMarked([])
  const [headline, shakeHeadline] = useShake<HTMLDivElement>()
  // Compare editable data rather than ID so a remote update to the same transaction can refresh the draft.
  const [source, setSource] = useState(tr)
  if (tr && source !== tr) {
    setSource(tr)
    // Viewed state is list metadata. Applying it must keep unfinished edits.
    if (!source || source.id !== tr.id || !sameDraftSource(source, tr)) {
      setDraft(toDraft(tr, ctx))
      setMarked([])
    }
  }

  const transfer = draft.type === 'transfer'
  const categorized = draft.type === 'income' || draft.type === 'outcome'
  const issues = draftIssues(draft)
  const stillWrong = marked.filter(field => issues[field])
  if (stillWrong.length !== marked.length) setMarked(stillWrong)
  const marks: TDraftIssues = Object.fromEntries(
    stillWrong.map(field => [field, issues[field]])
  )

  const unavailable = useMemo(
    () =>
      draftTypes.filter(type => {
        if (type === 'transfer') return options.length < 2
        return isDebt(type) && !debtAccountId
      }),
    [options.length, debtAccountId]
  )

  const edit = (next: Partial<TTransactionDraft>) =>
    setDraft({ ...draft, ...next })

  const [createError, setCreateError] = useState<string>()
  const submitted = useRef(false)
  const onCreate = () => {
    if (submitted.current || createPopup?.open === false) return
    if (hasIssues(issues)) {
      setMarked(Object.keys(issues) as TDraftField[])
      if (issues.amount) shakeHeadline()
      return
    }
    const command = toCreateInput(draft, ctx, startedAt)
    if (!command) return
    if (command.type === 'transfer') createTransfer(command.input)
    else if (preset) {
      const error = preset.savePosting(command.input)
      if (error) {
        setCreateError(error)
        return
      }
    } else createPosting(command.input)
    submitted.current = true
    saveLastTransactionAccount(
      command.type === 'transfer'
        ? command.input.fromAccountId
        : command.input.accountId
    )
    onCreated?.()
  }

  // Complete inputs apply a valid draft. A debt without a counterparty stays pending until edited or closed.
  const save = (next: TTransactionDraft, leaving = false) => {
    if (!tr) return
    // A blur may already have applied this draft, or sync/Undo may have
    // replaced its source before the owner's close notification arrives.
    if (core.transactions.selectAll(store.getState())[id] !== tr) return
    const nextIssues = draftIssues(next)
    if (hasIssues(nextIssues)) {
      if (!leaving) setMarked(Object.keys(nextIssues) as TDraftField[])
      return
    }
    const patch = toPatch(next, ctx)
    if (!patch) return
    const claimed = { ...patch, ...staleRates(patch, tr) }
    const changes = changedFields(tr, claimed)
    const newMerchant = newMerchantTitle(next)
    if (timeChanged(next, tr)) {
      const newId = recreate(
        { id, ...claimed, created: draftCreated(next, tr.created) },
        newMerchant ?? undefined
      )
      track('transaction_recreated', { source: 'preview' })
      if (!leaving) onOpenOther(newId)
    } else if (Object.keys(changes).length || newMerchant) {
      update({ id, ...changes }, newMerchant ?? undefined)
      track('transaction_edited', { source: 'preview' })
    }
  }

  const commit = (next: TTransactionDraft) => {
    setDraft(next)
    save(next)
  }

  const finishAmount = (
    field: 'amount' | 'fromAmount' | 'toAmount',
    amount: number
  ) => {
    if (!tr) return
    const saved = setDraftType(toDraft(tr, ctx), draft.type, ctx)
    if (amount <= 0) {
      if (field === 'amount') shakeHeadline()
      // Restore both mirrored legs together, but keep unrelated draft work.
      setDraft(
        field === 'amount'
          ? { ...draft, amount: saved.amount }
          : { ...draft, fromAmount: saved.fromAmount, toAmount: saved.toAmount }
      )
      return
    }
    save(
      field === 'amount'
        ? { ...draft, amount }
        : setTransferAmount(
            draft,
            field === 'fromAmount' ? 'from' : 'to',
            amount,
            ctx
          )
    )
  }

  // Registration belongs to the stable screen owner. There is deliberately
  // no cleanup save: a technical remount must not apply unfinished input.
  useLayoutEffect(() => {
    onPendingEdit?.(
      id,
      tr && !hasIssues(issues) ? () => save(draft, true) : undefined
    )
  })

  const currencyOf = (accountId: TAccountId) => {
    const instrument = ctx.instrumentOf(accountId)
    return instrument === undefined
      ? undefined
      : instruments[instrument]?.shortTitle
  }

  const debt = isDebt(draft.type)
  const lists = useMemo(
    () =>
      tr && onOpenList ? relatedLists(tr, { merchants, tagNames, t }) : [],
    [tr, onOpenList, merchants, tagNames, t]
  )
  const openRelated = ({ title, initialQuery }: TRelatedTransactions) => {
    // A time edit must name its recreated id before this is covered.
    save(draft)
    onOpenList?.({ title, initialQuery })
  }
  const transactionsItem = (
    label: string,
    list: TRelatedTransactions
  ): MenuItem => ({
    id: 'transactions',
    label,
    start: <SearchIcon />,
    onSelect: () => openRelated(list),
  })

  const accountItems = (id: TAccountId): MenuItem[] => {
    const account = accounts[id]
    if (!tr || !account) return []
    const items: MenuItem[] = []
    if (core.accounts.canEditAccount(account))
      items.push({
        id: 'edit',
        label: t('entitySettings:editAccount'),
        start: <EditIcon />,
        onSelect: () => {
          save(draft)
          editAccount(id)
        },
      })
    if (onOpenList)
      items.push(
        transactionsItem(t('sameAccount'), accountTransactions(account))
      )
    return items
  }

  const categoryItems = (id: TTagId): MenuItem[] => {
    const category = tagNames[id]
    if (!tr || !category) return []
    const items: MenuItem[] = [
      {
        id: 'edit',
        label: t('entitySettings:editCategory'),
        start: <EditIcon />,
        onSelect: () => {
          save(draft)
          editCategory(core.envelopes.envId.get(core.envelopes.EnvType.Tag, id))
        },
      },
    ]
    if (onOpenList)
      items.push(
        transactionsItem(t('sameCategory'), categoryTransactions(category))
      )
    return items
  }

  const place = lists.find(list => list.id === 'counterparty')
  const placeItems = place ? [transactionsItem(place.label, place)] : []

  const content = (
    // `min-h-full` fills a column it is laid out in; `grow` fills a drawer's
    // scroll content, which is a flex column with no height of its own.
    <div className="flex min-h-full min-w-0 grow flex-col bg-ui-card text-ui-primary">
      <header className="flex items-center gap-1 px-6 py-3">
        <div className="min-w-0 grow">
          {tr?.deleted && (
            <TextFade className="block text-ui-14 text-ui-error">
              {t('transactionDeleted')}
            </TextFade>
          )}
          <TypeSelect
            value={draft.type}
            unavailable={unavailable}
            onChange={type => commit(setDraftType(draft, type, ctx))}
          />
        </div>
        {tr && (
          <ActionsMenu
            deleted={tr.deleted}
            viewed={core.transactions.isViewed(tr)}
            onCopy={() => ask(<TransactionCopy transaction={tr} />)}
            lists={lists}
            onOpenList={openRelated}
            onDelete={() => {
              remove([id])
              track('transaction_deleted', {
                mode: 'single',
                source: 'preview',
              })
            }}
            onRestore={() => {
              // Restore makes a new entity. Close the screen for the tombstone so it cannot restore a second copy.
              restore(id)
              track('transaction_restored', { source: 'preview' })
              onClose()
            }}
            onSetViewed={viewed => {
              setViewed([id], viewed)
              track('transaction_viewed_changed', {
                viewed,
                mode: 'single',
                source: 'preview',
              })
            }}
          />
        )}
        <IconButton
          variant="ghost"
          size="sm"
          label={t('btnClose')}
          onClick={onClose}
        >
          <CloseIcon />
        </IconButton>
      </header>

      <div className="flex flex-col gap-3 px-6">
        {transfer ? (
          <div className="relative flex flex-col gap-3">
            <FieldGroup>
              <FieldContextMenu items={accountItems(draft.fromAccount)}>
                <AccountField
                  className="rounded-b-sm"
                  invalid={!!marks.fromAccount}
                  label={t('accountFrom')}
                  value={draft.fromAccount}
                  excludeIds={[...excludedAccounts, draft.toAccount]}
                  onChange={account =>
                    commit(setTransferAccount(draft, 'from', account))
                  }
                />
              </FieldContextMenu>
              <AmountField
                className="rounded-t-sm"
                invalid={!!marks.fromAmount}
                label={t('amountFrom')}
                icon={<MoneyOutIcon />}
                value={draft.fromAmount}
                currency={currencyOf(draft.fromAccount)}
                onCommit={
                  tr ? amount => finishAmount('fromAmount', amount) : undefined
                }
                onChange={amount =>
                  setDraft(setTransferAmount(draft, 'from', amount, ctx))
                }
              />
            </FieldGroup>
            <FieldGroup>
              <FieldContextMenu items={accountItems(draft.toAccount)}>
                <AccountField
                  className="rounded-b-sm"
                  invalid={!!marks.toAccount}
                  error={
                    marks.toAccount === 'sameAccount' && t('issue_sameAccount')
                  }
                  label={t('accountTo')}
                  value={draft.toAccount}
                  excludeIds={[...excludedAccounts, draft.fromAccount]}
                  onChange={account =>
                    commit(setTransferAccount(draft, 'to', account))
                  }
                />
              </FieldContextMenu>
              <AmountField
                className="rounded-t-sm"
                invalid={!!marks.toAmount}
                label={t('amountTo')}
                icon={<MoneyInIcon />}
                value={draft.toAmount}
                currency={currencyOf(draft.toAccount)}
                onCommit={
                  tr ? amount => finishAmount('toAmount', amount) : undefined
                }
                onChange={amount =>
                  setDraft(setTransferAmount(draft, 'to', amount, ctx))
                }
              />
            </FieldGroup>
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ui-card p-0.5">
              <IconButton
                variant="secondary"
                size="sm"
                label={t('btnSwap')}
                onClick={() => commit(swapTransferSides(draft))}
                className="rounded-full"
              >
                <TransferDirectionIcon />
              </IconButton>
            </div>
          </div>
        ) : (
          <>
            <div className="flex min-h-50 flex-col justify-center gap-4 py-8">
              <div className="flex flex-col items-center gap-1">
                {tr && <OriginalAmount tr={tr} />}
                <div
                  ref={headline}
                  className="max-w-full text-center text-4xl font-bold"
                >
                  <AmountInlineField
                    label={t('amount')}
                    precision={preset ? 4 : 2}
                    autoFocus={!tr && !narrow}
                    value={draft.amount}
                    onChange={amount => edit({ amount })}
                    onEnter={tr ? undefined : onCreate}
                    onCommit={
                      tr ? amount => finishAmount('amount', amount) : undefined
                    }
                    start={
                      <span aria-hidden>
                        {isIncoming(draft.type) ? '+' : '−'}
                      </span>
                    }
                    end={
                      <span className="text-ui-16">
                        {currencyOf(draft.account)}
                      </span>
                    }
                    aria-label={
                      marks.amount
                        ? `${t('amount')}: ${t('issue_amount')}`
                        : undefined
                    }
                    invalid={!!marks.amount}
                  />
                </div>
              </div>
              {categorized && (
                <CategoryRow
                  value={draft.tag ?? []}
                  extraCategory={extraCategory}
                  contextItems={categoryItems}
                  align="center"
                  preferredType={draft.type === 'income' ? 'income' : 'outcome'}
                  onAction={action =>
                    commit({
                      ...draft,
                      tag: applyCategoryAction(draft.tag ?? [], action),
                    })
                  }
                />
              )}
            </div>
            <FieldContextMenu items={accountItems(draft.account)}>
              <AccountField
                label={t('account')}
                value={draft.account}
                excludeIds={excludedAccounts}
                invalid={!!marks.account}
                onChange={account => commit({ ...draft, account })}
              />
            </FieldContextMenu>
          </>
        )}

        <DateTimeField
          date={draft.date}
          onDateChange={date => edit({ date })}
          onDateCommit={tr ? date => save({ ...draft, date }) : undefined}
          time={draft.time}
          onTimeChange={time => edit({ time })}
          onTimeCommit={tr ? time => save({ ...draft, time }) : undefined}
        />

        {!transfer && (
          <FieldContextMenu items={placeItems}>
            <MerchantField
              required={!!tr && debt}
              invalid={!!marks.payee}
              error={marks.payee && t('issue_debtor')}
              payee={draft.payee}
              originalPayee={tr?.originalPayee ?? null}
              merchant={draft.merchant}
              debt={debt}
              placeholder={debt ? t('debtor') : t('payee')}
              onChange={named => commit(setDraftMerchant(draft, named))}
            />
          </FieldContextMenu>
        )}

        <Textarea
          label={t('comment')}
          start={
            <FieldAddon kind="icon">
              <NotesIcon />
            </FieldAddon>
          }
          placeholder={t('comment')}
          maxRows={6}
          value={draft.comment ?? ''}
          onValueChange={comment => edit({ comment })}
          onBlur={
            tr
              ? event => save({ ...draft, comment: event.currentTarget.value })
              : undefined
          }
        />

        {tr && (
          <>
            <Receipt value={tr.qrCode} />
            <Map longitude={tr.longitude} latitude={tr.latitude} />

            <div className="flex flex-col items-center gap-1 py-4 text-ui-14 text-ui-secondary">
              <span>
                {t('created', {
                  date: formatTransactionTimestamp(tr.created),
                })}
              </span>
              {tr.changed !== tr.created && (
                <span>
                  {t('changedAgo', {
                    ago: formatTransactionTimestamp(tr.changed),
                  })}
                </span>
              )}
              <RateToWords tr={tr} />
            </div>
          </>
        )}
      </div>

      {!tr && (
        <div className="sticky bottom-0 mt-auto bg-ui-card px-6 pt-2 pb-6">
          {createError && (
            <p role="alert" className="mb-2 text-ui-14 text-ui-error">
              {createError}
            </p>
          )}
          <Button variant="primary" onClick={onCreate} className="w-full">
            {t('btnCreate')}
          </Button>
        </div>
      )}
    </div>
  )
  return createPopup ? (
    <DrawerSurface
      controller={createPopup}
      contentClassName="flex min-h-full flex-col p-0"
      label={t('newTransaction')}
    >
      {content}
    </DrawerSurface>
  ) : (
    content
  )
}

/** List the fields toDraft reads so new Zenmoney fields cannot trigger a draft replacement. */
const draftSourceFields = [
  'date',
  'created',
  'income',
  'outcome',
  'incomeAccount',
  'outcomeAccount',
  'incomeInstrument',
  'outcomeInstrument',
  'tag',
  'merchant',
  'payee',
  'comment',
] as const satisfies readonly (keyof TTransaction)[]

/** Compare tag arrays by content so rebuilding the same tags does not reset the draft. */
function sameDraftSource(before: TTransaction, after: TTransaction) {
  return draftSourceFields.every(key =>
    key === 'tag'
      ? sameTags(before.tag, after.tag)
      : Object.is(before[key], after[key])
  )
}

function sameTags(before: TTransaction['tag'], after: TTransaction['tag']) {
  if (before === after) return true
  if (!before || !after) return false
  return (
    before.length === after.length &&
    before.every((id, index) => id === after[index])
  )
}

const FieldGroup: FC<{ children: ReactNode; className?: string }> = ({
  children,
  className,
}) => <div className={cn('flex flex-col gap-0.5', className)}>{children}</div>

const OriginalAmount: FC<{ tr: TTransaction }> = ({ tr }) => {
  const instruments = core.instruments.useAll()
  const type = core.transactions.getType(tr)
  const original = type === 'income' ? tr.opIncome : tr.opOutcome
  const instrument =
    type === 'income' ? tr.opIncomeInstrument : tr.opOutcomeInstrument

  if (
    !original ||
    !instrument ||
    !instruments[instrument] ||
    (type !== 'income' && type !== 'outcome')
  ) {
    return null
  }

  return (
    <Tooltip content={<RateToWords tr={tr} />} side="top">
      <SmartAmount
        value={original}
        instrument={instrument}
        decimals="ifAny"
        noShade
        tabIndex={0}
        className="rounded-sm text-ui-14 text-ui-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-focus"
      />
    </Tooltip>
  )
}

const RateToWords: FC<{ tr: TTransaction }> = ({ tr }) => {
  const trType = core.transactions.getType(tr)
  const { income, opIncome, outcome, opOutcome } = tr
  const instruments = core.instruments.useAll()
  const incomeCurrency = instruments[tr.incomeInstrument]?.shortTitle
  const opIncomeCurrency =
    tr.opIncomeInstrument && instruments[tr.opIncomeInstrument]?.shortTitle
  const outcomeCurrency = instruments[tr.outcomeInstrument]?.shortTitle
  const opOutcomeCurrency =
    tr.opOutcomeInstrument && instruments[tr.opOutcomeInstrument]?.shortTitle

  let rate = ''

  if (trType === 'income' && opIncome && opIncomeCurrency) {
    rate = rateToWords(income, incomeCurrency, opIncome, opIncomeCurrency)
  }
  if (trType === 'outcome' && opOutcome && opOutcomeCurrency) {
    rate = rateToWords(outcome, outcomeCurrency, opOutcome, opOutcomeCurrency)
  }
  if (trType === 'transfer' && incomeCurrency !== outcomeCurrency) {
    rate = rateToWords(outcome, outcomeCurrency, income, incomeCurrency)
  }

  return rate || null
}
