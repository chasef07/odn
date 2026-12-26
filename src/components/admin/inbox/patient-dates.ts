import type { SupportCaseMessage } from '@/db/types'
import { parseDateOnly, type DateOnly } from '@/lib/dates'
import { storedOutcome } from '@/lib/email-agent/inbox'

export type PatientDates = { firstDay: DateOnly; lastDay: DateOnly }

export function latestPatientDates(
  messages: Pick<SupportCaseMessage, 'outcome' | 'sentAt'>[],
  order: PatientDates,
  since: Date | null
): PatientDates | null {
  const day = (value: unknown) => (typeof value === 'string' ? parseDateOnly(value) : null)
  for (const message of messages.toReversed()) {
    if (since && message.sentAt < since) return null
    const extracted = storedOutcome(message.outcome)?.extracted
    const first = day(extracted?.firstDay)
    const last = day(extracted?.lastDay)
    if (!first && !last) continue
    const dates = { firstDay: first ?? order.firstDay, lastDay: last ?? order.lastDay }
    return dates.lastDay < dates.firstDay ? null : dates
  }
  return null
}
