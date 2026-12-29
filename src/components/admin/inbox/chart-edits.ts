import type { InlineNoteEdits } from '@/app/admin/changes/actions'
import type { ChangeRequest, Submission } from '@/db/types'
import { dateOnlyFromUtcDate, parseDateOnly, todayET } from '@/lib/dates'
import { isNoteIssue } from '@/lib/email-agent/decisions'
import type { PatientDates } from './patient-dates'

export type ChartEdits = Required<InlineNoteEdits>

export function savedChart(order: Submission): ChartEdits {
  return {
    firstDayOff: dateOnlyFromUtcDate(order.firstDayOff),
    lastDayOff: dateOnlyFromUtcDate(order.lastDayOff),
    evaluationDate: todayET(),
    diagnosis: order.approvalDiagnosis ?? '',
    withRestrictions: Boolean(order.approvalWithRestrictions),
    amazonFormCondition: order.amazonFormCondition ?? '',
    symptoms: Array.isArray(order.symptoms)
      ? order.symptoms.filter((item): item is string => typeof item === 'string')
      : [],
    otherSymptomText: order.otherSymptomText ?? '',
    additionalInformation: order.additionalInformation ?? '',
    patientFirstName: order.patientFirstName,
    patientLastName: order.patientLastName,
    notePurpose: order.notePurpose,
    otherNotePurpose: order.otherNotePurpose ?? '',
    absenceReason: order.absenceReason,
    otherAbsenceReason: order.otherAbsenceReason ?? '',
    email: order.email,
    patientDateOfBirth: dateOnlyFromUtcDate(order.patientDateOfBirth),
  }
}

function proposedIn(request: ChangeRequest): Partial<ChartEdits> {
  const proposed =
    typeof request.proposed === 'object' &&
    request.proposed !== null &&
    !Array.isArray(request.proposed)
      ? request.proposed
      : {}
  const day = (value: unknown) => (typeof value === 'string' ? parseDateOnly(value) : null)
  const firstDayOff = day(proposed.firstDay)
  const lastDayOff = day(proposed.lastDay)
  const diagnosis = typeof proposed.diagnosis === 'string' ? proposed.diagnosis.trim() : ''
  return {
    ...(firstDayOff && { firstDayOff }),
    ...(lastDayOff && { lastDayOff }),
    ...(diagnosis && { diagnosis }),
  }
}

export function requestedChart(
  saved: ChartEdits,
  requests: ChangeRequest[],
  answered: PatientDates | null
): ChartEdits {
  const asked = requests
    .filter((request) => isNoteIssue(request.kind))
    .map((request) => ({
      ...proposedIn(request),
      ...(request.kind === 'MAYBE_REPLY' && answered
        ? { firstDayOff: answered.firstDay, lastDayOff: answered.lastDay }
        : {}),
    }))
  return Object.assign({}, saved, ...asked)
}

export function carryEdits(typed: ChartEdits, before: ChartEdits, after: ChartEdits): ChartEdits {
  const kept = Object.entries(typed).filter(
    ([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field as keyof ChartEdits])
  )
  return { ...after, ...Object.fromEntries(kept) }
}
