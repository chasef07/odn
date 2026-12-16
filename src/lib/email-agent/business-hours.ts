import { addDays, atHourET, formatDateOnly, hourET, todayET, type Instant } from '@/lib/dates'

export const BUSINESS_HOURS = { openHourET: 8 } as const

export function isWithinBusinessHours(at: Instant): boolean {
  return hourET(at) >= BUSINESS_HOURS.openHourET
}

export function nextOpening(at: Instant): Instant {
  const today = todayET(at)
  const opening = atHourET(today, BUSINESS_HOURS.openHourET)
  return opening > at ? opening : atHourET(addDays(today, 1), BUSINESS_HOURS.openHourET)
}

export function offlineLine(at: Instant): string {
  if (isWithinBusinessHours(at)) return ''
  const opening = formatDateOnly(todayET(nextOpening(at)))
  return `\n\nOur team is offline right now and will be back at ${BUSINESS_HOURS.openHourET}am Eastern on ${opening}.`
}
