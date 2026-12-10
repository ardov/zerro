import { toISODate } from '@/6-shared/helpers/date'
import { unitsPerWhole } from '@/6-shared/helpers/money/currencyHelpers'
import type {
  TDateDraft,
  TFxCode,
  TInstrument,
  TInstrumentId,
  TISODate,
} from '@/6-shared/types'

/*
Exchange rates: https://github.com/fawazahmed0/exchange-api
Fallback (about 30 ECB currencies): "Exchange rates by AllRatesToday" https://allratestoday.com
*/

export const firstPossibleDate: TISODate = '2024-03-10'

export async function requestRates(
  date: TDateDraft,
  instruments: Record<TInstrumentId, TInstrument>
) {
  const base = 'usd'
  const isoDate = toISODate(date)
  const isInFuture = toISODate(new Date()) < isoDate
  if (isInFuture) {
    throw new Error(
      'Requesting future rates. Intention understandable yet imposible 😔'
    )
  }

  const rates =
    (await requestMainRates(isoDate, base)) ??
    (await requestFallbackRates(isoDate, base))
  if (!rates) throw new Error(`Unable to load rates for ${isoDate}`)

  const result: Record<TFxCode, number> = {}

  for (const { shortTitle: code, symbol } of Object.values(instruments)) {
    const rate = rates[code.toLowerCase()]
    if (!(rate > 0)) continue

    const units = unitsPerWhole(symbol)
    result[code] = round(1 / rate / units, units === 1 ? 6 : 12)
  }
  return result
}

async function requestMainRates(isoDate: TISODate, base: string) {
  try {
    const response = await fetchWithFallback([
      `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${isoDate}/v1/currencies/${base}.min.json`,
      `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${isoDate}/v1/currencies/${base}.json`,
      `https://${isoDate}.currency-api.pages.dev/v1/currencies/${base}.json`,
    ])
    const data = await response?.json()
    return data?.[base] as Record<TFxCode, number> | undefined
  } catch {
    return undefined
  }
}

/** ECB reference rates, keyed by lowercase code like the main source */
async function requestFallbackRates(isoDate: TISODate, base: string) {
  try {
    const response = await fetch(
      `https://allratestoday.com/api/compat/frankfurter/${isoDate}?base=${base.toUpperCase()}`
    )
    if (!response.ok) return undefined
    const { rates } = (await response.json()) as {
      rates?: Record<TFxCode, number>
    }
    if (!rates) return undefined
    const result: Record<TFxCode, number> = { [base]: 1 }
    for (const [code, rate] of Object.entries(rates)) {
      result[code.toLowerCase()] = rate
    }
    return result
  } catch {
    return undefined
  }
}

async function fetchWithFallback(links: string[]) {
  let response
  for (const link of links) {
    try {
      response = await fetch(link)
      if (response.ok) return response
    } catch {}
  }
  return response
}

function round(amount: number, decimals: number) {
  const p = Math.pow(10, decimals)
  return Math.round(amount * p) / p
}
