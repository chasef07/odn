import type { MaybeApprovedDays, MaybeReason } from '@/lib/maybe-reasons'
import type { SubmissionStatus } from '@/db/types'

export const PLAYGROUND_PAYMENT_PREFIX = 'pi_playground_'
export const STRANGER_EMAIL = 'stranger.playground@example.com'

export type PatientFixture = {
  label: string
  email: string
  firstName: string
  lastName: string
  dateOfBirth: string
  status: SubmissionStatus
  lastSystemEmail: 'maybe' | 'approval' | 'denial' | 'payment'
  copies?: number
  deniedBefore?: boolean
  maybeReason?: MaybeReason
  maybeApprovedDays?: MaybeApprovedDays
}

export const PLAYGROUND_PATIENTS = {
  approved: {
    label: 'APPROVED with an active note',
    email: 'approved.playground@example.com',
    firstName: 'Fake',
    lastName: 'Approved',
    dateOfBirth: '1990-01-15',
    status: 'APPROVED',
    lastSystemEmail: 'approval',
  },
  pending: {
    label: 'PENDING_REVIEW',
    email: 'pending.playground@example.com',
    firstName: 'Fake',
    lastName: 'Pending',
    dateOfBirth: '1988-06-02',
    status: 'PENDING_REVIEW',
    lastSystemEmail: 'payment',
  },
  maybe: {
    label: 'MAYBE with a question',
    email: 'maybe.playground@example.com',
    firstName: 'Fake',
    lastName: 'Maybe',
    dateOfBirth: '1993-09-30',
    status: 'MAYBE',
    lastSystemEmail: 'maybe',
  },
  maybeVisit: {
    label: 'MAYBE asking why a doctor visit needs more than 1 day',
    email: 'maybe.visit.playground@example.com',
    firstName: 'Fake',
    lastName: 'Visit',
    dateOfBirth: '1991-02-14',
    status: 'MAYBE',
    lastSystemEmail: 'maybe',
    maybeReason: 'APPOINTMENTS_MORE_THAN_1_DAY',
  },
  maybeOneDay: {
    label: 'MAYBE allowed 1 day, asking which day',
    email: 'maybe.oneday.playground@example.com',
    firstName: 'Fake',
    lastName: 'Oneday',
    dateOfBirth: '1987-07-21',
    status: 'MAYBE',
    lastSystemEmail: 'maybe',
    maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
    maybeApprovedDays: 1,
  },
  maybeReviewing: {
    label: 'MAYBE told the doctor needs more time (not a question)',
    email: 'maybe.reviewing.playground@example.com',
    firstName: 'Fake',
    lastName: 'Reviewing',
    dateOfBirth: '1994-12-03',
    status: 'MAYBE',
    lastSystemEmail: 'maybe',
    maybeReason: 'OTHER_REVIEW',
  },
  denied: {
    label: 'DENIED with a reason',
    email: 'denied.playground@example.com',
    firstName: 'Fake',
    lastName: 'Denied',
    dateOfBirth: '1985-03-12',
    status: 'DENIED',
    lastSystemEmail: 'denial',
  },
  under18: {
    label: 'Under-18 candidate: APPROVED adult note, real DOB makes them a minor',
    email: 'teen.playground@example.com',
    firstName: 'Fake',
    lastName: 'Teen',
    dateOfBirth: '2000-04-20',
    status: 'APPROVED',
    lastSystemEmail: 'approval',
  },
  secondTry: {
    label: 'APPROVED on a second request, after a DENIED one',
    email: 'secondtry.playground@example.com',
    firstName: 'Fake',
    lastName: 'Secondtry',
    dateOfBirth: '1990-08-17',
    status: 'APPROVED',
    lastSystemEmail: 'approval',
    deniedBefore: true,
  },
  duplicate: {
    label: 'Two PENDING_REVIEW requests from one address',
    email: 'duplicate.playground@example.com',
    firstName: 'Fake',
    lastName: 'Duplicate',
    dateOfBirth: '1992-11-08',
    status: 'PENDING_REVIEW',
    lastSystemEmail: 'payment',
    copies: 2,
  },
} as const satisfies Record<string, PatientFixture>

export function isPlaygroundSender(from: string): boolean {
  const address = (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()
  return (
    address === STRANGER_EMAIL ||
    Object.values(PLAYGROUND_PATIENTS).some((patient) => patient.email === address)
  )
}

export type PlaygroundPatientKey = keyof typeof PLAYGROUND_PATIENTS
export const PLAYGROUND_PATIENT_KEYS = Object.keys(PLAYGROUND_PATIENTS) as PlaygroundPatientKey[]

export const PLAYGROUND_MAYBE_REASON = 'PARENT_CHILD_NOTE_CLARIFICATION'
export const PLAYGROUND_DENIAL = { reason: 'Legal', note: null } as const
