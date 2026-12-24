import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { es } from 'date-fns/locale'

export const BUSINESS_TIME_ZONE = 'America/New_York'

declare const dateOnlyBrand: unique symbol
declare const instantBrand: unique symbol

export type DateOnly = string & { readonly [dateOnlyBrand]: true }
export type Instant = Date & { readonly [instantBrand]: true }

export type DateOnlyStyle = 'long' | 'medium' | 'numeric' | 'short' | 'monthDay' | 'monthYear'
export type DateLocale = 'en' | 'es'

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 24 * 60 * 60 * 1000
const BUSINESS_DAY_START_HOUR = 6

const DATE_ONLY_FORMATS: Record<DateOnlyStyle, Record<DateLocale, string>> = {
  long: { en: 'MMMM d, yyyy', es: "d 'de' MMMM 'de' yyyy" },
  medium: { en: 'MMM d, yyyy', es: "d 'de' MMM 'de' yyyy" },
  numeric: { en: 'MM/dd/yyyy', es: 'MM/dd/yyyy' },
  short: { en: 'MM/dd/yy', es: 'MM/dd/yy' },
  monthDay: { en: 'MMM d', es: "d 'de' MMM" },
  monthYear: { en: 'MMM yy', es: 'MMM yy' },
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

export function parseDateOnly(value: string): DateOnly | null {
  const match = DATE_ONLY_PATTERN.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null
  }
  return value as DateOnly
}

export function dateOnlyFromUtcDate(date: Date): DateOnly {
  return date.toISOString().slice(0, 10) as DateOnly
}

export function utcDateFromDateOnly(day: DateOnly): Date {
  return new Date(`${day}T00:00:00.000Z`)
}

export function now(): Instant {
  return new Date() as Instant
}

export function parseInstant(value: string): Instant | null {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : (date as Instant)
}

export function instantOf(date: Date): Instant {
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid instant')
  return date as Instant
}

function todayIn(timeZone: string, at: Instant): DateOnly {
  return formatInTimeZone(at, timeZone, 'yyyy-MM-dd') as DateOnly
}

export function todayET(at: Instant = now()): DateOnly {
  return todayIn(BUSINESS_TIME_ZONE, at)
}

export function todayUTC(at: Instant = now()): DateOnly {
  return dateOnlyFromUtcDate(at)
}

export function currentYearET(at: Instant = now()): number {
  return Number(todayET(at).slice(0, 4))
}

export function todayInViewerZone(at: Instant = now()): DateOnly {
  return todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, at)
}

export function addDays(day: DateOnly, days: number): DateOnly {
  return dateOnlyFromUtcDate(new Date(utcDateFromDateOnly(day).getTime() + days * MS_PER_DAY))
}

export function mentionsDay(text: string, day: DateOnly): boolean {
  const month = `(?:${formatUtc(day, 'MMMM')}|${formatUtc(day, 'MMM')})\\.?`
  const dayOfMonth = `0?${formatUtc(day, 'd')}(?:st|nd|rd|th)?`
  const written = [
    `\\b${month}\\s+${dayOfMonth}(?!\\d)`,
    `(?<!\\d)${dayOfMonth}\\s+(?:of\\s+)?${month}(?![a-z])`,
    `(?<![\\d/])0?${formatUtc(day, 'M')}/0?${formatUtc(day, 'd')}(?!\\d|\\s*(?:days?|of)\\b)`,
    `(?<!\\d)${day}(?!\\d)`,
  ]
  return new RegExp(written.join('|'), 'i').test(text)
}

export function inclusiveDayCount(first: DateOnly, last: DateOnly): number {
  const elapsed = utcDateFromDateOnly(last).getTime() - utcDateFromDateOnly(first).getTime()
  return elapsed / MS_PER_DAY + 1
}

export function ageOn(dateOfBirth: DateOnly, day: DateOnly): number {
  const [birthYear, birthMonth, birthDay] = dateOfBirth.split('-').map(Number)
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  const hadBirthday = month > birthMonth || (month === birthMonth && dayOfMonth >= birthDay)
  return year - birthYear - (hadBirthday ? 0 : 1)
}

function formatUtc(day: DateOnly, pattern: string, locale: DateLocale = 'en'): string {
  return formatInTimeZone(utcDateFromDateOnly(day), 'UTC', pattern, {
    locale: locale === 'es' ? es : undefined,
  })
}

export function formatDateOnly(
  day: DateOnly,
  style: DateOnlyStyle = 'long',
  locale: DateLocale = 'en'
): string {
  return formatUtc(day, DATE_ONLY_FORMATS[style][locale], locale)
}

export function formatDateOnlyRange(first: DateOnly, last: DateOnly): string {
  if (first === last) return formatDateOnly(first, 'medium')
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${formatUtc(first, 'MMM d')}-${formatUtc(last, 'd, yyyy')}`
  }
  return `${formatUtc(first, 'MMM d')} - ${formatUtc(last, 'MMM d, yyyy')}`
}

export function formatInstantET(
  at: Instant,
  { includeYear = true }: { includeYear?: boolean } = {}
): string {
  return formatInTimeZone(
    at,
    BUSINESS_TIME_ZONE,
    includeYear ? 'MMM d, yyyy, h:mm a zzz' : 'MMM d, h:mm a zzz'
  )
}

export function formatTimeET(at: Instant): string {
  return formatInTimeZone(at, BUSINESS_TIME_ZONE, 'h:mm a zzz')
}

export function formatTimeWithSecondsET(at: Instant): string {
  return formatInTimeZone(at, BUSINESS_TIME_ZONE, 'h:mm:ss a')
}

export function formatInstantETStamp(at: Instant): string {
  return formatInTimeZone(at, BUSINESS_TIME_ZONE, "MM/dd/yyyy '|' h:mm a 'ET'")
}

export function businessDayStart(at: Instant = now()): Instant {
  const hour = Number(formatInTimeZone(at, BUSINESS_TIME_ZONE, 'H'))
  const today = todayET(at)
  const day = hour < BUSINESS_DAY_START_HOUR ? addDays(today, -1) : today
  return fromZonedTime(
    `${day}T${String(BUSINESS_DAY_START_HOUR).padStart(2, '0')}:00:00`,
    BUSINESS_TIME_ZONE
  ) as Instant
}

export function hourET(at: Instant): number {
  return Number(formatInTimeZone(at, BUSINESS_TIME_ZONE, 'H'))
}

export const BUSINESS_OPEN_HOUR_ET = 7

export function isAfterHoursET(at: Instant): boolean {
  return hourET(at) < BUSINESS_OPEN_HOUR_ET
}

export function weekdayET(at: Instant): number {
  return Number(formatInTimeZone(at, BUSINESS_TIME_ZONE, 'i'))
}

export function atHourET(day: DateOnly, hour: number): Instant {
  return fromZonedTime(
    `${day}T${String(hour).padStart(2, '0')}:00:00`,
    BUSINESS_TIME_ZONE
  ) as Instant
}

export function nextHourET(at: Instant, hour: number): Instant {
  const today = todayET(at)
  return atHourET(hourET(at) < hour ? today : addDays(today, 1), hour)
}

export function formatElapsed(from: Date, to: Date): string {
  const minutes = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

export function formatClockDuration(from: Date, to: Date): string {
  const total = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  if (hours === 0) return `${minutes}:${seconds}`
  return `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
}

export function formatSeconds(seconds: number): string {
  return formatElapsed(new Date(0), new Date(seconds * 1000))
}
