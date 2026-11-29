import type {
  TAccountId,
  TDataStore,
  TInstrumentId,
  TNormalizedPatch,
  TTransaction,
} from '../../domain/zenmoney'

type AccountCurrencies = Map<TAccountId, TInstrumentId>

export function trackAccountCurrencies(
  currencies: AccountCurrencies,
  snapshot: TDataStore,
  patch: TNormalizedPatch
) {
  for (const account of patch.account ?? []) {
    const previous = snapshot.account[account.id]
    if (previous && previous.instrument !== account.instrument)
      currencies.set(account.id, account.instrument)
  }
}

export function applyAccountCurrencies(
  row: TTransaction,
  currencies: AccountCurrencies
) {
  const incomeInstrument =
    currencies.get(row.incomeAccount ?? '') ?? row.incomeInstrument
  const outcomeInstrument =
    currencies.get(row.outcomeAccount ?? '') ?? row.outcomeInstrument
  return incomeInstrument === row.incomeInstrument &&
    outcomeInstrument === row.outcomeInstrument
    ? row
    : { ...row, incomeInstrument, outcomeInstrument }
}

export function predictAccountCurrencies(
  snapshot: TDataStore,
  patch: TNormalizedPatch
): TNormalizedPatch {
  const currencies: AccountCurrencies = new Map()
  trackAccountCurrencies(currencies, snapshot, patch)
  if (!currencies.size) return patch

  const changed = new Map(patch.transaction?.map(row => [row.id, row]))
  const deleted = new Set(
    patch.deletion
      ?.filter(row => row.object === 'transaction')
      .map(row => row.id)
  )
  const update = (row: TTransaction) => {
    const next = applyAccountCurrencies(row, currencies)
    if (next !== row) changed.set(row.id, next)
  }
  for (const row of patch.transaction ?? []) update(row)
  for (const id in snapshot.transaction) {
    if (!changed.has(id) && !deleted.has(id)) update(snapshot.transaction[id])
  }

  return changed.size ? { ...patch, transaction: [...changed.values()] } : patch
}
