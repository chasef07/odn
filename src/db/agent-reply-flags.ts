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
