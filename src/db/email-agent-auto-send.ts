import { db } from './pool'
import { sql } from './sql'
import { insert, select } from './table'
import { emailAgentAutoSend } from './tables'

export async function listAutoSendTags(): Promise<string[]> {
  const rows = await db.rows(
    sql`SELECT ${select(emailAgentAutoSend, ['tag'])} FROM email_agent_auto_send ORDER BY tag`
  )
  return rows.map((row) => row.tag)
}

export async function autoSends(tag: string): Promise<boolean> {
  const row = await db.one(
    sql`SELECT ${select(emailAgentAutoSend, ['tag'])} FROM email_agent_auto_send WHERE tag = ${tag}`
  )
  return row !== null
}

export async function setAutoSend(
  tag: string,
  on: boolean,
  input: { by: string; at: Date }
): Promise<void> {
  if (on) {
    await db.affected(
      sql`${insert(emailAgentAutoSend, { tag, enabledBy: input.by, enabledAt: input.at })} ON CONFLICT (tag) DO NOTHING`
    )
    return
  }
  await db.affected(sql`DELETE FROM email_agent_auto_send WHERE tag = ${tag}`)
}
