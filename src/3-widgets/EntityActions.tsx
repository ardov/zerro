import type { Ref } from 'react'
import { ArchiveIcon, UnarchiveIcon, DeleteIcon } from '@/6-shared/ui/Icons'
import { useTranslation } from 'react-i18next'
import { IconButton } from '@/6-shared/ui/kit/Button'

export function EntityActions({
  archived,
  onArchive,
  onDelete,
  deleteRef,
}: {
  archived: boolean
  onArchive: () => void
  onDelete: () => void
  deleteRef?: Ref<HTMLButtonElement>
}) {
  const { t } = useTranslation('entitySettings')
  const Glyph = archived ? UnarchiveIcon : ArchiveIcon
  // deleteRef means focus returns here after the nested removal dialog closes.
  // A tooltip opened by that restored focus would take the first Escape, so this
  // button falls back to a native title.
  const nativeDeleteHint = deleteRef !== undefined
  return (
    <div className="flex items-center">
      <IconButton
        type="button"
        variant="ghost"
        size="sm"
        label={t(archived ? 'restore' : 'archive')}
        onClick={onArchive}
      >
        <Glyph className="size-4.5" />
      </IconButton>
      <IconButton
        ref={deleteRef}
        tooltip={!nativeDeleteHint}
        title={nativeDeleteHint ? t('removeAction') : undefined}
        type="button"
        variant="ghost"
        size="sm"
        label={t('removeAction')}
        onClick={onDelete}
      >
        <DeleteIcon className="size-4.5" />
      </IconButton>
    </div>
  )
}
