import { db } from './pool'
import { sql } from './sql'
import { insert, select, set } from './table'
import { gmailSync, supportEmailMessages } from './tables'
import type { SupportEmailMessage } from './types'

export type NewSupportEmail = Omit<SupportEmailMessage, 'id' | 'createdAt'>

export async function findGmailHistoryId(mailbox: string): Promise<string | null> {
  const row = await db.one(
    sql`SELECT ${select(gmailSync, ['lastHistoryId'])} FROM gmail_sync WHERE mailbox = ${mailbox}`
  )
  return row?.lastHistoryId ?? null
}

export async function saveGmailHistoryId(mailbox: string, historyId: string): Promise<boolean> {
  const saved = await db.affected(
    sql`${insert(gmailSync, { mailbox, lastHistoryId: historyId })} ON CONFLICT (mailbox) DO UPDATE SET ${set(gmailSync, { lastHistoryId: historyId })} WHERE gmail_sync.last_history_id::numeric < EXCLUDED.last_history_id::numeric`
  )
  return saved === 1
}

export async function storeSupportEmail(email: NewSupportEmail): Promise<boolean> {
  const inserted = await db.affected(
    sql`${insert(supportEmailMessages, email)} ON CONFLICT (gmail_message_id) DO NOTHING`
  )
  return inserted === 1
}
