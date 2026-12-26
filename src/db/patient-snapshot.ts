import { db } from './pool'
import { and, array, sql } from './sql'
import { select } from './table'
import { changeRequests, submissions, supportCaseMessages, supportCases } from './tables'
import {
  CHANGE_REQUEST_STATUS,
  PASSED_TO_TEAM,
  SUPPORT_CASE_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  type ChangeRequest,
  type Submission,
  type SupportCase,
  type SupportCaseMessage,
} from './types'

export const SNAPSHOT_ORDERS = 5
export const SNAPSHOT_CASES = 5
export const SNAPSHOT_REPLIES = 6

const OPEN_REQUEST_STATUSES = [CHANGE_REQUEST_STATUS.PENDING, CHANGE_REQUEST_STATUS.NEEDS_INFO]

const ORDER_COLUMNS = [
  'id',
  'email',
  'status',
  'createdAt',
  'notePurpose',
  'state',
  'firstDayOff',
  'lastDayOff',
  'reviewedAt',
  'maybeReason',
  'maybeApprovedDays',
  'maybeEmailSentAt',
  'approvalEmailSentAt',
  'denialReason',
  'denialEmailSentAt',
  'refundedAt',
] as const satisfies readonly (keyof Submission)[]

export type SnapshotOrder = Pick<Submission, (typeof ORDER_COLUMNS)[number]>

export type SnapshotRequest = Pick<
  ChangeRequest,
  'caseId' | 'submissionId' | 'kind' | 'status' | 'summary' | 'createdAt'
>

export type SnapshotReply = Pick<SupportCaseMessage, 'caseId' | 'from' | 'subject' | 'sentAt'>

export type SnapshotCase = Pick<SupportCase, 'id' | 'status' | 'createdAt'> & {
  openRequests: SnapshotRequest[]
  lastReplies: SnapshotReply[]
}

export type PatientSnapshot = {
  email: string
  orders: SnapshotOrder[]
  openCases: SnapshotCase[]
}

export async function loadPatientSnapshot(email: string): Promise<PatientSnapshot> {
  const orders: SnapshotOrder[] = await db.rows(
    sql`SELECT ${select(submissions, ORDER_COLUMNS)} FROM submissions WHERE lower(email) = lower(${email}) ORDER BY created_at DESC LIMIT ${SNAPSHOT_ORDERS}`
  )
  const cases: Pick<SupportCase, 'id' | 'status' | 'createdAt'>[] = await db.rows(
    sql`SELECT ${select(supportCases, ['id', 'status', 'createdAt'])} FROM support_cases WHERE ${and(sql`lower(patient_email) = lower(${email})`, sql`status <> ${SUPPORT_CASE_STATUS.CLOSED}`)} ORDER BY created_at DESC LIMIT ${SNAPSHOT_CASES}`
  )
  if (cases.length === 0) return { email, orders, openCases: [] }
  const ids = array(cases.map((found) => found.id))
  const open: SnapshotRequest[] = await db.rows(
    sql`SELECT ${select(changeRequests, ['caseId', 'submissionId', 'kind', 'status', 'summary', 'createdAt'])} FROM change_requests WHERE ${and(sql`case_id = ANY(${ids})`, sql`status = ANY(${array(OPEN_REQUEST_STATUSES)})`)} ORDER BY created_at`
  )
  const replies: SnapshotReply[] = await db.rows(
    sql`SELECT ${select(supportCaseMessages, ['caseId', 'from', 'subject', 'sentAt'])} FROM support_case_messages WHERE ${and(sql`case_id = ANY(${ids})`, sql`direction = ${SUPPORT_MESSAGE_DIRECTION.OUTBOUND}`, sql`template_id IS DISTINCT FROM ${PASSED_TO_TEAM}`)} ORDER BY sent_at DESC LIMIT ${SNAPSHOT_REPLIES}`
  )
  return {
    email,
    orders,
    openCases: cases.map((found) => ({
      ...found,
      openRequests: open.filter((request) => request.caseId === found.id),
      lastReplies: replies.filter((message) => message.caseId === found.id),
    })),
  }
}
