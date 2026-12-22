import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { defineScreenInstances, useIsTopScreen } from '@/6-shared/overlays'
import { DialogSurface } from '@/6-shared/ui/kit/Dialog'
import { Button } from '@/6-shared/ui/kit/Button'
import { Select } from '@/6-shared/ui/kit/Select'
import { useTransactionDrawer } from '@/3-widgets/global/TransactionListDrawer'
import { categoryTransactions } from '@/3-widgets/transaction/relatedTransactionFilters'
import { useRemoveWhenGone } from '@/3-widgets/useRemoveWhenGone'
import { useAppDispatch, useAppSelector } from '@/store'
import { core } from '@/zerro-core/redux'

import { useCategoryOptions } from '../useCategoryOptions'

const screen = defineScreenInstances<string>('deleteCategory')
export const useDeleteCategoryDialog = screen.useOpen

export function DeleteCategoryDialog() {
  const { instances } = screen.use()
  return instances.map(({ id }) => <Removal key={id} instance={id} />)
}

function Removal({ instance }: { instance: string }) {
  const [id, setId] = screen.useInstance(instance)
  const { remove } = screen.use()
  const tag = core.tags.usePopulated()[id ?? '']
  const active = useIsTopScreen(instance)
  const removeSelf = useCallback(() => remove(instance), [remove, instance])
  useRemoveWhenGone(!!id && !tag, removeSelf)
  return tag ? (
    <RemovalForm tag={tag} open={active} close={() => setId(null)} />
  ) : null
}

function RemovalForm({
  tag,
  open,
  close,
}: {
  tag: core.tags.TTagPopulated
  open: boolean
  close: () => void
}) {
  const { t } = useTranslation(['entitySettings', 'confirmDefaults'])
  const tags = core.tags.usePopulated()
  const transactions = useAppSelector(core.transactions.selectAll)
  const count = useMemo(
    () => core.tags.transactionsUsingCategory(transactions, tag.id).length,
    [transactions, tag.id]
  )
  const [choice, setChoice] = useState<string | null>(tag.parent)
  const replacement = choice && tags[choice] ? choice : null
  const options = useCategoryOptions({
    showAll: true,
    omitCategoryId: tag.id,
  })
  const showTransactions = useTransactionDrawer()
  const dispatch = useAppDispatch()
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    <DialogSurface
      title={t('removeNamed', { name: tag.title })}
      controller={{
        open,
        setOpen: v => {
          if (!v) close()
        },
      }}
      initialFocus={cancel}
      className="max-w-100"
    >
      <div className="grid gap-4">
        {count > 0 ? (
          <>
            <button
              type="button"
              className="focusable justify-self-start text-left text-ui-link hover:underline"
              onClick={() => showTransactions(categoryTransactions(tag))}
            >
              {t('usage', { count })}
            </button>
            <Select
              {...options}
              label={t('replaceWith')}
              labelMode="floating"
              placeholder={t('noReplacement')}
              search={{ ...options.search, label: t('searchCategory') }}
              clearLabel={t('clearSelection')}
              value={replacement}
              onChange={setChoice}
              renderValue={item => item && tags[item.value]?.uniqueName}
            />
          </>
        ) : (
          <p>{t('noUsage')}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            onClick={() =>
              dispatch(core.tags.remove(tag.id, count ? replacement : null))
            }
          >
            {t(
              count ? (replacement ? 'removeWith' : 'removeWithout') : 'remove'
            )}
          </Button>
          <Button ref={cancel} variant="secondary" onClick={close}>
            {t('confirmDefaults:cancelText')}
          </Button>
        </div>
      </div>
    </DialogSurface>
  )
}
