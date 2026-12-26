import { agentPause } from '@/db/email-agent-pause'
import { linkGmailSendMessage, listCaseGmailSends } from '@/db/gmail-sends'
import { holdsDecisionReply, recordPassedOn } from '@/db/support-case-lifecycle'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { teamWroteAfter } from '@/db/support-email'
import type { ChangeRequest, SupportCaseMessage, SupportEmailMessage } from '@/db/types'
import { instantOf } from '@/lib/dates'
import { logger } from '@/lib/logger'
import type { IntentTag } from '../classify'
import { isPassedOn, isPlainThanks, replySubject, replyToSend } from '../cases'
import { AGENT_SENDER } from '../senders'
import { renderTemplate, type TemplateId } from '../templates'
import type { WorkflowDeps } from '../types'
import { mailCase, type MailDeps } from './send'

const SAYS_WITH_THE_TEAM: readonly TemplateId[] = [
  'passed_to_team',
  'queued_review',
  'queued_while_reviewing',
  'queued_maybe_reply',
  'info_received',
]

const NOT_A_REQUEST: readonly IntentTag[] = ['other', 'not_patient']

function saysWithTheTeam(templateId: string | null): boolean {
  return SAYS_WITH_THE_TEAM.some((id) => id === templateId)
}

type AcknowledgeDeps = { mail: MailDeps; workflow: Pick<WorkflowDeps, 'loadSnapshot'> }

export type Acknowledged = { sent: true } | { sent: false; error: string | null }

const NOT_NEEDED: Acknowledged = { sent: false, error: null }

export async function acknowledgeHandOff(
  row: SupportEmailMessage,
  caseId: string,
  intent: IntentTag | null,
  deps: AcknowledgeDeps
): Promise<Acknowledged> {
  try {
    return await acknowledge(row, caseId, intent, deps)
  } catch (error) {
    logger.error(`Telling the patient on case ${caseId} that the team has it failed:`, error)
    return { sent: false, error: error instanceof Error ? error.message : String(error) }
  }
}

async function acknowledge(
  row: SupportEmailMessage,
  caseId: string,
  intent: IntentTag | null,
  { mail, workflow }: AcknowledgeDeps
): Promise<Acknowledged> {
  if (row.kind !== 'PATIENT' || row.dmarc !== 'pass') return NOT_NEEDED
  if (isPlainThanks({ from: row.fromHeader, bodyText: row.bodyText })) return NOT_NEEDED
  const [pause, supportCase, messages, requests, sends, snapshot, answeredInGmail] =
    await Promise.all([
      agentPause(),
      findSupportCase(caseId),
      listCaseMessages(caseId),
      listCaseChangeRequests(caseId),
      listCaseGmailSends(caseId),
      workflow.loadSnapshot(row.fromAddress),
      teamWroteAfter(row.gmailThreadId, row.fromAddress, row.receivedAt),
    ])
  if (pause?.paused || !supportCase || supportCase.status === 'NEEDS_HUMAN') return NOT_NEEDED
  if (answeredInGmail || holdsDecisionReply(supportCase)) return NOT_NEEDED
  if (!requests.some((request) => request.status === 'PENDING')) return NOT_NEEDED

  const ours = messages.filter((message) => message.direction === 'OUTBOUND')
  const isPatient =
    snapshot.orders.length > 0 ||
    ours.length > 0 ||
    (intent !== null && !NOT_A_REQUEST.includes(intent))
  if (!isPatient) return NOT_NEEDED

  const heard = lastFromPerson(ours, requests)
  const delivered = new Set(
    sends.filter((send) => send.status === 'SENT').map((send) => send.caseMessageId)
  )
  const told = ours.some(
    (message) =>
      saysWithTheTeam(message.templateId) &&
      message.sentAt.getTime() > heard &&
      (isPassedOn(message) || delivered.has(message.id))
  )
  if (told) return NOT_NEEDED

  const at = mail.now()
  const reply = replyToSend(renderTemplate('passed_to_team'), {
    at: instantOf(at),
    draft: false,
    queued: true,
  })
  const subject = replySubject(row.subject)
  const sendKey = `passed-on:${caseId}:${heard}`
  const mailed = await mailCase(mail, {
    caseId,
    sendKey,
    fromName: AGENT_SENDER,
    subject,
    body: reply.text,
  })
  if (!mailed.ok) return { sent: false, error: mailed.error }
  const message = await recordPassedOn(
    caseId,
    { from: AGENT_SENDER, subject, body: reply.text, sentAt: at, templateId: reply.templateId },
    SAYS_WITH_THE_TEAM
  )
  await linkGmailSendMessage(sendKey, message.id)
  return { sent: true }
}

function lastFromPerson(ours: SupportCaseMessage[], requests: ChangeRequest[]): number {
  const written = ours.filter((message) => message.outcome === null && !isPassedOn(message))
  return Math.max(
    0,
    ...written.map((message) => message.sentAt.getTime()),
    ...requests.map((request) => request.decidedAt?.getTime() ?? 0)
  )
}
