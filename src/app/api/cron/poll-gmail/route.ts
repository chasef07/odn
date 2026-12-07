import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { findGmailHistoryId, saveGmailHistoryId, storeSupportEmail } from '@/db/support-email'
import { noiseReason, type NoiseReason } from '@/lib/email-noise'
import { env, gmailPollMailbox, type GmailMailbox } from '@/lib/env'
import { gmailClient } from '@/lib/gmail'

export const maxDuration = 60

type PollResult = {
  historyId: string
  started: boolean
  gap: { from: string; to: string } | null
  stored: number
  duplicates: number
  gone: number
  skipped: Partial<Record<NoiseReason, number>>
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

async function pollMailbox(account: GmailMailbox): Promise<PollResult> {
  const gmail = gmailClient(account)
  const result: PollResult = {
    historyId: '',
    started: false,
    gap: null,
    stored: 0,
    duplicates: 0,
    gone: 0,
    skipped: {},
  }

  const lastHistoryId = await findGmailHistoryId(account.mailbox)
  if (lastHistoryId === null) {
    result.historyId = await gmail.currentHistoryId()
    result.started = true
    await saveGmailHistoryId(account.mailbox, result.historyId)
    return result
  }

  const history = await gmail.listHistorySince(lastHistoryId)
  if (history.expired) {
    result.historyId = await gmail.currentHistoryId()
    result.gap = { from: lastHistoryId, to: result.historyId }
    console.error(
      `Gmail history ${lastHistoryId} of ${account.mailbox} is too old; emails between history ${lastHistoryId} and ${result.historyId} were not read`
    )
    await saveGmailHistoryId(account.mailbox, result.historyId)
    return result
  }

  for (const id of history.messageIds) {
    const email = await gmail.getMessage(id)
    if (!email) {
      result.gone += 1
      continue
    }
    const reason = noiseReason(email)
    if (reason) {
      result.skipped[reason] = (result.skipped[reason] ?? 0) + 1
      continue
    }
    const inserted = await storeSupportEmail({
      gmailMessageId: email.id,
      gmailThreadId: email.threadId,
      fromAddress: email.fromAddress,
      toAddress: email.toAddress,
      subject: email.subject,
      bodyText: email.bodyText,
      receivedAt: email.receivedAt,
    })
    if (inserted) result.stored += 1
    else result.duplicates += 1
  }

  result.historyId = history.historyId
  await saveGmailHistoryId(account.mailbox, history.historyId)
  return result
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const account = gmailPollMailbox()
    if (!account) return NextResponse.json({ success: true, enabled: false })
    const result = await pollMailbox(account)
    return NextResponse.json({ success: true, enabled: true, ...result })
  } catch (error) {
    console.error('Gmail poll failed:', error)
    return NextResponse.json({ success: false, error: 'Gmail poll failed' }, { status: 500 })
  }
}
