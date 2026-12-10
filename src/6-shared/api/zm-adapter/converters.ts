import type {
  TAccount,
  TZmAccount,
  TBudget,
  TZmBudget,
  TZmCompany,
  TCompany,
  TZmCountry,
  TCountry,
  TZmInstrument,
  TInstrument,
  TZmMerchant,
  TMerchant,
  TZmReminder,
  TReminder,
  TZmReminderMarker,
  TReminderMarker,
  TZmTag,
  TTag,
  TZmTransaction,
  TTransaction,
  TZmUser,
  TUser,
  TZmDiff,
  TNormalizedPatch,
  TZmDeletionObject,
  TDeletionObject,
  TUnixTime,
  TMsTime,
} from '@/6-shared/types'
import { toBudgetId } from './toBudgetId'

type TZmAdapter<ZmType, ClientType> = {
  toClient: (el: ZmType) => ClientType
  toServer: (el: ClientType) => ZmType
}

const unixToMs = (seconds: TUnixTime): TMsTime => seconds * 1000
const msToUnix = (date: TMsTime): TUnixTime => Math.round(date / 1000)

function convertTimestamps<K extends string, T extends Record<K, number>>(
  row: T,
  convert: (value: number) => number,
  ...fields: K[]
): T {
  const copy = { ...row }
  const timestamps: Record<K, number> = copy
  for (const field of fields) {
    if (Object.hasOwn(row, field)) timestamps[field] = convert(row[field])
  }
  return copy
}

const changedToMs = <T extends { changed: TUnixTime }>(el: T): T =>
  convertTimestamps(el, unixToMs, 'changed')
const changedToUnix = <T extends { changed: TMsTime }>(el: T): T =>
  convertTimestamps(el, msToUnix, 'changed')

const changedAdapter = { toClient: changedToMs, toServer: changedToUnix }

const convertInstrument: TZmAdapter<TZmInstrument, TInstrument> = changedAdapter
const convertCountry: TZmAdapter<TZmCountry, TCountry> = {
  toClient: el => el,
  toServer: el => el,
}
const convertCompany: TZmAdapter<TZmCompany, TCompany> = changedAdapter
const convertUser: TZmAdapter<TZmUser, TUser> = {
  toClient: el => convertTimestamps(el, unixToMs, 'changed', 'paidTill'),
  toServer: el => convertTimestamps(el, msToUnix, 'changed', 'paidTill'),
}
const convertMerchant: TZmAdapter<TZmMerchant, TMerchant> = changedAdapter
const convertAccount: TZmAdapter<TZmAccount, TAccount> = changedAdapter
const convertTag: TZmAdapter<TZmTag, TTag> = changedAdapter
const convertBudget: TZmAdapter<TZmBudget, TBudget> = {
  toClient: el => changedToMs({ ...el, id: toBudgetId(el.date, el.tag) }),
  toServer: el => {
    const copy = { ...el } as any
    delete copy.id
    return changedToUnix(copy)
  },
}
const convertReminder: TZmAdapter<TZmReminder, TReminder> = changedAdapter
const convertReminderMarker: TZmAdapter<TZmReminderMarker, TReminderMarker> =
  changedAdapter
const convertTransaction: TZmAdapter<TZmTransaction, TTransaction> = {
  toClient: el => convertTimestamps(el, unixToMs, 'changed', 'created'),
  toServer: el => convertTimestamps(el, msToUnix, 'changed', 'created'),
}
const convertDeletion: TZmAdapter<TZmDeletionObject, TDeletionObject> = {
  toClient: el => ({ ...el, stamp: unixToMs(el.stamp) }),
  toServer: el => ({ ...el, stamp: msToUnix(el.stamp) }),
}

export const convertDiff: TZmAdapter<TZmDiff, TNormalizedPatch> = {
  toClient: d => {
    const r: TNormalizedPatch = { serverTimestamp: 0 }
    if (d.serverTimestamp) r.serverTimestamp = unixToMs(d.serverTimestamp)
    if (d.deletion) r.deletion = d.deletion.map(convertDeletion.toClient)
    if (d.instrument)
      r.instrument = d.instrument.map(convertInstrument.toClient)
    if (d.country) r.country = d.country.map(convertCountry.toClient)
    if (d.company) r.company = d.company.map(convertCompany.toClient)
    if (d.user) r.user = d.user.map(convertUser.toClient)
    if (d.account) r.account = d.account.map(convertAccount.toClient)
    if (d.merchant) r.merchant = d.merchant.map(convertMerchant.toClient)
    if (d.tag) r.tag = d.tag.map(convertTag.toClient)
    if (d.budget) r.budget = d.budget.map(convertBudget.toClient)
    if (d.reminder) r.reminder = d.reminder.map(convertReminder.toClient)
    if (d.reminderMarker)
      r.reminderMarker = d.reminderMarker.map(convertReminderMarker.toClient)
    if (d.transaction)
      r.transaction = d.transaction.map(convertTransaction.toClient)
    return r
  },

  toServer: d => {
    const r: TZmDiff = { serverTimestamp: 0 }
    if (d.serverTimestamp) r.serverTimestamp = msToUnix(d.serverTimestamp)
    if (d.deletion) r.deletion = d.deletion.map(convertDeletion.toServer)
    if (d.instrument)
      r.instrument = d.instrument.map(convertInstrument.toServer)
    if (d.country) r.country = d.country.map(convertCountry.toServer)
    if (d.company) r.company = d.company.map(convertCompany.toServer)
    if (d.user) r.user = d.user.map(convertUser.toServer)
    if (d.account) r.account = d.account.map(convertAccount.toServer)
    if (d.merchant) r.merchant = d.merchant.map(convertMerchant.toServer)
    if (d.tag) r.tag = d.tag.map(convertTag.toServer)
    if (d.budget) r.budget = d.budget.map(convertBudget.toServer)
    if (d.reminder) r.reminder = d.reminder.map(convertReminder.toServer)
    if (d.reminderMarker)
      r.reminderMarker = d.reminderMarker.map(convertReminderMarker.toServer)
    if (d.transaction)
      r.transaction = d.transaction.map(convertTransaction.toServer)
    return r
  },
}
