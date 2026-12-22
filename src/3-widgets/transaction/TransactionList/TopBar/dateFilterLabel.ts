import {
  format,
  isSameDay,
  isSameMonth,
  isSameYear,
  isLastDayOfMonth,
  startOfYear,
  endOfYear,
  subDays,
} from 'date-fns'
import type { TFunction } from 'i18next'
import { getDateLocale, parseDate } from '@/6-shared/helpers/date'
import type { DateClause } from './filterModel'

export function getDateFilterLabel(
  clause: DateClause,
  t: TFunction<'filterDrawer'>,
  language: string,
  now = new Date()
): string {
  const from = clause.from ? parseDate(clause.from) : null
  const to = clause.to ? parseDate(clause.to) : null
  const print = (date: Date, pattern: string) =>
    format(date, pattern, { locale: getDateLocale(language) })
  const day = (date: Date) =>
    print(date, isSameYear(date, now) ? 'd MMM' : 'd MMM yyyy')
  if (!from && !to) return t('date')
  if (!from) return t('dateThrough', { date: day(to!) })
  if (!to) return t('dateSince', { date: day(from) })
  if (isSameDay(from, to)) {
    if (isSameDay(from, now)) return t('today', { ns: 'common' })
    if (isSameDay(from, subDays(now, 1)))
      return t('yesterday', { ns: 'common' })
    return day(from)
  }
  if (!isSameYear(from, to))
    return `${print(from, 'd MMM yyyy')} – ${print(to, 'd MMM yyyy')}`
  if (isSameDay(from, startOfYear(from)) && isSameDay(to, endOfYear(to)))
    return print(from, 'yyyy')
  const year = isSameYear(from, now) ? '' : ` ${print(from, 'yyyy')}`
  if (isSameMonth(from, to)) {
    if (from.getDate() === 1 && isLastDayOfMonth(to))
      return `${print(from, 'LLL')}${year}`
    return `${print(from, 'd')}–${print(to, 'd MMM')}${year}`
  }
  return `${print(from, 'd MMM')} – ${print(to, 'd MMM')}${year}`
}
