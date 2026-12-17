import { db } from './pool'
import { sql } from './sql'
import { insert, selectAll } from './table'
import { agentReplyFlags } from './tables'
import type { AgentReplyFlag } from './types'

export type NewAgentReplyFlag = Omit<AgentReplyFlag, 'id' | 'createdAt'> & { at: Date }

export async function addAgentReplyFlag(flag: NewAgentReplyFlag): Promise<AgentReplyFlag> {
  const { at, ...fields } = flag
  const [row] = await db.rows(
    sql`${insert(agentReplyFlags, { ...fields, createdAt: at })} RETURNING ${selectAll(agentReplyFlags)}`
  )
  return row
}

export async function listAgentReplyFlags(limit: number): Promise<AgentReplyFlag[]> {
  return db.rows(
    sql`SELECT ${selectAll(agentReplyFlags)} FROM agent_reply_flags ORDER BY created_at DESC LIMIT ${limit}`
  )
}

export async function listCaseReplyFlags(caseId: string): Promise<AgentReplyFlag[]> {
  return db.rows(
    sql`SELECT ${selectAll(agentReplyFlags)} FROM agent_reply_flags WHERE case_id = ${caseId} ORDER BY created_at`
  )
}
