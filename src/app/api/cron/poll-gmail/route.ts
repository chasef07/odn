import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { findGmailHistoryId, saveGmailHistoryId } from '@/db/support-email'
import { deliverApprovalEmail } from '@/lib/email'
import { liveDeps } from '@/lib/email-agent/pipeline'
import {
  importPendingEmails,
  storeGmailEmail,
  type ImportSummary,
} from '@/lib/email-agent/gmail/import'
import { env, gmailAgentMailbox, gmailPollMailbox } from '@/lib/env'
import { gmailClient, type GmailClient } from '@/lib/gmail'

export const maxDuration = 60

type PollResult = {
  historyId: string
  started: boolean
  gap: { from: string; to: string } | null
  stored: number
  duplicates: number
  gone: number
  skipped: Record<string, number>
}

function isAuthorized(request: NextRequest): boolean {
  const authHeader = request.headers.get('authorization')
  const expectedAuth = `Bearer ${env.CRON_SECRET}`
  return (
    authHeader !== null &&
    authHeader.length === expectedAuth.length &&
    timingSafeEqual(Buffer.from(authHeader), Buffer.from(expectedAuth))
  )
}

async function pollMailbox(
  gmail: GmailClient,
  mailbox: string,
  importing: boolean
): Promise<PollResult> {
  const result: PollResult = {
    historyId: '',
    started: false,
    gap: null,
    stored: 0,
    duplicates: 0,
    gone: 0,
    skipped: {},
  }

  const lastHistoryId = await findGmailHistoryId(mailbox)
  if (lastHistoryId === null) {
    result.historyId = await gmail.currentHistoryId()
    result.started = true
    await saveGmailHistoryId(mailbox, result.historyId)
    return result
  }

  const history = await gmail.listHistorySince(lastHistoryId)
  if (history.expired) {
    result.historyId = await gmail.currentHistoryId()
    result.gap = { from: lastHistoryId, to: result.historyId }
    console.error(
      `Gmail history ${lastHistoryId} of ${mailbox} is too old; emails between history ${lastHistoryId} and ${result.historyId} were not read`
    )
    await saveGmailHistoryId(mailbox, result.historyId)
    return result
  }

  for (const id of history.messageIds) {
    const email = await gmail.getMessage(id)
    if (!email) {
      result.gone += 1
      continue
    }
    const stored = await storeGmailEmail(email, mailbox, importing)
    if (stored.stored) result.stored += 1
    else if (stored.reason === 'duplicate') result.duplicates += 1
    else result.skipped[stored.reason] = (result.skipped[stored.reason] ?? 0) + 1
  }

  result.historyId = history.historyId
  await saveGmailHistoryId(mailbox, history.historyId)
  return result
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const account = gmailPollMailbox()
    if (!account) return NextResponse.json({ success: true, enabled: false })
    const agent = gmailAgentMailbox() !== null
    const gmail = gmailClient(account)
    const result = await pollMailbox(gmail, account.mailbox, agent)
    let imported: ImportSummary | null = null
    if (agent) {
      const now = () => new Date()
      imported = await importPendingEmails({
        gmail,
        mailbox: account.mailbox,
        mail: { gmail, mailbox: account.mailbox, now },
        workflow: liveDeps({ sendPatientEmail: deliverApprovalEmail }),
        now,
      })
    }
    return NextResponse.json({ success: true, enabled: true, agent, ...result, imported })
  } catch (error) {
    console.error('Gmail poll failed:', error)
    return NextResponse.json({ success: false, error: 'Gmail poll failed' }, { status: 500 })
  }
}
