import { db } from './pool'
import { and, raw, sql } from './sql'
import { insert, select, selectAll, set } from './table'
import { gmailSync, supportCases, supportEmailMessages } from './tables'
import {
  SUPPORT_CASE_CHANNEL,
  SUPPORT_CASE_STATUS,
  SUPPORT_EMAIL_STATUS,
  type SupportEmailMessage,
} from './types'

const SKIP_LOCKED = raw('FOR UPDATE SKIP LOCKED')

export type NewSupportEmail = Pick<
  SupportEmailMessage,
  | 'gmailMessageId'
  | 'gmailThreadId'
  | 'kind'
  | 'fromAddress'
  | 'fromHeader'
  | 'toAddress'
  | 'subject'
  | 'bodyText'
  | 'rfcMessageId'
  | 'referencesHeader'
  | 'replyTo'
  | 'dmarc'
  | 'receivedAt'
> & { status: typeof SUPPORT_EMAIL_STATUS.PENDING | typeof SUPPORT_EMAIL_STATUS.SKIPPED }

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

export async function markGmailAgentSince(mailbox: string, at: Date): Promise<Date | null> {
  const row = await db.one(
    sql`UPDATE gmail_sync SET ${set(gmailSync, { agentSince: sql`COALESCE(agent_since, ${at})` })} WHERE mailbox = ${mailbox} RETURNING ${select(gmailSync, ['agentSince'])}`
  )
  return row?.agentSince ?? null
}

export async function clearGmailAgentSince(mailbox: string): Promise<void> {
  await db.affected(
    sql`UPDATE gmail_sync SET ${set(gmailSync, { agentSince: null })} WHERE mailbox = ${mailbox}`
  )
}

export async function storeSupportEmail(email: NewSupportEmail): Promise<boolean> {
  const inserted = await db.affected(
    sql`${insert(supportEmailMessages, email)} ON CONFLICT (gmail_message_id) DO NOTHING`
  )
  return inserted === 1
}

export async function claimPendingEmails(limit: number, at: Date): Promise<SupportEmailMessage[]> {
  const rows = await db.rows(
    sql`UPDATE support_email_messages SET ${set(supportEmailMessages, {
      status: SUPPORT_EMAIL_STATUS.CLAIMED,
      claimedAt: at,
      attempts: sql`attempts + 1`,
    })} WHERE id IN (SELECT id FROM support_email_messages WHERE status = ${SUPPORT_EMAIL_STATUS.PENDING} ORDER BY received_at, gmail_message_id ${SKIP_LOCKED} LIMIT ${limit}) RETURNING ${selectAll(supportEmailMessages)}`
  )
  return rows.sort(
    (a, b) =>
      a.receivedAt.getTime() - b.receivedAt.getTime() ||
      a.gmailMessageId.localeCompare(b.gmailMessageId)
  )
}

export async function listStaleClaims(claimedBefore: Date): Promise<SupportEmailMessage[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportEmailMessages)} FROM support_email_messages WHERE ${and(
      sql`status = ${SUPPORT_EMAIL_STATUS.CLAIMED}`,
      sql`claimed_at < ${claimedBefore}`
    )}`
  )
}

export type FinishedEmail = {
  status:
    | typeof SUPPORT_EMAIL_STATUS.IMPORTED
    | typeof SUPPORT_EMAIL_STATUS.PARKED
    | typeof SUPPORT_EMAIL_STATUS.SKIPPED
  caseId: string | null
  caseMessageId: string | null
  lastError: string | null
}

export async function finishClaimedEmail(id: string, finished: FinishedEmail): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE support_email_messages SET ${set(supportEmailMessages, finished)} WHERE ${and(
      sql`id = ${id}`,
      sql`status = ${SUPPORT_EMAIL_STATUS.CLAIMED}`
    )}`
  )
  return updated === 1
}

export async function releaseClaimedEmail(id: string, lastError: string): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE support_email_messages SET ${set(supportEmailMessages, {
      status: SUPPORT_EMAIL_STATUS.PENDING,
      claimedAt: null,
      lastError,
    })} WHERE ${and(sql`id = ${id}`, sql`status = ${SUPPORT_EMAIL_STATUS.CLAIMED}`)}`
  )
  return updated === 1
}

export async function findThreadCaseId(gmailThreadId: string): Promise<string | null> {
  const row = await db.one(
    sql`SELECT ${select(supportEmailMessages, ['caseId'])} FROM support_email_messages WHERE ${and(
      sql`gmail_thread_id = ${gmailThreadId}`,
      sql`case_id IS NOT NULL`
    )} ORDER BY received_at DESC LIMIT 1`
  )
  return row?.caseId ?? null
}

export async function findSenderThreadCaseId(
  gmailThreadId: string,
  patientEmail: string
): Promise<string | null> {
  const row = await db.one(
    sql`SELECT ${select(supportCases, ['id'])} FROM support_cases WHERE ${and(
      sql`patient_email = ${patientEmail}`,
      sql`id IN (SELECT case_id FROM support_email_messages WHERE gmail_thread_id = ${gmailThreadId})`
    )} ORDER BY (status = ${SUPPORT_CASE_STATUS.CLOSED}), updated_at DESC LIMIT 1`
  )
  return row?.id ?? null
}

export async function teamWroteAfter(
  gmailThreadId: string,
  patientEmail: string,
  receivedAt: Date
): Promise<boolean> {
  const row = await db.one(
    sql`SELECT ${select(supportEmailMessages, ['id'])} FROM support_email_messages WHERE ${and(
      sql`gmail_thread_id = ${gmailThreadId}`,
      sql`kind = ${'TEAM'}`,
      sql`strpos(lower(to_address), lower(${patientEmail})) > 0`,
      sql`received_at > ${receivedAt}`
    )} LIMIT 1`
  )
  return row !== null
}

export async function findOpenEmailCaseId(patientEmail: string): Promise<string | null> {
  const row = await db.one(
    sql`SELECT ${select(supportCases, ['id'])} FROM support_cases WHERE ${and(
      sql`patient_email = ${patientEmail}`,
      sql`channel = ${SUPPORT_CASE_CHANNEL.EMAIL}`,
      sql`status <> ${SUPPORT_CASE_STATUS.CLOSED}`
    )} ORDER BY updated_at DESC LIMIT 1`
  )
  return row?.id ?? null
}

export type CaseThread = Pick<
  SupportEmailMessage,
  'gmailThreadId' | 'rfcMessageId' | 'referencesHeader' | 'subject'
>

export async function findCaseThread(caseId: string): Promise<CaseThread | null> {
  return db.one(
    sql`SELECT ${select(supportEmailMessages, ['gmailThreadId', 'rfcMessageId', 'referencesHeader', 'subject'])} FROM support_email_messages WHERE case_id = ${caseId} ORDER BY received_at DESC LIMIT 1`
  )
}

export async function findSupportEmail(
  gmailMessageId: string
): Promise<SupportEmailMessage | null> {
  return db.one(
    sql`SELECT ${selectAll(supportEmailMessages)} FROM support_email_messages WHERE gmail_message_id = ${gmailMessageId}`
  )
}

export async function linkClaimedEmail(
  id: string,
  link: { caseId: string; caseMessageId: string }
): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE support_email_messages SET ${set(supportEmailMessages, link)} WHERE ${and(
      sql`id = ${id}`,
      sql`status = ${SUPPORT_EMAIL_STATUS.CLAIMED}`
    )}`
  )
  return updated === 1
}
