import { Button } from '@/6-shared/ui/kit/Button'
import { RadialProgress } from '@/6-shared/ui/kit/RadialProgress'
import { SnackbarNotice } from '@/6-shared/ui/SnackbarNotice'
import { useTranslation } from 'react-i18next'
import { reloadData } from '@/4-features/sync'
import { useAppDispatch, useAppSelector } from '@/store'
import {
  dictionaryWarningChanged,
  selectLastSyncResult,
  selectSyncStatus,
} from '@/store/sync'
import {
  getJournalRecoveryReason,
  getJournalRecoveryRequired,
  getOutboxRecoveryReason,
} from '@/store/data'

export const JournalRecoveryNotice = () => {
  const { t } = useTranslation(['settings', 'common'])
  const dispatch = useAppDispatch()
  const recoveryRequired = useAppSelector(getJournalRecoveryRequired)
  const recoveryReason = useAppSelector(getJournalRecoveryReason)
  const outboxRecoveryReason = useAppSelector(getOutboxRecoveryReason)
  const loading = useAppSelector(selectSyncStatus).kind === 'pulling'
  const failure = useAppSelector(selectLastSyncResult)?.reloadFailure

  const warning = useAppSelector(state => state.sync.dictionaryWarning)
  const persistenceWarning = useAppSelector(
    state => state.data.persistenceWarning
  )
  if (
    warning &&
    !persistenceWarning &&
    !recoveryRequired &&
    !outboxRecoveryReason
  ) {
    return (
      <SnackbarNotice
        severity="warning"
        action={
          <Button onClick={() => dispatch(dictionaryWarningChanged(undefined))}>
            {t('common:close')}
          </Button>
        }
      >
        {t(`dictionaryWarning.${warning}`)}
      </SnackbarNotice>
    )
  }

  if (!recoveryRequired || outboxRecoveryReason !== null) return null

  return (
    <SnackbarNotice severity="error" title={t('journalRecoveryTitle')}>
      {failure && !loading
        ? t(`journalRecoveryError.${failure}`)
        : t('journalRecoveryDescription')}
      {recoveryReason && (
        <div className="mt-2 wrap-anywhere font-mono text-caption select-text">
          {t('journalRecoveryDiagnostic')}: {recoveryReason}
        </div>
      )}
      <Button
        className="mt-3 h-auto min-h-11 w-full whitespace-normal disabled:opacity-100 sm:w-auto"
        size="sm"
        disabled={loading}
        aria-busy={loading}
        onClick={() => void dispatch(reloadData())}
      >
        {loading && <RadialProgress size={18} color="currentColor" />}
        {loading
          ? t('journalRecoveryLoading')
          : failure
            ? t('journalRecoveryRetry')
            : t('journalRecoveryConfirm')}
      </Button>
    </SnackbarNotice>
  )
}
