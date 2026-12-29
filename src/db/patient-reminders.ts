import { db } from './pool'
import { and, array, expression, or, sql, type Sql } from './sql'
import { insert, select, set } from './table'
import { patientReminders, patientReminderStart, submissions, supportCases } from './tables'
import {
  PATIENT_REMINDER,
  SUPPORT_CASE_CHANNEL,
  SUPPORT_CASE_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  SubmissionStatus,
  type PatientReminder,
  type Submission,
  type SupportCase,
} from './types'

export async function remindersSince(at: Date): Promise<Date> {
  await db.affected(
    sql`${insert(patientReminderStart, { id: true, since: at })} ON CONFLICT (id) DO NOTHING`
  )
  const row = await db.one(
    sql`SELECT ${select(patientReminderStart, ['since'])} FROM patient_reminder_start`
  )
  if (!row) throw new Error('The reminder start time was not saved')
  return row.since
}

export type AskedBetween = { readonly from: Date; readonly to: Date; readonly id?: string }

export type MaybeQuestion = Pick<
  Submission,
  | 'id'
  | 'email'
  | 'patientFirstName'
  | 'patientLastName'
  | 'smsPhoneE164'
  | 'maybeReason'
  | 'maybeEmailSentAt'
>

export async function findMaybeQuestions(
  reasons: readonly string[],
  { from, to, id }: AskedBetween
): Promise<MaybeQuestion[]> {
  return db.rows(
    sql`SELECT ${select(submissions, ['id', 'email', 'patientFirstName', 'patientLastName', 'smsPhoneE164', 'maybeReason', 'maybeEmailSentAt'])} FROM submissions WHERE ${and(
      sql`status = ${SubmissionStatus.MAYBE}`,
      sql`stripe_refund_id IS NULL`,
      sql`maybe_reason = ANY(${array(reasons)})`,
      sql`maybe_email_sent_at >= ${from}`,
      sql`maybe_email_sent_at <= ${to}`,
      id !== undefined && sql`id = ${id}`
    )} ORDER BY maybe_email_sent_at`
  )
}

export type CaseQuestion = Pick<SupportCase, 'id' | 'patientEmail' | 'submissionId'> & {
  askedAt: Date
}

function doctorActed(unremindedReasons: readonly string[]): Sql {
  return sql`EXISTS (SELECT 1 FROM submissions s WHERE ${and(
    or(sql`s.id = c.submission_id`, sql`lower(s.email) = lower(c.patient_email)`),
    or(
      sql`s.reviewed_at > asked.sent_at`,
      and(
        sql`s.status = ${SubmissionStatus.MAYBE}`,
        sql`s.maybe_reason = ANY(${array(unremindedReasons)})`
      )
    )
  )})`
}

export async function findCaseQuestions(
  unremindedReasons: readonly string[],
  { from, to, id }: AskedBetween
): Promise<CaseQuestion[]> {
  return db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'submissionId'], { alias: 'c' })}, ${expression<Date>()('askedAt', sql`asked.sent_at`)} FROM support_cases c JOIN LATERAL (SELECT m.sent_at FROM support_case_messages m WHERE ${and(
      sql`m.case_id = c.id`,
      sql`m.direction = ${SUPPORT_MESSAGE_DIRECTION.OUTBOUND}`,
      sql`m.template_id IS DISTINCT FROM ${PATIENT_REMINDER}`
    )} ORDER BY m.sent_at DESC LIMIT 1) asked ON TRUE WHERE ${and(
      sql`c.status = ${SUPPORT_CASE_STATUS.WAITING_PATIENT}`,
      sql`c.channel = ${SUPPORT_CASE_CHANNEL.EMAIL}`,
      sql`c.drafted_at IS NULL`,
      sql`asked.sent_at >= ${from}`,
      sql`asked.sent_at <= ${to}`,
      sql`NOT ${doctorActed(unremindedReasons)}`,
      id !== undefined && sql`c.id = ${id}`
    )} ORDER BY asked.sent_at`
  )
}

export type AskedPatient = {
  readonly askedAt: Date
  readonly email: string
  readonly phone: string | null
  readonly submissionId: string | null
  readonly caseId: string | null
  readonly gmailThreadId: string | null
  readonly threadReference: string | null
}

export async function answeredSince(asked: AskedPatient): Promise<boolean> {
  const wroteEmail = sql`EXISTS (SELECT 1 FROM support_email_messages WHERE ${and(
    sql`kind = ${'PATIENT'}`,
    sql`received_at > ${asked.askedAt}`,
    or(
      sql`lower(from_address) = lower(${asked.email})`,
      sql`gmail_thread_id = ${asked.gmailThreadId}`,
      sql`strpos(references_header, ${asked.threadReference}) > 0`
    )
  )})`
  const wroteOnCase = sql`EXISTS (SELECT 1 FROM support_case_messages m JOIN support_cases c ON c.id = m.case_id WHERE ${and(
    sql`m.direction = ${SUPPORT_MESSAGE_DIRECTION.INBOUND}`,
    sql`m.sent_at > ${asked.askedAt}`,
    or(sql`c.id = ${asked.caseId}`, sql`c.submission_id = ${asked.submissionId}`)
  )})`
  const wroteText = sql`EXISTS (SELECT 1 FROM sms_messages WHERE ${and(
    sql`direction = ${'inbound'}`,
    sql`"from" = ${asked.phone}`,
    sql`received_at > ${asked.askedAt}`
  )})`
  const handled = sql`EXISTS (SELECT 1 FROM support_cases WHERE ${and(
    sql`submission_id = ${asked.submissionId}`,
    sql`closed_at > ${asked.askedAt}`
  )})`
  const row = await db.one(
    sql`SELECT ${expression<boolean>()('answered', or(wroteEmail, wroteOnCase, wroteText, handled))}`
  )
  return row?.answered === true
}

type ReminderKey = Pick<PatientReminder, 'questionId' | 'askedAt' | 'step'>

function matching({ questionId, askedAt, step }: ReminderKey): Sql {
  return and(sql`question_id = ${questionId}`, sql`asked_at = ${askedAt}`, sql`step = ${step}`)
}

export async function listReminders(
  questionId: string,
  askedAt: Date
): Promise<Pick<PatientReminder, 'step' | 'claimedAt'>[]> {
  return db.rows(
    sql`SELECT ${select(patientReminders, ['step', 'claimedAt'])} FROM patient_reminders WHERE ${and(sql`question_id = ${questionId}`, sql`asked_at = ${askedAt}`)}`
  )
}

export async function claimReminder(key: ReminderKey, at: Date): Promise<boolean> {
  const claimed = await db.affected(
    sql`${insert(patientReminders, { ...key, claimedAt: at })} ON CONFLICT (question_id, asked_at, step) DO NOTHING`
  )
  return claimed === 1
}

export async function finishReminder(
  key: ReminderKey,
  outcome: { readonly sentAt: Date } | { readonly error: string }
): Promise<void> {
  await db.affected(
    sql`UPDATE patient_reminders SET ${set(patientReminders, outcome)} WHERE ${matching(key)}`
  )
}
