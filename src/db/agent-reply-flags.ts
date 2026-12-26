import { db } from './pool'
import { and, array, sql } from './sql'
import { insert, select, selectAll, set } from './table'
import { agentReplyFlags, supportCases } from './tables'
import {
  ADMIN_FLAG_REASONS,
  type AdminFlagReason,
  type AgentReplyFlag,
  type SupportCase,
} from './types'

export const FLAGGED_LIMIT = 100

export type NewAgentReplyFlag = Omit<AgentReplyFlag, 'id' | 'createdAt'> & { at: Date }

export type AdminFlag = Omit<AgentReplyFlag, 'reason'> & { reason: AdminFlagReason }

export type FlaggedCase = AdminFlag & Pick<SupportCase, 'patientEmail'>

const byAdmin = sql`f.reason = ANY(${array(ADMIN_FLAG_REASONS)})`

export async function addAgentReplyFlag(flag: NewAgentReplyFlag): Promise<AgentReplyFlag> {
  const { at, ...fields } = flag
  const [row] = await db.rows(
    sql`${insert(agentReplyFlags, { ...fields, createdAt: at })} RETURNING ${selectAll(agentReplyFlags)}`
  )
  return row
}

export async function listCaseFlags(caseId: string): Promise<AdminFlag[]> {
  const rows = await db.rows(
    sql`SELECT ${selectAll(agentReplyFlags, { alias: 'f' })} FROM agent_reply_flags f WHERE ${and(sql`f.case_id = ${caseId}`, byAdmin)} ORDER BY f.created_at`
  )
  return rows as AdminFlag[]
}

export async function listFlaggedCases(): Promise<FlaggedCase[]> {
  const rows = await db.rows(
    sql`SELECT ${selectAll(agentReplyFlags, { alias: 'f' })}, ${select(supportCases, ['patientEmail'], { alias: 'c' })} FROM agent_reply_flags f JOIN support_cases c ON c.id = f.case_id WHERE ${byAdmin} ORDER BY f.created_at DESC LIMIT ${FLAGGED_LIMIT}`
  )
  return rows as FlaggedCase[]
}

export async function editOwnFlag(
  id: string,
  by: string,
  { reason, note, suggestedBody }: Pick<AdminFlag, 'reason' | 'note' | 'suggestedBody'>
): Promise<AdminFlag | null> {
  const changed = await db.one(
    sql`UPDATE agent_reply_flags SET ${set(agentReplyFlags, { reason, note, suggestedBody })} WHERE ${and(sql`id = ${id}`, sql`flagged_by = ${by}`)} RETURNING ${selectAll(agentReplyFlags)}`
  )
  return changed as AdminFlag | null
}

export async function removeOwnFlag(id: string, by: string): Promise<boolean> {
  const removed = await db.affected(
    sql`DELETE FROM agent_reply_flags WHERE ${and(sql`id = ${id}`, sql`flagged_by = ${by}`)}`
  )
  return removed > 0
}
