import { createHash } from 'node:crypto'
import { agentPause } from '@/db/email-agent-pause'
import {
  claimGmailSend,
  linkGmailSendMessage,
  markGmailSendFailed,
  markGmailSent,
  noteGmailSendError,
} from '@/db/gmail-sends'
import {
  describeRefusal,
  holdsDecisionReply,
  recordTeamReply,
  sendDraft,
  transitionCase,
  type SentDraft,
  type TeamReply,
} from '@/db/support-case-lifecycle'
import { addCaseMessage, findSupportCase } from '@/db/support-cases'
import { findCaseThread } from '@/db/support-email'
import { SUPPORT_CASE_STATUS, SUPPORT_MESSAGE_DIRECTION, type SupportCaseMessage } from '@/db/types'
import { gmailAgentMailbox } from '@/lib/env'
import { gmailClient, GmailSendRejected, type GmailClient } from '@/lib/gmail'
import { logger } from '@/lib/logger'
import { withSignOff } from '../templates'

export type MailDeps = { gmail: GmailClient; mailbox: string; now: () => Date }

export type SendResult = { ok: true } | { ok: false; error: string }

export const GMAIL_OFF =
  'Not sent: this case came from Gmail and Gmail sending is off (GMAIL_AGENT_ENABLED)'

export function gmailMailDeps(): MailDeps | null {
  const account = gmailAgentMailbox()
  if (!account) return null
  return { gmail: gmailClient(account), mailbox: account.mailbox, now: () => new Date() }
}

type Mail = {
  caseId: string
  sendKey: string
  fromName: string
  subject: string
  body: string
}

type Mailed =
  { ok: true; gmailMessageId: string; gmailThreadId: string } | { ok: false; error: string }

export async function mailCase(deps: MailDeps, mail: Mail): Promise<Mailed> {
  const [thread, supportCase] = await Promise.all([
    findCaseThread(mail.caseId),
    findSupportCase(mail.caseId),
  ])
  if (!thread || !supportCase) return { ok: false, error: 'Not sent: the case has no Gmail thread' }
  const claim = await claimGmailSend({
    sendKey: mail.sendKey,
    caseId: mail.caseId,
    gmailThreadId: thread.gmailThreadId,
    toAddress: supportCase.patientEmail,
    createdAt: deps.now(),
  })
  if (!claim.claimed) {
    return {
      ok: false,
      error:
        claim.send.status === 'SENT'
          ? 'Not sent again: this reply was already sent from Gmail'
          : 'Not sent: an earlier send of this reply did not finish. Check Sent in Gmail before writing again',
    }
  }
  const references = [thread.referencesHeader, thread.rfcMessageId].filter(Boolean).join(' ')
  try {
    const sent = await deps.gmail.send({
      threadId: thread.gmailThreadId,
      from: `${mail.fromName} <${deps.mailbox}>`,
      to: supportCase.patientEmail,
      subject: replySubject(mail.subject, thread.subject),
      body: mail.body,
      inReplyTo: thread.rfcMessageId,
      references: references === '' ? null : references,
      sendKey: mail.sendKey,
    })
    await markGmailSent(mail.sendKey, { gmailMessageId: sent.id, at: deps.now() })
    return { ok: true, gmailMessageId: sent.id, gmailThreadId: sent.threadId }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Gmail send ${mail.sendKey} failed:`, error)
    if (error instanceof GmailSendRejected) {
      await markGmailSendFailed(mail.sendKey, message)
      return { ok: false, error: `Not sent: Gmail refused it (${message})` }
    }
    await noteGmailSendError(mail.sendKey, message)
    return {
      ok: false,
      error: `Gmail did not confirm the send (${message}). Check Sent in Gmail before writing again`,
    }
  }
}

function replySubject(subject: string, threadSubject: string): string {
  const base = subject.trim() === '' ? threadSubject.trim() : subject.trim()
  return /^re:/i.test(base) ? base : `Re: ${base}`
}

async function recordedInstead(
  caseId: string,
  sendKey: string,
  fields: Pick<SupportCaseMessage, 'from' | 'subject' | 'body' | 'sentAt' | 'writtenBy'>
): Promise<void> {
  const message = await addCaseMessage({
    caseId,
    direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
    outcome: null,
    ...fields,
  })
  await linkGmailSendMessage(sendKey, message.id)
}

export async function mailCaseDraft(
  caseId: string,
  input: SentDraft,
  mailDeps: () => MailDeps | null = gmailMailDeps
): Promise<SendResult> {
  if (!(await findCaseThread(caseId))) return lifecycleResult(await sendDraft(caseId, input))
  const deps = mailDeps()
  if (!deps) return { ok: false, error: GMAIL_OFF }
  const live = await findSupportCase(caseId)
  if (!live) return { ok: false, error: 'Not sent: the case was not found' }
  if (live.status === SUPPORT_CASE_STATUS.CLOSED && !holdsDecisionReply(live)) {
    return { ok: false, error: 'Not sent: the case is closed' }
  }
  if (live.draftSubject === null || live.draftedAt?.getTime() !== input.draftedAt.getTime()) {
    return { ok: false, error: 'Not sent: the draft changed. Reload the case' }
  }
  const sendKey = `draft:${caseId}:${input.draftedAt.toISOString()}`
  const mailed = await mailCase(deps, {
    caseId,
    sendKey,
    fromName: input.from,
    subject: live.draftSubject,
    body: input.body,
  })
  if (!mailed.ok) return mailed
  const recorded = await sendDraft(caseId, input)
  if (recorded.ok) {
    await linkGmailSendMessage(sendKey, recorded.value.id)
    await markThreadReadSafely(deps.gmail, mailed.gmailThreadId, caseId)
    return { ok: true }
  }
  await recordedInstead(caseId, sendKey, {
    from: input.from,
    subject: live.draftSubject,
    body: input.body,
    sentAt: input.at,
    writtenBy: input.sentBy,
  })
  return {
    ok: false,
    error: `Sent from Gmail, but the draft changed while sending (${describeRefusal(recorded.refusal)}). The sent text is on the case; check any new draft before sending it`,
  }
}

export async function mailTeamReply(
  caseId: string,
  written: TeamReply,
  mailDeps: () => MailDeps | null = gmailMailDeps
): Promise<SendResult> {
  const reply = { ...written, body: withSignOff(written.body) }
  if (!(await findCaseThread(caseId))) return lifecycleResult(await recordTeamReply(caseId, reply))
  const deps = mailDeps()
  if (!deps) return { ok: false, error: GMAIL_OFF }
  const live = await findSupportCase(caseId)
  if (!live) return { ok: false, error: 'Not sent: the case was not found' }
  if (live.status === SUPPORT_CASE_STATUS.CLOSED && !holdsDecisionReply(live)) {
    return { ok: false, error: 'Not sent: the case is closed' }
  }
  const digest = createHash('sha256').update(`${reply.subject}\n${reply.body}`).digest('hex')
  const sendKey = `team:${caseId}:${digest}`
  const mailed = await mailCase(deps, {
    caseId,
    sendKey,
    fromName: reply.from,
    subject: reply.subject,
    body: reply.body,
  })
  if (!mailed.ok) return mailed
  const recorded = await recordTeamReply(caseId, reply)
  if (recorded.ok) {
    await linkGmailSendMessage(sendKey, recorded.value.id)
    return { ok: true }
  }
  await recordedInstead(caseId, sendKey, {
    from: reply.from,
    subject: reply.subject,
    body: reply.body,
    sentAt: reply.at,
    writtenBy: reply.writtenBy,
  })
  return { ok: false, error: 'Sent from Gmail, but the case changed while sending' }
}

export async function deliverAgentReply(
  deps: MailDeps,
  message: SupportCaseMessage
): Promise<SendResult> {
  const sendKey = `message:${message.id}`
  const paused = (await agentPause())?.paused === true
  const mailed: Mailed = paused
    ? { ok: false, error: 'Not sent: the agent was paused before the reply went out' }
    : await mailCase(deps, {
        caseId: message.caseId,
        sendKey,
        fromName: message.from,
        subject: message.subject,
        body: message.body,
      })
  if (mailed.ok) {
    await linkGmailSendMessage(sendKey, message.id)
    await markThreadReadSafely(deps.gmail, mailed.gmailThreadId, message.caseId)
    return { ok: true }
  }
  logger.error(`Agent reply ${message.id} on case ${message.caseId}: ${mailed.error}`)
  await transitionCase('takeOver', message.caseId, { at: deps.now() })
  return mailed
}

export async function markCaseThreadRead(
  caseId: string,
  mailDeps: () => MailDeps | null = gmailMailDeps
): Promise<void> {
  const thread = await findCaseThread(caseId)
  if (!thread) return
  const deps = mailDeps()
  if (!deps) return
  await markThreadReadSafely(deps.gmail, thread.gmailThreadId, caseId)
}

async function markThreadReadSafely(
  gmail: GmailClient,
  gmailThreadId: string,
  caseId: string
): Promise<void> {
  try {
    await gmail.markThreadRead(gmailThreadId)
  } catch (error) {
    logger.error(`Marking Gmail thread ${gmailThreadId} read for case ${caseId} failed:`, error)
  }
}

function lifecycleResult(
  outcome: { ok: true } | { ok: false; refusal: Parameters<typeof describeRefusal>[0] }
): SendResult {
  return outcome.ok
    ? { ok: true }
    : { ok: false, error: `Not updated: ${describeRefusal(outcome.refusal)}` }
}
