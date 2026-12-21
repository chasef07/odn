import { db } from './pool'
import { and, likeStartsWith, sql, type Sql } from './sql'
import { select } from './table'
import { noteVerifications, submissions } from './tables'
import { patientIdentityWhere, type PatientIdentity } from './submissions'
import { NoteVerificationStatus, type NoteVerification, type Submission } from './types'

export type EmailAgentSubmission = Pick<
  Submission,
  | 'id'
  | 'email'
  | 'status'
  | 'maybeReason'
  | 'maybeApprovedDays'
  | 'maybeEmailSentAt'
  | 'firstDayOff'
  | 'lastDayOff'
  | 'denialReason'
  | 'createdAt'
  | 'state'
  | 'notePurpose'
  | 'stripeRefundId'
  | 'patientFirstName'
>

export type ActiveNoteVerification = Pick<
  NoteVerification,
  'id' | 'medicalRecordNumber' | 'verificationSlug' | 'issueDate'
>

const MAX_MATCHES = 5

const submissionColumns = select(submissions, [
  'id',
  'email',
  'status',
  'maybeReason',
  'maybeApprovedDays',
  'maybeEmailSentAt',
  'firstDayOff',
  'lastDayOff',
  'denialReason',
  'createdAt',
  'state',
  'notePurpose',
  'stripeRefundId',
  'patientFirstName',
])

function sameEmail(email: string): Sql {
  return sql`lower(email) = lower(${email})`
}

async function findSubmissionsWhere(where: Sql): Promise<EmailAgentSubmission[]> {
  return db.rows(
    sql`SELECT ${submissionColumns} FROM submissions WHERE ${where} ORDER BY created_at DESC LIMIT ${MAX_MATCHES}`
  )
}

export async function findEmailAgentSubmissionsByReference(
  email: string,
  reference: string
): Promise<EmailAgentSubmission[]> {
  return findSubmissionsWhere(
    and(sameEmail(email), sql`id LIKE ${likeStartsWith(reference.toLowerCase())}`)
  )
}

export async function findEmailAgentSubmissionsByEmail(
  email: string
): Promise<EmailAgentSubmission[]> {
  return findSubmissionsWhere(sameEmail(email))
}

export async function findEmailAgentSubmissionsByIdentity(
  identity: PatientIdentity
): Promise<EmailAgentSubmission[]> {
  return findSubmissionsWhere(patientIdentityWhere(identity))
}

export async function findActiveNoteVerification(
  submissionId: string
): Promise<ActiveNoteVerification | null> {
  return db.one(
    sql`SELECT ${select(noteVerifications, ['id', 'medicalRecordNumber', 'verificationSlug', 'issueDate'])} FROM note_verifications
    WHERE submission_id = ${submissionId}
      AND status = ${NoteVerificationStatus.ACTIVE}
      AND revoked_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1`
  )
}
