import { db } from './pool'
import { sql } from './sql'
import { insert, select, set } from './table'
import { emailAgentPause } from './tables'
import type { EmailAgentPause } from './types'

export type AgentPause = Pick<EmailAgentPause, 'paused' | 'setBy' | 'setAt'>

export async function agentPause(): Promise<AgentPause | null> {
  return db.one(
    sql`SELECT ${select(emailAgentPause, ['paused', 'setBy', 'setAt'])} FROM email_agent_pause`
  )
}

export async function setAgentPause(
  paused: boolean,
  input: { by: string; at: Date }
): Promise<AgentPause> {
  const choice = { paused, setBy: input.by, setAt: input.at }
  const [row] = await db.rows(
    sql`${insert(emailAgentPause, { id: true, ...choice })} ON CONFLICT (id) DO UPDATE SET ${set(emailAgentPause, choice)} RETURNING ${select(emailAgentPause, ['paused', 'setBy', 'setAt'])}`
  )
  return row
}
