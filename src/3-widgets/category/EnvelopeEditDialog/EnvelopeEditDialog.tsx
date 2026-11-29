import { FieldAddon } from '@/6-shared/ui/kit/Field'
import type { FC } from 'react'
import { Select } from '@/6-shared/ui/kit/Select'
import { DialogSurface } from '@/6-shared/ui/kit/Dialog'
import { Button } from '@/6-shared/ui/kit/Button'
import { useBottomSheetLayout } from '@/6-shared/ui/kit/useBottomSheetLayout'
import { Input } from '@/6-shared/ui/kit/Input'
import { AppearancePicker } from '@/3-widgets/AppearancePicker'
import { useAppDispatch, useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'
import { useRemoveWhenGone } from '@/3-widgets/useRemoveWhenGone'

import { CurrencyCodeSelect } from './CurrencyCodeSelect'
import { VisibilitySelect } from './VisibilitySelect'
import { EntityActions } from '@/3-widgets/EntityActions'
import { CheckboxField } from '@/6-shared/ui/kit/Checkbox'
import {
  DeleteCategoryDialog,
  useDeleteCategoryDialog,
} from './DeleteCategoryDialog'
import {
  useAsk,
  useAsked,
  useIsTopScreen,
  useRetainedInstances,
} from '@/6-shared/overlays'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { envelopeEditScreen } from './screen'

export const EnvelopeEditDialog: FC = () => {
  const { instances, remove } = envelopeEditScreen.use()
  const [rendered, exited] = useRetainedInstances(instances)
  return (
    <>
      {rendered.map(({ id, value }) => (
        <Editor
          key={id}
          instance={id}
          envelopeId={
            instances.find(instance => instance.id === id)?.value ?? value
          }
          remove={() => remove(id)}
          onExited={() => exited(id)}
        />
      ))}
      <DeleteCategoryDialog />
    </>
  )
}

function Editor({
  instance,
  envelopeId,
  remove,
  onExited,
}: {
  instance: string
  envelopeId: core.envelopes.TEnvelopeId
  remove: () => void
  onExited: () => void
}) {
  const active = useIsTopScreen(instance)
  const dispatch = useAppDispatch()
  const envelope = useAppSelector(
    state => core.envelopes.selectAll(state)[envelopeId]
  )
  // The name draft lives with the screen owner so Back can still save it.
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [invalidName, setInvalidName] = useState(false)
  const saveName = () => {
    if (nameDraft === null || !envelope) return
    const name = nameDraft.trim()
    if (!name) {
      setInvalidName(true)
      return
    }
    if (name !== envelope.originalName)
      dispatch(core.envelopes.rename(envelope.id, name))
    setNameDraft(null)
  }
  const [id, setId] = envelopeEditScreen.useInstance(instance, saveName)
  useRemoveWhenGone(!!id && !envelope, remove)
  useEffect(() => {
    if (!id && !envelope) onExited()
  }, [id, envelope, onExited])
  if (!envelope) return null

  return (
    <EnvelopeEditDialogForm
      key={envelope.id}
      envelope={envelope}
      open={id !== undefined && active}
      nameDraft={nameDraft}
      invalidName={invalidName}
      onNameChange={value => {
        setNameDraft(value)
        setInvalidName(false)
      }}
      onNameCommit={saveName}
      onClose={() => setId(null)}
      onOpenChangeComplete={open => {
        if (!open && !id) onExited()
      }}
    />
  )
}

const EnvelopeEditDialogForm: FC<{
  envelope: core.envelopes.TPresentedEnvelope
  open: boolean
  nameDraft: string | null
  invalidName: boolean
  onNameChange: (value: string) => void
  onNameCommit: () => void
  onClose: () => void
  onOpenChangeComplete: (open: boolean) => void
}> = props => {
  const {
    envelope,
    open,
    nameDraft,
    invalidName,
    onNameChange,
    onNameCommit,
    onClose,
    onOpenChangeComplete,
  } = props
  const narrow = useBottomSheetLayout()
  const formRef = useRef<HTMLFormElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  // The card's content unmounts under the removal confirmation, so the
  // reopened card itself returns focus to its new Delete button.
  const [fromRemoval, setFromRemoval] = useState(false)
  const dispatch = useAppDispatch()
  const { t } = useTranslation('envelopeEditDialog')
  const { t: settings } = useTranslation('entitySettings')
  const ask = useAsk()
  const openRemoval = useDeleteCategoryDialog()
  const tags = core.tags.usePopulated()
  const tag =
    envelope.type === core.envelopes.EnvType.Tag && envelope.entityId !== 'null'
      ? tags[envelope.entityId]
      : undefined
  const id = envelope.id
  const canRename =
    envelope.type !== core.envelopes.EnvType.Payee &&
    id !== core.envelopes.envId.get(core.envelopes.EnvType.Tag, null)
  const toggleArchive = async (category: core.tags.TTagPopulated) => {
    if (category.archive) {
      dispatch(core.tags.archive(category.id, 'restore'))
      return
    }
    const action = category.children.length
      ? await ask<ArchiveChoice>(
          <ArchiveCategoryDialog name={category.title} />
        )
      : 'archive'
    if (action) dispatch(core.tags.archive(category.id, action))
  }

  return (
    <DialogSurface
      title={
        tag
          ? settings(tag.archive ? 'archivedCategory' : 'category')
          : t('titleEdit')
      }
      headerActions={
        tag && (
          <EntityActions
            archived={!!tag.archive}
            deleteRef={deleteRef}
            onDelete={() => {
              setFromRemoval(true)
              openRemoval(tag.id)
            }}
            onArchive={() => toggleArchive(tag)}
          />
        )
      }
      mobile="drawer"
      initialFocus={fromRemoval ? deleteRef : narrow ? formRef : nameRef}
      className="max-w-100"
      onOpenChangeComplete={open => {
        if (open) setFromRemoval(false)
        onOpenChangeComplete(open)
      }}
      controller={{
        open,
        setOpen: open => {
          if (!open) onClose()
        },
      }}
    >
      <form
        ref={formRef}
        inert={!open}
        tabIndex={-1}
        onSubmit={event => {
          event.preventDefault()
          nameRef.current?.blur()
        }}
        className="flex flex-col gap-4 outline-none"
      >
        <Input
          label={t('nameLabel')}
          placeholder={t('nameLabel')}
          error={invalidName ? t('nameError') : undefined}
          readOnly={!canRename}
          ref={nameRef}
          name="originalName"
          value={nameDraft ?? envelope.originalName}
          onValueChange={onNameChange}
          onBlur={onNameCommit}
          autoComplete="off"
          start={
            <FieldAddon kind="action" className="w-12">
              <AppearancePicker envelope={envelope} />
            </FieldAddon>
          }
        />

        {tag && (
          <div className="flex flex-wrap justify-center gap-2">
            {(['showOutcome', 'showIncome'] as const).map(key => (
              <CheckboxField
                key={key}
                className="min-h-0 items-center gap-2 rounded-full border border-ui-border px-3 py-1"
                checked={tag[key]}
                label={settings(key === 'showOutcome' ? 'expense' : 'income')}
                onCheckedChange={value =>
                  dispatch(core.tags.setUsage(tag.id, { [key]: value }))
                }
              />
            ))}
          </div>
        )}
        <h3 className="my-2 flex items-center gap-3 text-ui-14 font-normal text-ui-secondary before:flex-1 before:border-t before:border-ui-border after:flex-1 after:border-t after:border-ui-border">
          {settings('zerroSettings')}
        </h3>
        <CurrencyCodeSelect
          label={t('currencyLabel')}
          value={envelope.currency}
          onChange={currency =>
            dispatch(
              core.envelopes.patchMeta({ envelopeId: id, set: { currency } })
            )
          }
        />
        <VisibilitySelect
          label={t('visibilityLabel')}
          value={envelope.visibility}
          onChange={visibility =>
            dispatch(
              core.envelopes.patchMeta({ envelopeId: id, set: { visibility } })
            )
          }
        />
        <Select
          label={t('incomeLabel')}
          labelMode="floating"
          required
          value={envelope.keepIncome ? 'category' : 'outside'}
          onChange={value =>
            dispatch(
              core.envelopes.patchMeta({
                envelopeId: id,
                set: { keepIncome: value === 'category' },
              })
            )
          }
          items={[
            { value: 'category', label: t('keepIncomeLabel') },
            { value: 'outside', label: t('excludeIncomeLabel') },
          ]}
        />
      </form>
    </DialogSurface>
  )
}

type ArchiveChoice = 'archive' | 'archiveWithChildren'

function ArchiveCategoryDialog({ name }: { name: string }) {
  const { t } = useTranslation('entitySettings')
  const { controller, answer } = useAsked<ArchiveChoice>()
  return (
    <DialogSurface
      title={t('archiveCategoryQuestion', { name })}
      controller={controller}
      className="max-w-108"
    >
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => answer('archive')}>
          {t('archiveOnlyCategory')}
        </Button>
        <Button onClick={() => answer('archiveWithChildren')}>
          {t('archiveWithChildren')}
        </Button>
      </div>
    </DialogSurface>
  )
}
