import { isAppGmailSend } from '@/db/gmail-sends'
import {
  describeRefusal,
  openSupportCase,
  recordTeamReply,
  transitionCase,
} from '@/db/support-case-lifecycle'
import { addCaseMessage, findSupportCase } from '@/db/support-cases'
import {
  claimPendingEmails,
  finishClaimedEmail,
  findOpenEmailCaseId,
  findThreadCaseId,
  linkClaimedEmail,
  listStaleClaims,
  releaseClaimedEmail,
  storeSupportEmail,
  type FinishedEmail,
} from '@/db/support-email'
import {
  SUPPORT_CASE_STATUS,
  SUPPORT_EMAIL_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  type SupportEmailMessage,
} from '@/db/types'
import { noiseReason, type NoiseReason } from '@/lib/email-noise'
import {
  dmarcVerdict,
  SEND_KEY_HEADER,
  withoutQuotedReply,
  type GmailClient,
  type GmailEmail,
} from '@/lib/gmail'
import { logger } from '@/lib/logger'
import { handleCaseMessage, type CaseRefusal } from '../cases'
import { PRODUCTION_GATE } from '../production-gate'
import type { WorkflowDeps } from '../types'
import { deliverAgentReply, type MailDeps } from './send'

export const MAX_ATTEMPTS = 3
export const IMPORT_BATCH = 10
export const STALE_CLAIM_MS = 10 * 60_000

export type StoreResult =
  { stored: true } | { stored: false; reason: 'duplicate' | 'own-send' | NoiseReason }

export async function storeGmailEmail(
  email: GmailEmail,
  mailbox: string,
  importing: boolean
): Promise<StoreResult> {
  const fromMailbox = email.fromAddress === mailbox.toLowerCase()
  const team = fromMailbox && email.labelIds.includes('SENT')
  if (
    team &&
    (SEND_KEY_HEADER.toLowerCase() in email.headers || (await isAppGmailSend(email.id)))
  ) {
    return { stored: false, reason: 'own-send' }
  }
  if (!team) {
    const reason = noiseReason(email)
    if (reason) return { stored: false, reason }
  }
  const stored = await storeSupportEmail({
    gmailMessageId: email.id,
    gmailThreadId: email.threadId,
    kind: team ? 'TEAM' : 'PATIENT',
    fromAddress: email.fromAddress,
    fromHeader: email.headers.from ?? email.fromAddress,
    toAddress: email.toAddress,
    subject: email.subject,
    bodyText: withoutQuotedReply(email.bodyText),
    rfcMessageId: email.headers['message-id'] ?? null,
    referencesHeader: email.headers.references ?? null,
    replyTo: email.headers['reply-to'] ?? null,
    dmarc: dmarcVerdict(email.headers, email.fromAddress),
    receivedAt: email.receivedAt,
    status: importing ? SUPPORT_EMAIL_STATUS.PENDING : SUPPORT_EMAIL_STATUS.SKIPPED,
  })
  return stored ? { stored: true } : { stored: false, reason: 'duplicate' }
}

export type ImportDeps = {
  gmail: GmailClient
  mail: MailDeps
  mailbox: string
  workflow: WorkflowDeps
  now: () => Date
}

export type ImportSummary = {
  imported: number
  skipped: number
  parked: number
  retrying: number
  sent: number
  sendFailures: number
}

type Imported = FinishedEmail & { sent?: boolean }

export async function importPendingEmails(
  deps: ImportDeps,
  limit = IMPORT_BATCH
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    imported: 0,
    skipped: 0,
    parked: 0,
    retrying: 0,
    sent: 0,
    sendFailures: 0,
  }
  const at = deps.now()
  for (const row of await listStaleClaims(new Date(at.getTime() - STALE_CLAIM_MS))) {
    await park(row, 'the import stopped part way; check the case before replying', deps)
    summary.parked += 1
  }
  for (const row of await claimPendingEmails(limit, at)) {
    try {
      const done = await importOne(row, deps)
      await finishClaimedEmail(row.id, {
        status: done.status,
        caseId: done.caseId,
        caseMessageId: done.caseMessageId,
        lastError: done.lastError,
      })
      if (done.status === SUPPORT_EMAIL_STATUS.IMPORTED) summary.imported += 1
      else summary.skipped += 1
      if (done.sent === true) summary.sent += 1
      if (done.sent === false) summary.sendFailures += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error(`Gmail import of ${row.gmailMessageId} failed (try ${row.attempts}):`, error)
      if (row.attempts >= MAX_ATTEMPTS) {
        await park(row, `import failed ${row.attempts} times: ${message}`, deps)
        summary.parked += 1
      } else {
        await releaseClaimedEmail(row.id, message)
        summary.retrying += 1
      }
    }
  }
  return summary
}

async function importOne(row: SupportEmailMessage, deps: ImportDeps): Promise<Imported> {
  return row.kind === 'TEAM' ? importTeamReply(row) : importPatientEmail(row, deps)
}

async function importTeamReply(row: SupportEmailMessage): Promise<Imported> {
  const caseId = await findThreadCaseId(row.gmailThreadId)
  if (!caseId) return skipped(null, 'team email on a thread with no case')
  const found = await findSupportCase(caseId)
  if (found && !row.toAddress.toLowerCase().includes(found.patientEmail.toLowerCase())) {
    return skipped(caseId, 'team email not addressed to the patient')
  }
  const recorded = await recordTeamReply(caseId, {
    at: row.receivedAt,
    from: row.fromHeader,
    subject: row.subject,
    body: row.bodyText,
    writtenBy: row.fromAddress,
  })
  if (!recorded.ok) return skipped(caseId, `not recorded: ${describeRefusal(recorded.refusal)}`)
  return {
    status: SUPPORT_EMAIL_STATUS.IMPORTED,
    caseId,
    caseMessageId: recorded.value.id,
    lastError: null,
  }
}

async function importPatientEmail(row: SupportEmailMessage, deps: ImportDeps): Promise<Imported> {
  const known =
    (await findThreadCaseId(row.gmailThreadId)) ?? (await findOpenEmailCaseId(row.fromAddress))
  if (row.dmarc !== 'pass') {
    return handedOff(await handOff(row, known, `unauthenticated sender: dmarc=${row.dmarc}`, deps))
  }
  const caseId = known ?? (await openWithThreadHistory(row, deps))
  const result = await handleCaseMessage(
    caseId,
    {
      gmailMessageId: row.gmailMessageId,
      threadId: row.gmailThreadId,
      from: row.fromHeader,
      subject: row.subject,
      bodyText: row.bodyText,
      receivedAt: row.receivedAt.toISOString(),
      lastSystemEmail: null,
    },
    deps.workflow,
    { mode: 'live', gate: PRODUCTION_GATE, channel: 'EMAIL' }
  )
  if (!result.ok) {
    return handedOff(await handOff(row, caseId, refusalText(result.refusal), deps))
  }
  const recorded = result.recorded
  if (!recorded) throw new Error(`Gmail import of ${row.gmailMessageId} recorded no turn`)
  const imported: Imported = {
    status: SUPPORT_EMAIL_STATUS.IMPORTED,
    caseId: recorded.supportCase.id,
    caseMessageId: recorded.inbound.id,
    lastError: null,
  }
  if (!recorded.reply) return imported
  await linkClaimedEmail(row.id, {
    caseId: recorded.supportCase.id,
    caseMessageId: recorded.inbound.id,
  })
  try {
    const delivered = await deliverAgentReply(deps.mail, recorded.reply)
    return delivered.ok
      ? { ...imported, sent: true }
      : { ...imported, sent: false, lastError: delivered.error }
  } catch (error) {
    logger.error(`Agent reply ${recorded.reply.id} was recorded but not delivered:`, error)
    const message = error instanceof Error ? error.message : String(error)
    return { ...imported, sent: false, lastError: `reply not delivered: ${message}` }
  }
}

function refusalText(refusal: CaseRefusal): string {
  return refusal.reason === 'sender'
    ? `${refusal.sender} wrote on a thread that belongs to another patient`
    : `case ${refusal.caseId} was not found`
}

function skipped(caseId: string | null, lastError: string): Imported {
  return { status: SUPPORT_EMAIL_STATUS.SKIPPED, caseId, caseMessageId: null, lastError }
}

type HandedOff = { caseId: string; caseMessageId: string; reason: string }

function handedOff(found: HandedOff): Imported {
  return {
    status: SUPPORT_EMAIL_STATUS.IMPORTED,
    caseId: found.caseId,
    caseMessageId: found.caseMessageId,
    lastError: found.reason,
  }
}

async function handOff(
  row: SupportEmailMessage,
  caseId: string | null,
  reason: string,
  deps: Pick<ImportDeps, 'now'>
): Promise<HandedOff> {
  const at = deps.now()
  const existing = caseId ? await findSupportCase(caseId) : null
  const target =
    existing && existing.patientEmail === row.fromAddress
      ? existing
      : await openSupportCase({
          channel: 'EMAIL',
          patientEmail: row.fromAddress,
          submissionId: null,
          at,
        })
  if (target.status === SUPPORT_CASE_STATUS.CLOSED) {
    await transitionCase('reopenClosed', target.id, { at })
  }
  const message = await addCaseMessage({
    caseId: target.id,
    direction: SUPPORT_MESSAGE_DIRECTION.INBOUND,
    from: row.fromHeader,
    subject: row.subject,
    body: row.bodyText,
    sentAt: row.receivedAt,
    outcome: { toJason: { reason } },
    writtenBy: null,
  })
  await transitionCase('takeOver', target.id, { at })
  return { caseId: target.id, caseMessageId: message.id, reason }
}

async function park(row: SupportEmailMessage, reason: string, deps: ImportDeps): Promise<void> {
  const found = await handOff(
    row,
    row.caseId ?? (await findThreadCaseId(row.gmailThreadId)),
    reason,
    deps
  )
  await finishClaimedEmail(row.id, {
    status: SUPPORT_EMAIL_STATUS.PARKED,
    caseId: found.caseId,
    caseMessageId: found.caseMessageId,
    lastError: reason,
  })
}

async function openWithThreadHistory(
  row: SupportEmailMessage,
  deps: ImportDeps
): Promise<string | null> {
  const thread = await deps.gmail.getThread(row.gmailThreadId)
  const earlier = thread.filter(
    (email) =>
      email.id !== row.gmailMessageId && email.receivedAt.getTime() <= row.receivedAt.getTime()
  )
  if (earlier.length === 0) return null
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: row.fromAddress,
    submissionId: null,
    at: deps.now(),
  })
  const mailbox = deps.mailbox.toLowerCase()
  for (const email of earlier) {
    const ours = email.fromAddress === mailbox
    await addCaseMessage({
      caseId: opened.id,
      direction: ours ? SUPPORT_MESSAGE_DIRECTION.OUTBOUND : SUPPORT_MESSAGE_DIRECTION.INBOUND,
      from: email.headers.from ?? email.fromAddress,
      subject: email.subject,
      body: withoutQuotedReply(email.bodyText),
      sentAt: email.receivedAt,
      outcome: null,
      writtenBy: ours ? email.fromAddress : null,
    })
  }
  return opened.id
}
