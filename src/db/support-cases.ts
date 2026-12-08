import { db } from './pool'
import { sql } from './sql'
import { insert, selectAll, set } from './table'
import { changeRequests, supportCaseMessages, supportCases } from './tables'
import type {
  ChangeRequest,
  ChangeRequestStatus,
  JsonValue,
  SupportCase,
  SupportCaseMessage,
} from './types'

export type NewCaseMessage = Omit<SupportCaseMessage, 'id' | 'createdAt'>

export async function findSupportCase(caseId: string): Promise<SupportCase | null> {
  return db.one(sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE id = ${caseId}`)
}

export async function listCaseMessages(caseId: string): Promise<SupportCaseMessage[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportCaseMessages)} FROM support_case_messages WHERE case_id = ${caseId} ORDER BY sent_at`
  )
}

export async function addCaseMessage(message: NewCaseMessage): Promise<SupportCaseMessage> {
  const [row] = await db.rows(
    sql`${insert(supportCaseMessages, message)} RETURNING ${selectAll(supportCaseMessages)}`
  )
  return row
}

export async function setMessageOutcome(
  messageId: string,
  outcome: JsonValue
): Promise<SupportCaseMessage | null> {
  return db.one(
    sql`UPDATE support_case_messages SET ${set(supportCaseMessages, { outcome })} WHERE id = ${messageId} RETURNING ${selectAll(supportCaseMessages)}`
  )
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
