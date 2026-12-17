import { db } from './pool'
import { sql } from './sql'
import { insert, select, set } from './table'
import { emailAgentAutoSend } from './tables'
import type { EmailAgentAutoSend } from './types'

export type AutoSendOverride = Pick<EmailAgentAutoSend, 'tag' | 'autoSend'>

export async function listAutoSendOverrides(): Promise<AutoSendOverride[]> {
  return db.rows(
    sql`SELECT ${select(emailAgentAutoSend, ['tag', 'autoSend'])} FROM email_agent_auto_send ORDER BY tag`
  )
}

export async function autoSendOverride(tag: string): Promise<boolean | null> {
  const row = await db.one(
    sql`SELECT ${select(emailAgentAutoSend, ['autoSend'])} FROM email_agent_auto_send WHERE tag = ${tag}`
  )
  return row?.autoSend ?? null
}

export async function setAutoSend(
  tag: string,
  autoSend: boolean,
  input: { by: string; at: Date }
): Promise<void> {
  const choice = { autoSend, setBy: input.by, setAt: input.at }
  await db.affected(
    sql`${insert(emailAgentAutoSend, { tag, ...choice })} ON CONFLICT (tag) DO UPDATE SET ${set(emailAgentAutoSend, choice)}`
  )
}
