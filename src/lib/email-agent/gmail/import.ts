import { isAppGmailSend } from '@/db/gmail-sends'
import {
  describeRefusal,
  flagUndelivered,
  openSupportCase,
  recordHandOff,
  recordTeamReply,
} from '@/db/support-case-lifecycle'
import { addCaseMessage, findSupportCase } from '@/db/support-cases'
import {
  claimPendingEmails,
  finishClaimedEmail,
  findOpenEmailCaseId,
  findSenderThreadCaseId,
  findThreadCaseId,
  linkClaimedEmail,
  listStaleClaims,
  releaseClaimedEmail,
  storeSupportEmail,
  type FinishedEmail,
} from '@/db/support-email'
import {
  SUPPORT_EMAIL_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  type SupportCaseMessage,
  type DmarcVerdict,
  type SupportEmailMessage,
} from '@/db/types'
import { forwardedEmail, isClinicAddress, type ForwardedEmail } from '@/lib/clinic-forward'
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
import { EMERGENCY_THRESHOLD } from '../pipeline'
import { PLAYGROUND_GATE } from '../scenarios/turn'
import type { WorkflowDeps } from '../types'
import { acknowledgeHandOff } from './acknowledge'
import { deliverAgentReply, type MailDeps } from './send'

export const MAX_ATTEMPTS = 3
export const IMPORT_BATCH = 10
export const STALE_CLAIM_MS = 10 * 60_000

export const FORWARD_UNREADABLE =
  "forwarded by Platinum Health and the patient's address could not be read; a reply on this case goes to Platinum Health, not to the patient"

const UNCHECKED = 'The emergency check failed, so read this one first'

export type StoreResult =
  { stored: true } | { stored: false; reason: 'duplicate' | 'own-send' | NoiseReason }

function asReceived(email: GmailEmail): ForwardedEmail {
  return {
    fromAddress: email.fromAddress,
    fromHeader: email.headers.from ?? email.fromAddress,
    subject: email.subject,
    bodyText: withoutQuotedReply(email.bodyText),
  }
}

function patientEmail(email: GmailEmail, dmarc: DmarcVerdict): ForwardedEmail {
  if (!isClinicAddress(email.fromAddress)) return asReceived(email)
  const forwarded = dmarc === 'pass' ? forwardedEmail(email) : null
  return forwarded ?? { ...asReceived(email), bodyText: email.bodyText }
}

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
  const dmarc = dmarcVerdict(email.headers, email.fromAddress)
  const written = team ? asReceived(email) : patientEmail(email, dmarc)
  if (!team) {
    const headers = isClinicAddress(email.fromAddress) ? {} : email.headers
    const reason = noiseReason({ headers, fromAddress: written.fromAddress })
    if (reason) return { stored: false, reason }
  }
  const stored = await storeSupportEmail({
    gmailMessageId: email.id,
    gmailThreadId: email.threadId,
    kind: team ? 'TEAM' : 'PATIENT',
    ...written,
    toAddress: email.toAddress,
    rfcMessageId: email.headers['message-id'] ?? null,
    referencesHeader: email.headers.references ?? null,
    replyTo: email.headers['reply-to'] ?? null,
    dmarc,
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
    const told = await park(
      row,
      'the import stopped part way; check the case before replying',
      deps
    )
    summary.parked += 1
    if (told) summary.sent += 1
  }
  for (const row of await claimPendingEmails(limit, at)) {
    try {
      const done = await importOne(row, deps)
      if (done === 'unfinished') {
        summary.sendFailures += 1
        continue
      }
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
        const told = await park(row, `import failed ${row.attempts} times: ${message}`, deps)
        summary.parked += 1
        if (told) summary.sent += 1
      } else {
        await releaseClaimedEmail(row.id, message)
        summary.retrying += 1
      }
    }
  }
  return summary
}

async function importOne(
  row: SupportEmailMessage,
  deps: ImportDeps
): Promise<Imported | 'unfinished'> {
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
  if (!recorded.ok && recorded.refusal.reason !== 'status') {
    return skipped(caseId, `not recorded: ${describeRefusal(recorded.refusal)}`)
  }
  const message = recorded.ok
    ? recorded.value
    : await addCaseMessage({
        caseId,
        direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
        from: row.fromHeader,
        subject: row.subject,
        body: row.bodyText,
        sentAt: row.receivedAt,
        outcome: null,
        writtenBy: row.fromAddress,
      })
  return {
    status: SUPPORT_EMAIL_STATUS.IMPORTED,
    caseId,
    caseMessageId: message.id,
    lastError: null,
  }
}

async function importPatientEmail(
  row: SupportEmailMessage,
  deps: ImportDeps
): Promise<Imported | 'unfinished'> {
  if (isClinicAddress(row.fromAddress)) {
    return handedOff(await handOffUnanswered(row, clinicReason(row), deps))
  }
  if (row.dmarc !== 'pass') {
    const known =
      (await findThreadCaseId(row.gmailThreadId)) ?? (await findOpenEmailCaseId(row.fromAddress))
    return handedOff(await handOff(row, known, unauthenticated(row), deps))
  }
  const { caseId: known } = await findCaseFor(row, deps)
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
    namingFailedCalls(deps.workflow),
    { mode: 'live', gate: PLAYGROUND_GATE, channel: 'EMAIL' }
  )
  if (!result.ok) {
    return handedOff(await handOffUnanswered(row, refusalText(result.refusal), deps))
  }
  const recorded = result.recorded
  if (!recorded) throw new Error(`Gmail import of ${row.gmailMessageId} recorded no turn`)
  const imported: Imported = {
    status: SUPPORT_EMAIL_STATUS.IMPORTED,
    caseId: recorded.supportCase.id,
    caseMessageId: recorded.inbound.id,
    lastError: null,
  }
  const asksNothing = result.outcome.patientCase.status === 'CLOSED' && !recorded.request
  if (!recorded.reply && asksNothing) return imported
  await linkClaimedEmail(row.id, {
    caseId: recorded.supportCase.id,
    caseMessageId: recorded.inbound.id,
  })
  if (!recorded.reply) {
    const told = await acknowledgeHandOff(
      row,
      recorded.supportCase.id,
      result.outcome.intent?.tag ?? null,
      deps
    )
    if (told.sent) return { ...imported, sent: true }
    return told.error === null
      ? imported
      : { ...imported, sent: false, lastError: `patient not told: ${told.error}` }
  }
  const lastError = await deliveryError(deps.mail, recorded.reply)
  if (lastError === null) return { ...imported, sent: true }
  try {
    await flagUndelivered(recorded.supportCase.id, {
      at: deps.now(),
      summary: row.subject,
      reason: `reply not delivered: ${lastError}`,
    })
  } catch (error) {
    logger.error(`Undelivered reply on case ${recorded.supportCase.id} was not flagged:`, error)
    return 'unfinished'
  }
  return { ...imported, sent: false, lastError }
}

async function deliveryError(mail: MailDeps, reply: SupportCaseMessage): Promise<string | null> {
  try {
    const delivered = await deliverAgentReply(mail, reply)
    return delivered.ok ? null : delivered.error
  } catch (error) {
    logger.error(`Agent reply ${reply.id} was recorded but not delivered:`, error)
    return error instanceof Error ? error.message : String(error)
  }
}

export function describeFailedCall(name: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const finish =
    typeof error === 'object' && error !== null && 'finishReason' in error
      ? error.finishReason
      : null
  return typeof finish === 'string' && !message.includes(finish)
    ? `${name}: ${message} (finish reason: ${finish})`
    : `${name}: ${message}`
}

function named<A extends unknown[], R>(
  name: string,
  call: (...args: A) => Promise<R>
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await call(...args)
    } catch (error) {
      throw new Error(describeFailedCall(name, error), { cause: error })
    }
  }
}

function namingFailedCalls(deps: WorkflowDeps): WorkflowDeps {
  return {
    ...deps,
    checkSafety: named('checkSafety', deps.checkSafety),
    classifyIntent: named('classifyIntent', deps.classifyIntent),
    extract: named('extract', deps.extract),
    extractRequest: named('extractRequest', deps.extractRequest),
    extractReplyDetails: named('extractReplyDetails', deps.extractReplyDetails),
    extractCorrection: named('extractCorrection', deps.extractCorrection),
    emptyReply: named('emptyReply', deps.emptyReply),
    acknowledgesOnly: named('acknowledgesOnly', deps.acknowledgesOnly),
    addsNothing: named('addsNothing', deps.addsNothing),
    noteUnwanted: named('noteUnwanted', deps.noteUnwanted),
    extractEmailChange: named('extractEmailChange', deps.extractEmailChange),
    judgeKnowledge: named('judgeKnowledge', deps.judgeKnowledge),
    answerFromKnowledge: named('answerFromKnowledge', deps.answerFromKnowledge),
    clarify: named('clarify', deps.clarify),
  }
}

function unauthenticated(row: SupportEmailMessage): string {
  return `unauthenticated sender: dmarc=${row.dmarc}`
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

type CaseFor = { caseId: string | null; stranger: boolean }

async function findCaseFor(row: SupportEmailMessage, deps: ImportDeps): Promise<CaseFor> {
  const latest = await findThreadCaseId(row.gmailThreadId)
  const owner = latest ? (await findSupportCase(latest))?.patientEmail : null
  if (latest && owner !== row.fromAddress) {
    const own = await findSenderThreadCaseId(row.gmailThreadId, row.fromAddress)
    if (!own && !hasClinicMail(await deps.gmail.getThread(row.gmailThreadId))) {
      return { caseId: latest, stranger: true }
    }
    const ownIsOpen = own !== null && (await findSupportCase(own))?.status !== 'CLOSED'
    const open = ownIsOpen ? own : await findOpenEmailCaseId(row.fromAddress)
    return { caseId: open ?? own, stranger: false }
  }
  return { caseId: latest ?? (await findOpenEmailCaseId(row.fromAddress)), stranger: false }
}

async function findCaseToPark(row: SupportEmailMessage, deps: ImportDeps): Promise<CaseFor> {
  if (row.caseId || (await findThreadCaseId(row.gmailThreadId)) === null) {
    return { caseId: row.caseId, stranger: false }
  }
  try {
    return await findCaseFor(row, deps)
  } catch (error) {
    logger.error(`Finding the case of parked email ${row.gmailMessageId} failed:`, error)
    return { caseId: null, stranger: true }
  }
}

function clinicReason(row: SupportEmailMessage): string {
  return row.dmarc === 'pass' ? FORWARD_UNREADABLE : unauthenticated(row)
}

function hasClinicMail(thread: readonly GmailEmail[]): boolean {
  return thread.some((email) => isClinicAddress(email.fromAddress))
}

type EmergencyCheck = 'emergency' | 'none' | 'failed'

async function checkEmergency(row: SupportEmailMessage, deps: ImportDeps): Promise<EmergencyCheck> {
  try {
    const safety = await namingFailedCalls(deps.workflow).checkSafety({
      messages: [
        {
          from: 'patient',
          text: `Subject: ${row.subject}\n\n${row.bodyText}`,
          sentAt: row.receivedAt.toISOString(),
        },
      ],
      lastSystemEmail: null,
    })
    return safety.emergency >= EMERGENCY_THRESHOLD ? 'emergency' : 'none'
  } catch (error) {
    if (row.attempts < MAX_ATTEMPTS) throw error
    logger.error(`The emergency check of ${row.gmailMessageId} failed:`, error)
    return 'failed'
  }
}

async function handOffUnanswered(
  row: SupportEmailMessage,
  reason: string,
  deps: ImportDeps
): Promise<HandedOff> {
  const check = await checkEmergency(row, deps)
  if (check === 'emergency') {
    return { ...(await handOff(row, null, 'emergency', deps, 'takeOver', reason)), reason }
  }
  return handOff(row, null, reason, deps, 'takeOver', check === 'failed' ? UNCHECKED : undefined)
}

async function handOff(
  row: SupportEmailMessage,
  caseId: string | null,
  reason: string,
  deps: Pick<ImportDeps, 'now'>,
  step: 'takeOver' | 'awaitDoctor' = 'takeOver',
  note?: string
): Promise<HandedOff> {
  const existing = caseId ? await findSupportCase(caseId) : null
  const recorded = await recordHandOff(
    existing && existing.patientEmail === row.fromAddress
      ? { caseId: existing.id }
      : { open: { channel: 'EMAIL', patientEmail: row.fromAddress, submissionId: null } },
    {
      at: deps.now(),
      inbound: {
        from: row.fromHeader,
        subject: row.subject,
        body: row.bodyText,
        sentAt: row.receivedAt,
      },
      reason,
      note,
      step,
    }
  )
  return { caseId: recorded.supportCase.id, caseMessageId: recorded.inbound.id, reason }
}

async function park(row: SupportEmailMessage, reason: string, deps: ImportDeps): Promise<boolean> {
  const fromClinic = isClinicAddress(row.fromAddress)
  const { caseId, stranger } = fromClinic
    ? { caseId: null, stranger: true }
    : await findCaseToPark(row, deps)
  if (stranger) {
    const last = { ...row, attempts: MAX_ATTEMPTS }
    const why = fromClinic ? clinicReason(row) : reason
    await finishParked(row, await handOffUnanswered(last, why, deps), reason)
    return false
  }
  const found = await handOff(row, caseId, reason, deps, 'awaitDoctor')
  await finishParked(row, found, reason)
  const replyMayBeOut = row.caseMessageId !== null
  if (replyMayBeOut) return false
  return (await acknowledgeHandOff(row, found.caseId, null, deps)).sent
}

async function finishParked(
  row: SupportEmailMessage,
  found: HandedOff,
  reason: string
): Promise<void> {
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
  if (hasClinicMail(thread)) return null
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
