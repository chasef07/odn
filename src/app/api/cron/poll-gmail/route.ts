import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import {
  clearGmailAgentSince,
  findGmailHistoryId,
  markGmailAgentSince,
  saveGmailHistoryId,
} from '@/db/support-email'
import { judgeSameRequest, syncClosedRequests, type SyncSummary } from '@/lib/close-sync'
import { deliverApprovalEmail } from '@/lib/email'
import { liveDeps } from '@/lib/email-agent/pipeline'
import {
  importPendingEmails,
  storeGmailEmail,
  type ImportSummary,
} from '@/lib/email-agent/gmail/import'
import { sendDueReminders } from '@/lib/patient-reminders'
import { env, gmailAgentMailbox, gmailPollMailbox } from '@/lib/env'
import { gmailClient, type GmailClient } from '@/lib/gmail'

export const maxDuration = 60

type PollResult = {
  historyId: string
  agentSince: string | null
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

async function agentClock(mailbox: string, agent: boolean, at: Date): Promise<Date | null> {
  if (agent) return markGmailAgentSince(mailbox, at)
  await clearGmailAgentSince(mailbox)
  return null
}

async function pollMailbox(
  gmail: GmailClient,
  mailbox: string,
  agent: boolean,
  at: Date
): Promise<PollResult> {
  const result: PollResult = {
    historyId: '',
    agentSince: null,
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
    result.agentSince = (await agentClock(mailbox, agent, at))?.toISOString() ?? null
    return result
  }

  const agentSince = await agentClock(mailbox, agent, at)
  result.agentSince = agentSince?.toISOString() ?? null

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
    const importing = agentSince !== null && email.receivedAt.getTime() >= agentSince.getTime()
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
    const now = () => new Date()
    const result = await pollMailbox(gmail, account.mailbox, agent, now())
    const mail = agent ? { gmail, mailbox: account.mailbox, now } : null
    let imported: ImportSummary | null = null
    let closeSync: SyncSummary | null = null
    if (mail) {
      imported = await importPendingEmails({
        gmail,
        mailbox: account.mailbox,
        mail,
        workflow: liveDeps({ sendPatientEmail: deliverApprovalEmail }),
        now,
      })
      closeSync = await syncClosedRequests({ now, judge: judgeSameRequest })
    }
    const reminders = await sendDueReminders({ mail, now })
    return NextResponse.json({
      success: true,
      enabled: true,
      agent,
      ...result,
      imported,
      closeSync,
      reminders,
    })
  } catch (error) {
    console.error('Gmail poll failed:', error)
    return NextResponse.json({ success: false, error: 'Gmail poll failed' }, { status: 500 })
  }
}
