import type { TNormalizedPatch } from '@/6-shared/types'
import type { EndpointPreference } from '@/6-shared/api/zenmoney'
import { zenmoney } from '@/6-shared/api/zenmoney'
import { DiffRequestError } from '@/6-shared/api/zenmoney/fetchDiff'
import { convertDiff } from '@/6-shared/api/zm-adapter'
import { wireSchemas } from '@/6-shared/api/zm-adapter/schemas'
import { getSyncCursor, type TDictionary } from '@/zerro-core/replica'

import { captureWireTimestampWarnings } from '@/6-shared/diagnostics'

/** Project a forced read onto one collection. Leave its incidental changes and newer cursor for the next ordinary pull. */
export async function fetchDictionary(
  token: string,
  preference: EndpointPreference,
  key: TDictionary,
  cursorMs: number,
  signal: AbortSignal
): Promise<TNormalizedPatch> {
  if (
    !Number.isSafeInteger(cursorMs) ||
    cursorMs <= 0 ||
    !token ||
    token === zenmoney.fakeToken
  )
    throw new DiffRequestError('Dictionary read requires a live replica')

  const request = convertDiff.toServer({
    serverTimestamp: getSyncCursor(cursorMs),
  })
  const data = await zenmoney.fetchDiff(token, preference, request, {
    key,
    signal,
  })
  const rows = data?.[key]
  if (
    !Number.isSafeInteger(data?.serverTimestamp) ||
    data.serverTimestamp <= 0 ||
    !rows ||
    !wireSchemas[key].array().safeParse(rows).success ||
    (data.deletion !== undefined && !Array.isArray(data.deletion))
  )
    throw new DiffRequestError('Invalid dictionary response', 200)

  const ids = new Set<string>()
  for (const row of rows) {
    const id = String(row.id)
    if (
      ids.has(id) ||
      unsafeKey(id) ||
      ('parent' in row && row.parent !== null && unsafeKey(row.parent)) ||
      ('changed' in row &&
        (!Number.isSafeInteger(row.changed * 1000) || row.changed <= 0))
    )
      throw new DiffRequestError('Invalid dictionary row', 200)
    ids.add(id)
  }
  if (
    data.deletion?.some(
      item => item?.object === key && ids.has(String(item.id))
    )
  )
    throw new DiffRequestError('Conflicting dictionary deletion', 200)

  return {
    ...convertDiff.toClient({ serverTimestamp: 0, [key]: rows }),
    serverTimestamp: cursorMs,
  }
}

function unsafeKey(id: string) {
  return id === 'prototype' || Object.hasOwn(Object.prototype, id)
}

export async function sync(
  token: string,
  preference: EndpointPreference,
  diff: TNormalizedPatch
) {
  const zmDiff = convertDiff.toServer(diff)
  try {
    const data = await zenmoney.fetchDiff(token, preference, zmDiff)
    captureWireTimestampWarnings(data)
    return { data: convertDiff.toClient(data) }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      error: message.slice(0, 500) || 'Unknown sync failure',
      ...(error instanceof DiffRequestError
        ? {
            status: error.status,
            retryAfterMs: error.retryAfterMs,
          }
        : {}),
    }
  }
}
