import { db } from './pool'
import { and, sql } from './sql'
import { insert, select, selectAll, set } from './table'
import { gmailSends } from './tables'
import { GMAIL_SEND_STATUS, type GmailSend } from './types'

export type NewGmailSend = Pick<
  GmailSend,
  'sendKey' | 'caseId' | 'gmailThreadId' | 'toAddress' | 'createdAt'
>

export type SendClaim = { claimed: true; send: GmailSend } | { claimed: false; send: GmailSend }

export async function claimGmailSend(input: NewGmailSend): Promise<SendClaim> {
  const claimed = await db.one(
    sql`${insert(gmailSends, { ...input, status: GMAIL_SEND_STATUS.SENDING })} ON CONFLICT (send_key) DO UPDATE SET ${set(
      gmailSends,
      {
        status: GMAIL_SEND_STATUS.SENDING,
        toAddress: input.toAddress,
        gmailThreadId: input.gmailThreadId,
        error: null,
      }
    )} WHERE gmail_sends.status = ${GMAIL_SEND_STATUS.FAILED} RETURNING ${selectAll(gmailSends)}`
  )
  if (claimed) return { claimed: true, send: claimed }
  const existing = await db.one(
    sql`SELECT ${selectAll(gmailSends)} FROM gmail_sends WHERE send_key = ${input.sendKey}`
  )
  if (!existing) throw new Error(`Gmail send ${input.sendKey} was neither claimed nor found`)
  return { claimed: false, send: existing }
}

export async function markGmailSent(
  sendKey: string,
  sent: { gmailMessageId: string; at: Date }
): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE gmail_sends SET ${set(gmailSends, {
      status: GMAIL_SEND_STATUS.SENT,
      gmailMessageId: sent.gmailMessageId,
      sentAt: sent.at,
    })} WHERE ${and(sql`send_key = ${sendKey}`, sql`status = ${GMAIL_SEND_STATUS.SENDING}`)}`
  )
  return updated === 1
}

export async function markGmailSendFailed(sendKey: string, error: string): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE gmail_sends SET ${set(gmailSends, {
      status: GMAIL_SEND_STATUS.FAILED,
      error,
    })} WHERE ${and(sql`send_key = ${sendKey}`, sql`status = ${GMAIL_SEND_STATUS.SENDING}`)}`
  )
  return updated === 1
}

export async function noteGmailSendError(sendKey: string, error: string): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE gmail_sends SET ${set(gmailSends, { error })} WHERE send_key = ${sendKey}`
  )
  return updated === 1
}

export async function linkGmailSendMessage(
  sendKey: string,
  caseMessageId: string
): Promise<boolean> {
  const updated = await db.affected(
    sql`UPDATE gmail_sends SET ${set(gmailSends, { caseMessageId })} WHERE ${and(
      sql`send_key = ${sendKey}`,
      sql`status = ${GMAIL_SEND_STATUS.SENT}`
    )}`
  )
  return updated === 1
}

export async function isAppGmailSend(gmailMessageId: string): Promise<boolean> {
  const row = await db.one(
    sql`SELECT ${select(gmailSends, ['id'])} FROM gmail_sends WHERE gmail_message_id = ${gmailMessageId}`
  )
  return row !== null
}

export async function listCaseGmailSends(caseId: string): Promise<GmailSend[]> {
  return db.rows(
    sql`SELECT ${selectAll(gmailSends)} FROM gmail_sends WHERE case_id = ${caseId} ORDER BY created_at, send_key`
  )
}
