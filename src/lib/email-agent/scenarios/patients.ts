import { permit, transition } from '@/db/submission-lifecycle'
import {
  deleteSubmissionById,
  findSubmissionIdForPaymentIntent,
  insertSubmission,
  recordMaybeEmailSent,
} from '@/db/submissions'
import { SubmissionStatus, type Submission } from '@/db/types'
import {
  addDays,
  now,
  parseDateOnly,
  todayET,
  utcDateFromDateOnly,
  type DateOnly,
  type Instant,
} from '@/lib/dates'
import { createNoteVerification } from '@/lib/note-verification'
import {
  PLAYGROUND_DENIAL,
  PLAYGROUND_MAYBE_REASON,
  PLAYGROUND_PATIENTS,
  PLAYGROUND_PATIENT_KEYS,
  PLAYGROUND_PAYMENT_PREFIX,
  type PatientFixture,
  type PlaygroundPatientKey,
} from './fixtures'

export type SeededPatient = {
  key: PlaygroundPatientKey
  submissionId: string
  email: string
  status: SubmissionStatus
}

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`${value} is not a date`)
  return parsed
}

export async function seedPlaygroundPatients(adminId: string): Promise<SeededPatient[]> {
  const seeded: SeededPatient[] = []
  for (const key of PLAYGROUND_PATIENT_KEYS) {
    const fixture = PLAYGROUND_PATIENTS[key]
    const copies = 'copies' in fixture ? fixture.copies : 1
    const review = { adminId, at: now() }
    for (let copy = 2; copy <= copies; copy++) {
      await seedOne(key, `${PLAYGROUND_PAYMENT_PREFIX}${key}_${copy}`, review)
    }
    if ('deniedBefore' in fixture) {
      await seedOne(key, `${PLAYGROUND_PAYMENT_PREFIX}${key}_denied`, review, 'DENIED')
    }
    const submission = await seedOne(key, `${PLAYGROUND_PAYMENT_PREFIX}${key}`, review)
    seeded.push({
      key,
      submissionId: submission.id,
      email: submission.email,
      status: submission.status,
    })
  }
  return seeded
}

async function seedOne(
  key: PlaygroundPatientKey,
  paymentIntent: string,
  review: { adminId: string; at: Instant },
  status: SubmissionStatus = PLAYGROUND_PATIENTS[key].status
): Promise<Submission> {
  const fixture: PatientFixture = PLAYGROUND_PATIENTS[key]
  const previous = await findSubmissionIdForPaymentIntent(paymentIntent)
  if (previous) await deleteSubmissionById(previous.id)

  const today = todayET(review.at)
  const { submission } = await insertSubmission({
    stripePaymentIntentId: paymentIntent,
    state: 'CA',
    recipient: 'myself',
    patientFirstName: fixture.firstName,
    patientLastName: fixture.lastName,
    patientDateOfBirth: utcDateFromDateOnly(day(fixture.dateOfBirth)),
    email: fixture.email,
    phone: '(555) 555-0100',
    notePurpose: 'work',
    firstDayOff: utcDateFromDateOnly(addDays(today, -1)),
    lastDayOff: utcDateFromDateOnly(today),
    absenceReason: 'illness',
  })
  if (status === SubmissionStatus.PENDING_REVIEW) return submission

  if (status === SubmissionStatus.APPROVED) {
    const allowed = await permit(submission.id, 'approve')
    if (!allowed.ok) throw new Error(`Cannot approve ${key}: ${allowed.refusal.reason}`)
    const approved = await transition(allowed.value, {
      ...review,
      diagnosis: null,
      withRestrictions: false,
      amazonFormCondition: null,
    })
    if (!approved.ok) throw new Error(`Cannot approve ${key}: ${approved.refusal.reason}`)
    await createNoteVerification(approved.value, review.at)
    return approved.value
  }

  if (status === SubmissionStatus.MAYBE) {
    const allowed = await permit(submission.id, 'maybe')
    if (!allowed.ok) throw new Error(`Cannot maybe ${key}: ${allowed.refusal.reason}`)
    const maybe = await transition(allowed.value, {
      ...review,
      reason: fixture.maybeReason ?? PLAYGROUND_MAYBE_REASON,
      internalNote: null,
      approvedDays: fixture.maybeApprovedDays ?? null,
    })
    if (!maybe.ok) throw new Error(`Cannot maybe ${key}: ${maybe.refusal.reason}`)
    await recordMaybeEmailSent(submission.id, review.at)
    return { ...maybe.value, maybeEmailSentAt: review.at }
  }

  const allowed = await permit(submission.id, 'deny')
  if (!allowed.ok) throw new Error(`Cannot deny ${key}: ${allowed.refusal.reason}`)
  const denied = await transition(allowed.value, { ...review, ...PLAYGROUND_DENIAL })
  if (!denied.ok) throw new Error(`Cannot deny ${key}: ${denied.refusal.reason}`)
  return denied.value
}
