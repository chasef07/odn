import {
  addDays,
  atHourET,
  formatDateOnly,
  hourET,
  todayET,
  weekdayET,
  type Instant,
} from '@/lib/dates'

export const BUSINESS_HOURS = {
  openHourET: 9,
  closeHourET: 17,
  isoWeekdays: [1, 2, 3, 4, 5],
  status: 'DRAFT: client to confirm',
} as const

const DAYS_TO_SEARCH = 8

function isBusinessDay(at: Instant): boolean {
  return BUSINESS_HOURS.isoWeekdays.some((day) => day === weekdayET(at))
}

export function isWithinBusinessHours(at: Instant): boolean {
  const hour = hourET(at)
  return isBusinessDay(at) && hour >= BUSINESS_HOURS.openHourET && hour < BUSINESS_HOURS.closeHourET
}

export function nextOpening(at: Instant): Instant {
  const today = todayET(at)
  for (let offset = 0; offset < DAYS_TO_SEARCH; offset++) {
    const opening = atHourET(addDays(today, offset), BUSINESS_HOURS.openHourET)
    if (opening > at && isBusinessDay(opening)) return opening
  }
  throw new Error('BUSINESS_HOURS has no opening day')
}

export function offlineLine(at: Instant): string {
  if (isWithinBusinessHours(at)) return ''
  const opening = formatDateOnly(todayET(nextOpening(at)))
  return `\n\nOur team is offline right now and will be back at ${BUSINESS_HOURS.openHourET}am Eastern on ${opening}.`
}
