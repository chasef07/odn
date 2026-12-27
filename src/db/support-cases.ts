import { db } from './pool'
import { and, array, sql } from './sql'
import { insert, selectAll } from './table'
import { changeRequests, replacedDrafts, supportCaseMessages, supportCases } from './tables'
import {
  CHANGE_REQUEST_STATUS,
  SUPPORT_CASE_STATUS,
  type ChangeRequest,
  type ChangeRequestStatus,
  type ReplacedDraft,
  type SupportCase,
  type SupportCaseChannel,
  type SupportCaseMessage,
} from './types'

export type NewCaseMessage = Omit<
  SupportCaseMessage,
  'id' | 'createdAt' | 'writtenBy' | 'templateId'
> & {
  writtenBy?: string | null
  templateId?: string | null
}

export async function findSupportCase(caseId: string): Promise<SupportCase | null> {
  return db.one(sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE id = ${caseId}`)
}

export async function listCaseMessages(caseId: string): Promise<SupportCaseMessage[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportCaseMessages)} FROM support_case_messages WHERE case_id = ${caseId} ORDER BY sent_at, created_at`
  )
}

export async function addCaseMessage(message: NewCaseMessage): Promise<SupportCaseMessage> {
  const [row] = await db.rows(
    sql`${insert(supportCaseMessages, message)} RETURNING ${selectAll(supportCaseMessages)}`
  )
  return row
}

export async function listChangeRequests(status: ChangeRequestStatus): Promise<ChangeRequest[]> {
  return db.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE status = ${status} ORDER BY created_at`
  )
}

export async function listCaseChangeRequests(caseId: string): Promise<ChangeRequest[]> {
  return db.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE case_id = ${caseId} ORDER BY created_at`
  )
}

const DECIDED = [
  CHANGE_REQUEST_STATUS.APPROVED,
  CHANGE_REQUEST_STATUS.DECLINED,
  CHANGE_REQUEST_STATUS.HANDLED,
]

export async function listDecidedChangeRequests(limit: number): Promise<ChangeRequest[]> {
  return db.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE status = ANY(${array(DECIDED)}) ORDER BY decided_at DESC LIMIT ${limit}`
  )
}

export async function listReplacedDrafts(caseId: string): Promise<ReplacedDraft[]> {
  return db.rows(
    sql`SELECT ${selectAll(replacedDrafts)} FROM replaced_drafts WHERE case_id = ${caseId} ORDER BY replaced_at, drafted_at`
  )
}

export async function findChangeRequest(requestId: string): Promise<ChangeRequest | null> {
  return db.one(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE id = ${requestId}`
  )
}

const OPEN_REQUEST_STATUSES = [CHANGE_REQUEST_STATUS.PENDING, CHANGE_REQUEST_STATUS.NEEDS_INFO]

export async function listOpenChangeRequestsForSubmission(
  submissionId: string
): Promise<ChangeRequest[]> {
  return db.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE ${and(
      sql`submission_id = ${submissionId}`,
      sql`status = ANY(${array(OPEN_REQUEST_STATUSES)})`
    )} ORDER BY created_at`
  )
}

export async function listOpenCasesForSubmission(submissionId: string): Promise<SupportCase[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE ${and(
      sql`submission_id = ${submissionId}`,
      sql`status <> ${SUPPORT_CASE_STATUS.CLOSED}`
    )} ORDER BY created_at`
  )
}

export async function listEarlierCases(input: {
  patientEmail: string
  exceptCaseId: string | null
  channel: SupportCaseChannel
  since: Date
  before: Date
  limit: number
}): Promise<SupportCase[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE ${and(
      sql`patient_email = ${input.patientEmail}`,
      sql`id IS DISTINCT FROM ${input.exceptCaseId}`,
      sql`channel = ${input.channel}`,
      sql`created_at >= ${input.since}`,
      sql`created_at < ${input.before}`
    )} ORDER BY created_at DESC LIMIT ${input.limit}`
  )
}
