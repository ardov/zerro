import { useEffect } from 'react'
import { useAppSelector } from '@/store'
import { getLastSyncTime } from '@/store/data/selectors'

/** Removes a screen whose entity is gone. Every entity looks absent until the
 * replica has loaded, so nothing is removed before that. */
export function useRemoveWhenGone(gone: boolean, remove: () => void) {
  const ready = useAppSelector(getLastSyncTime) > 0
  useEffect(() => {
    if (gone && ready) remove()
  }, [gone, ready, remove])
}
