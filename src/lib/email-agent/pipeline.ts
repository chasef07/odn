import { setTimeout as sleep } from 'node:timers/promises'
import { maybeAsksPatient, maybeQuestionText } from '@/lib/maybe-reasons'
import {
  findActiveNoteVerification,
  findEmailAgentSubmissionsByEmail,
  findEmailAgentSubmissionsByIdentity,
  findEmailAgentSubmissionsByReference,
} from '@/db/email-agent'
import { loadPatientSnapshot, type SnapshotOrder } from '@/db/patient-snapshot'
import { now, utcDateFromDateOnly } from '@/lib/dates'
import { logger } from '@/lib/logger'
import {
  DATE_TAGS,
  checkSafety,
  classifyIntent,
  gate,
  judgeAcknowledgement,
  judgeAddsNothing,
  judgeNoteUnwanted,
  judgeEmptyReply,
  judgeKnowledge,
  type ClassifyInput,
  type GateConfig,
  type GateResult,
  type IntentTag,
  type SafetyVerdict,
} from '@/lib/email-agent/classify'
import { listEnabledKnowledgeEntries } from '@/db/knowledge-entries'
import { findSubmissionById } from '@/db/submissions'
import { SubmissionStatus } from '@/db/types'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import { reissueNote } from './actions/reissue-note'
import { resendNote } from './actions/resend-note'
import { extractCorrection } from './extract-correction'
import { addressesIn, extractEmailChange, type EmailChange } from './extract-email-change'
import { extractNoteStatus, type NoteStatusExtraction } from './extract'
import { extractRequestDetails, type RefundReason, type RequestDetails } from './extract-request'
import { extractReplyDetails } from './extract-reply'
import { communicate, crossedOurLast, hasSent, sentRecently, type WaitingOn } from './communicate'
import { answerFromKnowledge, clarifyingQuestion, refuseQuestion } from './knowledge'
import { withAddedEntries } from './knowledge-base'
import { TAG_LABELS } from './labels'
import { renderTemplate, type TemplateId } from './templates'
import type {
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  KnowledgeGap,
  QueueRequest,
  SendPatientEmail,
  SubmissionQuery,
  Workflow,
  WorkflowDeps,
} from './types'
import { runDates, type DateTag } from './workflows/dates'
import { guessOrder } from './workflows/match-order'
import {
  ADDS_NOTHING_THRESHOLD,
  runNoteStatus,
  senderAddress,
  verifySender,
  requestOpen,
} from './workflows/note-status'
import { runWrongEmail } from './workflows/wrong-email'
import { REPLY_EFFECT, repliesThat } from './reply-effects'
import { isQueueTag, mentionsRefund, runQueueRequest, wantsRefund } from './workflows/queue'
import { NO_RESTRICTIONS, runReplyOnly, writeFromKnowledge } from './workflows/reply-only'
import { REISSUE_TAGS, isReissueTag, runReissue } from './workflows/reissue'

export type {
  ActionRecord,
  CaseRequest,
  CaseState,
  EmailAttachment,
  HistoryMessage,
  InboundEmail,
  KnowledgeGap,
  Mode,
  Outcome,
  PatientCaseStatus,
  QueueRequest,
  ResendNoteInput,
  ResendNoteResult,
  SendPatientEmail,
  SubmissionQuery,
  WorkflowDeps,
} from './types'

export const EMERGENCY_THRESHOLD = 0.2

export const BESIDE_EMERGENCY_MS = 30_000

export const ACKNOWLEDGES_THRESHOLD = 0.8

export const NOT_PATIENT_THRESHOLD = 0.9

export { STATUS_REPLY_HOURS } from './communicate'
export { ADDS_NOTHING_THRESHOLD } from './workflows/note-status'

export const NOTE_NOT_RECEIVED =
  /\b(never|not|didn't|did not|haven't|have not|hasn't|has not)( yet)? (received|receive|gotten|got|get) (my|the|a|any)( doctor'?s)? note\b|\bnote (never|has not|hasn't|did not|didn't) (arrived?|come|came)\b/i

const NOTE_RESENT: readonly (string | null)[] = ['note_resent', 'queued_refund_resent']

const SEND_THE_NOTE = /\bsend me (my|the) (doctor'?s? )?note\b/i

const NOTE_WOULD_NOT_HELP: readonly RefundReason[] = [
  'not_accepted',
  'no_longer_needed',
  'duplicate_charge',
]

export function liveDeps({
  sendPatientEmail,
}: {
  sendPatientEmail: SendPatientEmail
}): WorkflowDeps {
  return {
    checkSafety: (input) => checkSafety(input),
    classifyIntent: (input) => classifyIntent(input),
    extract: extractNoteStatus,
    extractRequest: extractRequestDetails,
    extractReplyDetails,
    extractEmailChange,
    loadSnapshot: loadPatientSnapshot,
    emptyReply: (email) => judgeEmptyReply(classifyInput(email)),
    acknowledgesOnly: (email) => judgeAcknowledgement(classifyInput(email)),
    addsNothing: (email) => judgeAddsNothing(classifyInput(email)),
    noteUnwanted: (email) => judgeNoteUnwanted(classifyInput(email)),
    judgeKnowledge: (email, sources) => judgeKnowledge(classifyInput(email), sources),
    knowledgeEntries: async () => withAddedEntries(await listEnabledKnowledgeEntries()),
    answerFromKnowledge,
    clarify: clarifyingQuestion,
    findSubmissions: findSubmissionsFor,
    getActiveVerification: findActiveNoteVerification,
    resendNote: (input) => resendNote(input, { sendPatientEmail }),
    now,
    extractCorrection,
    getSubmission: findSubmissionById,
    reissueNote,
    sendPatientEmail,
  }
}

function findSubmissionsFor(query: SubmissionQuery) {
  switch (query.by) {
    case 'reference':
      return findEmailAgentSubmissionsByReference(query.email, query.reference)
    case 'email':
      return findEmailAgentSubmissionsByEmail(query.email)
    case 'identity':
      return findEmailAgentSubmissionsByIdentity({
        patientFirstName: query.firstName,
        patientLastName: query.lastName,
        patientDateOfBirth: utcDateFromDateOnly(query.dateOfBirth),
      })
  }
}

export function classifyInput(email: InboundEmail): ClassifyInput {
  return {
    messages: [
      ...(email.history ?? []).map(({ from, text, sentAt }) => ({
        from: from === 'patient' ? ('patient' as const) : ('us' as const),
        text,
        sentAt,
      })),
      {
        from: 'patient',
        text: `Subject: ${email.subject}\n\n${email.bodyText}`,
        sentAt: email.receivedAt,
      },
    ],
    lastSystemEmail: email.lastSystemEmail,
  }
}

export const ASKS_PATIENT: readonly TemplateId[] = repliesThat('asks')

const ANSWERED_BY_WORKFLOW: readonly TemplateId[] = ASKS_PATIENT.filter(
  (id) => !['not_able_to_include', 'duplicate_check', 'clarify'].includes(id)
)

const FOLLOW_UP_TAGS: readonly IntentTag[] = ['note_status', 'other']

const NOT_MAYBE_ANSWERS: readonly IntentTag[] = [
  ...REISSUE_TAGS.filter((tag) => tag !== 'change_purpose'),
  'refund',
  'wrong_email',
  'form',
  'duplicate_submission',
  'denied_followup',
  'employer_verification',
  'technical_issue',
]

const NO_RESTRICTIONS_TAGS: readonly IntentTag[] = [
  'accommodations',
  'general_question',
  'other',
  'employer_declined',
  'employer_verification',
]

type Decided = Omit<Outcome, 'queue' | 'patientCase' | 'knowledgeGap' | 'snapshot'> & {
  queue?: QueueRequest | null
  knowledgeGap?: KnowledgeGap | null
  quiet?: boolean
}

export type ProcessOptions = {
  mode: Mode
  gate: GateConfig
  acts?: (tag: IntentTag) => Promise<boolean>
}

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: ProcessOptions
): Promise<Outcome> {
  const snapshot = await deps.loadSnapshot(senderAddress(email.from))
  const known = withMaybeQuestion({ ...email, snapshot })
  return handOff(known, await decide(known, deps, opts))
}

function sentMaybe(email: InboundEmail): (SnapshotOrder & { maybeEmailSentAt: Date }) | null {
  const newest = email.snapshot?.orders[0]
  if (newest?.status !== 'MAYBE' || newest.maybeEmailSentAt === null) return null
  return { ...newest, maybeEmailSentAt: newest.maybeEmailSentAt }
}

function asksMaybeQuestion(email: InboundEmail): boolean {
  const newest = email.snapshot?.orders[0]
  if (!newest) return email.lastSystemEmail === 'maybe'
  if (newest.status !== 'MAYBE' || !maybeAsksPatient(newest.maybeReason)) return false
  return newest.maybeEmailSentAt !== null || email.lastSystemEmail === 'maybe'
}

function awaitsAnswer(email: InboundEmail): boolean {
  if (crossedOurLast(email)) return false
  if (email.caseState?.status === 'WAITING_PATIENT') return true
  const last = (email.history ?? []).findLast((message) => message.from !== 'patient')
  if (last?.from === 'team' && last.text.includes('?')) return true
  const requests = email.requests ?? []
  if (requests.some((request) => request.status === 'NEEDS_INFO')) return true
  const answered =
    hasSent(email, 'queued_maybe_reply') ||
    requests.some((request) => request.kind === 'MAYBE_REPLY' && request.status === 'PENDING') ||
    (email.snapshot?.openCases ?? []).some((open) =>
      open.openRequests.some((request) => request.kind === 'MAYBE_REPLY')
    )
  return asksMaybeQuestion(email) && !answered
}

function withMaybeQuestion(email: InboundEmail): InboundEmail {
  const order = sentMaybe(email)
  const history = email.history ?? []
  if (!order || history.some((m) => m.from !== 'patient')) {
    return email
  }
  const question = maybeQuestionText(order)
  if (question === null) return email
  const asked = {
    from: 'us' as const,
    text: question,
    sentAt: order.maybeEmailSentAt.toISOString(),
  }
  return { ...email, history: [asked, ...history] }
}

function waitingOn(email: InboundEmail): WaitingOn {
  if (awaitsAnswer(email)) return 'patient'
  if ((email.requests ?? []).some((request) => request.status === 'PENDING')) return 'doctor'
  return 'nobody'
}

function handOff(email: InboundEmail, { quiet: asksNothing, ...given }: Decided): Outcome {
  const { quiet, ...sent } = communicate(email, given, waitingOn(email))
  const decided = { ...given, ...sent }
  const tag = decided.workflow?.tag ?? decided.intent?.tag ?? null
  const queue =
    decided.queue ??
    (decided.toJason ? review(email, decided.toJason.reason, tag, decided.submissionId) : null)
  return {
    ...decided,
    queue,
    knowledgeGap: decided.knowledgeGap ?? null,
    snapshot: email.snapshot ?? null,
    patientCase: { status: asksNothing || quiet ? 'CLOSED' : caseStatus(decided, queue) },
  }
}

export function bestGuessOrder(
  email: InboundEmail,
  tag: IntentTag | null,
  verified?: string
): Pick<QueueRequest, 'submissionId' | 'proposed'> {
  if (verified) return { submissionId: verified, proposed: {} }
  const guess = guessOrder(email.snapshot?.orders ?? [], email, tag)
  if (!guess) return { submissionId: null, proposed: {} }
  return { submissionId: guess.order.id, proposed: guess.sure ? {} : { orderGuess: true } }
}

function review(
  email: InboundEmail,
  reason: string,
  tag: IntentTag | null,
  verified?: string
): QueueRequest {
  return {
    kind: 'REVIEW',
    ...bestGuessOrder(email, tag, verified),
    summary: email.subject.trim() === '' ? '(no subject)' : email.subject.trim(),
    reason,
  }
}

function caseStatus(decided: Decided, queue: QueueRequest | null): PatientCaseStatus {
  if (queue || (decided.reply && REPLY_EFFECT[decided.reply.templateId] === 'queues')) {
    return 'WAITING_DOCTOR'
  }
  if (decided.reply && ASKS_PATIENT.includes(decided.reply.templateId)) return 'WAITING_PATIENT'
  return 'OPEN'
}

type Route =
  | { kind: 'workflow'; workflow: Workflow }
  | { kind: 'pending'; workflow: Workflow | null }
  | { kind: 'answered'; workflow: Workflow | null }
  | { kind: 'unsure'; reason: string }
  | { kind: 'off'; reason: string }

const REFUND_OFFERS: readonly TemplateId[] = [
  'employer_feedback',
  'school_feedback',
  'offer_note_help',
]

async function firstRefundRequest(email: InboundEmail, deps: WorkflowDeps): Promise<boolean> {
  const here = (email.requests ?? []).some(
    (made) => made.kind === 'REFUND' && (made.status === 'PENDING' || made.status === 'NEEDS_INFO')
  )
  const elsewhere = (email.snapshot?.openCases ?? []).some((open) =>
    open.openRequests.some((request) => request.kind === 'REFUND')
  )
  if (here || elsewhere || !mentionsRefund(email)) return false
  return wantsRefund(await deps.extractRequest(email))
}

function addsNoRequest(email: InboundEmail, { kind, submissionId }: QueueRequest): boolean {
  if (kind === 'REVIEW') return true
  return (
    kind === 'REFUND' &&
    (email.requests ?? []).some(
      (made) =>
        made.kind === 'REFUND' &&
        (made.status === 'PENDING' || made.status === 'NEEDS_INFO') &&
        (made.submissionId == null || made.submissionId === submissionId)
    )
  )
}

function asksStatusInstead(
  email: InboundEmail,
  modelTag: IntentTag | null,
  { refundRequest, newestAsksRefund, refundReason, refundDetails }: RequestDetails
): boolean {
  if (modelTag !== 'note_status' || newestAsksRefund === true) return false
  const asked = email.caseState?.lastReply ?? null
  if (asked === 'ask_refund_reason') {
    return refundRequest === 'not_asking' || (refundReason === null && refundDetails === null)
  }
  return asked !== null && REFUND_OFFERS.includes(asked)
}

function changesSubject(tag: IntentTag | null, caseTag: IntentTag): boolean {
  if (tag === 'wrong_email') return true
  return tag === 'refund' && caseTag !== 'refund' && caseTag !== 'employer_declined'
}

function changesNote(tag: IntentTag): boolean {
  return isQueueTag(tag) || isReissueTag(tag) || isDateTag(tag)
}

export function route(email: InboundEmail, gated: GateResult): Route {
  const state = email.caseState
  const caseTag = state?.tag ?? null
  const byCase: Workflow | null = caseTag === null ? null : { tag: caseTag, by: 'case' }
  const requests = email.requests ?? []
  const tag = gated.pass ? gated.tag : null
  const needsInfo = requests.filter((r) => r.status === 'NEEDS_INFO')
  const asksElse =
    tag === 'wrong_email' || (tag === 'refund' && needsInfo.every((r) => r.kind !== 'REFUND'))
  if (needsInfo.length > 0 && !asksElse && !crossedOurLast(email)) {
    return { kind: 'answered', workflow: byCase }
  }
  const pending = requests.some(
    (r) => r.status === 'PENDING' && (caseTag !== null || r.kind !== 'REVIEW')
  )
  if (pending && state?.status !== 'WAITING_PATIENT') {
    if (
      !gated.pass ||
      FOLLOW_UP_TAGS.includes(gated.tag) ||
      (gated.tag === caseTag && changesNote(gated.tag))
    ) {
      return { kind: 'pending', workflow: byCase }
    }
  }
  if (
    state?.status === 'WAITING_PATIENT' &&
    state.lastReply === 'not_able_to_include' &&
    (!gated.pass || FOLLOW_UP_TAGS.includes(gated.tag))
  ) {
    return { kind: 'workflow', workflow: { tag: 'accommodations', by: 'case' } }
  }
  if (
    caseTag !== null &&
    state?.status === 'WAITING_PATIENT' &&
    state.lastReply !== null &&
    ANSWERED_BY_WORKFLOW.includes(state.lastReply) &&
    !changesSubject(tag, caseTag)
  ) {
    const answers = state.lastReply === 'maybe_repeat' ? 'maybe_reply' : caseTag
    return { kind: 'workflow', workflow: { tag: answers, by: 'case' } }
  }
  if (asksMaybeQuestion(email) && (tag === null || !NOT_MAYBE_ANSWERS.includes(tag))) {
    return { kind: 'workflow', workflow: { tag: 'maybe_reply', by: 'case' } }
  }
  if (
    NO_RESTRICTIONS.test(email.bodyText) &&
    (tag === null || NO_RESTRICTIONS_TAGS.includes(tag))
  ) {
    return { kind: 'workflow', workflow: { tag: 'accommodations', by: 'rule' } }
  }
  if (gated.pass) return { kind: 'workflow', workflow: { tag: gated.tag, by: 'model' } }
  return { kind: gated.unsure ? 'unsure' : 'off', reason: gated.reason }
}

async function actingMode(tag: IntentTag, opts: ProcessOptions): Promise<Mode> {
  if (opts.mode === 'live' && opts.acts && !(await opts.acts(tag))) return 'dry-run'
  return opts.mode
}

async function besideEmergency(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: ProcessOptions,
  safety: SafetyVerdict
): Promise<Pick<Decided, 'queue' | 'also'>> {
  const emergency = review(email, 'emergency', null)
  const timer = new AbortController()
  try {
    const { also, note } = await Promise.race([
      alsoAsked(email, deps, opts, safety),
      sleep(BESIDE_EMERGENCY_MS, undefined, { signal: timer.signal }).then(() => {
        throw new Error('timed out')
      }),
    ])
    return { queue: withNote(emergency, note), also }
  } catch (error) {
    logger.error(
      '[EMAIL_AGENT] Reading the request beside an emergency failed:',
      error instanceof Error ? error.name : 'unknown'
    )
    return { queue: withNote(emergency, 'The agent could not check for other requests') }
  } finally {
    timer.abort()
  }
}

function withNote(item: QueueRequest, note: string | null): QueueRequest {
  return note === null ? item : { ...item, summary: `${item.summary}. ${note}` }
}

const ASKS_NOTHING_OF_JASON: readonly IntentTag[] = [
  'note_status',
  'general_question',
  'not_patient',
  'other',
]

async function alsoAsked(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: ProcessOptions,
  safety: SafetyVerdict
): Promise<{ also: QueueRequest | null; note: string | null }> {
  const [usual, details] = await Promise.all([
    decideRequest(email, deps, { ...opts, mode: 'dry-run' }, safety),
    deps.extractRequest(email),
  ])
  const refunds = wantsRefund(details)
  const also =
    ownItem(email, usual.queue) ??
    (refunds ? ownItem(email, await refundAtOnce(email, details, deps)) : null)
  return { also, note: unsavedRequest(email, usual, details, also) }
}

function unsavedRequest(
  email: InboundEmail,
  usual: Decided,
  details: RequestDetails,
  also: QueueRequest | null
): string | null {
  if (also?.kind === 'REFUND') {
    const change = details.firstDay ?? details.lastDay ?? details.requestedChange
    return change === null ? null : 'Also mentions other dates or a change to the note'
  }
  if (wantsRefund(details) || mentionsRefund(email)) return 'Also mentions a refund'
  if (also) return null
  const tag = usual.intent?.tag
  const asks =
    tag &&
    !ASKS_NOTHING_OF_JASON.includes(tag) &&
    (tag !== 'maybe_reply' || usual.queue?.kind === 'MAYBE_REPLY')
  if (asks) return `May also be about: ${TAG_LABELS[tag]}`
  const dropped = usual.queue?.kind === 'REVIEW' && namesValues(usual.queue)
  return dropped ? `Also: ${usual.queue?.summary}` : null
}

function namesValues({ proposed }: QueueRequest): boolean {
  return Object.keys(proposed).some((key) => key !== 'orderGuess')
}

function ownItem(email: InboundEmail, queue: QueueRequest | null | undefined): QueueRequest | null {
  if (!queue || queue.kind === 'MAYBE_REPLY') return null
  if (queue.kind !== 'REVIEW') return addsNoRequest(email, queue) ? null : queue
  const { reason, requestedChange } = queue.proposed
  return reason === 'duplicate_charge' || requestedChange ? queue : null
}

async function refundAtOnce(
  email: InboundEmail,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<QueueRequest | null> {
  const asked = {
    ...details,
    refundRequest: 'insists' as const,
    refundReason: details.refundReason ?? ('other' as const),
  }
  const identity = await deps.extract(email)
  const { queue } = await runQueueRequest('refund', email, identity, asked, deps)
  return queue ?? null
}

async function decide(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: ProcessOptions
): Promise<Decided> {
  const input = classifyInput(email)
  const safety = await deps.checkSafety(input)
  const empty = { intent: null, gate: null, workflow: null, extracted: null, actions: [] }

  if (safety.emergency >= EMERGENCY_THRESHOLD) {
    return {
      safety,
      ...empty,
      reply: renderTemplate('emergency'),
      toJason: { reason: 'emergency' },
      ...(await besideEmergency(email, deps, opts, safety)),
    }
  }
  return decideRequest(email, deps, opts, safety)
}

async function decideRequest(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: ProcessOptions,
  safety: SafetyVerdict
): Promise<Decided> {
  const input = classifyInput(email)
  const empty = { intent: null, gate: null, workflow: null, extracted: null, actions: [] }

  const bare = (email.attachments ?? []).length === 0 && waitingOn(email) !== 'patient'
  if (bare && (await deps.acknowledgesOnly(email)) >= ACKNOWLEDGES_THRESHOLD) {
    return { safety, ...empty, reply: null, toJason: null, quiet: true }
  }

  const intent = await deps.classifyIntent(input)
  const known = (email.history ?? []).length > 0 || (email.snapshot?.orders ?? []).length > 0
  if (intent.tag === 'not_patient' && !known) {
    const sure = intent.probabilities.not_patient >= NOT_PATIENT_THRESHOLD
    return {
      safety,
      ...empty,
      intent,
      reply: null,
      toJason: sure ? null : { reason: 'may not be from a patient' },
      quiet: sure,
    }
  }
  const gated: GateResult =
    intent.tag === 'not_patient'
      ? { pass: false, unsure: true, reason: 'reads like an ad or alert, but we know the sender' }
      : gate(intent, opts.gate)
  const classified = { safety, intent, gate: gated }
  const routed = route(email, gated)

  if (routed.kind === 'answered') {
    return {
      ...classified,
      workflow: routed.workflow,
      extracted: null,
      actions: [],
      reply: renderTemplate('info_received'),
      toJason: null,
    }
  }
  if (routed.kind === 'pending') {
    if (await firstRefundRequest(email, deps)) {
      const workflow: Workflow = { tag: 'refund', by: 'rule' }
      const mode = await actingMode(workflow.tag, opts)
      return { ...classified, ...(await runWorkflow(workflow, 'refund', email, deps, mode)) }
    }
    const pending = { ...classified, workflow: routed.workflow, extracted: null, actions: [] }
    if ((await deps.addsNothing(email)) >= ADDS_NOTHING_THRESHOLD) {
      return { ...pending, reply: renderTemplate('request_pending'), toJason: null }
    }
    const tag = routed.workflow?.tag ?? intent.tag
    if (routed.workflow && gated.pass && gated.tag === tag && (isQueueTag(tag) || isDateTag(tag))) {
      const corrected = await runWorkflow(routed.workflow, intent.tag, email, deps, 'dry-run')
      if (corrected.queue && !addsNoRequest(email, corrected.queue)) {
        return { ...classified, ...corrected }
      }
    }
    return {
      ...pending,
      reply: sentRecently(email, ['queued_while_reviewing'])
        ? null
        : renderTemplate('queued_while_reviewing'),
      toJason: null,
      queue: review(email, PATIENT_WROTE_AGAIN_REASON, tag),
    }
  }
  if (routed.kind === 'workflow') {
    const mode = await actingMode(routed.workflow.tag, opts)
    return { ...classified, ...(await runWorkflow(routed.workflow, intent.tag, email, deps, mode)) }
  }
  const unclear = routed.kind === 'unsure' || intent.tag === 'other'
  if (
    unclear &&
    email.caseState?.tag === 'note_status' &&
    (await deps.addsNothing(email)) >= ADDS_NOTHING_THRESHOLD
  ) {
    const workflow: Workflow = { tag: 'note_status', by: 'case' }
    const mode = await actingMode(workflow.tag, opts)
    return { ...classified, ...(await runWorkflow(workflow, intent.tag, email, deps, mode)) }
  }
  if (opts.gate.enabled.includes('general_question')) {
    const workflow: Workflow = { tag: 'general_question', by: 'knowledge' }
    if (intent.tag === 'general_question') {
      return { ...classified, workflow, ...(await runReplyOnly(intent.tag, email, deps)) }
    }
    if (intent.tag === 'other') {
      const written = await writeFromKnowledge(email, deps)
      if (written.reply) return { ...classified, workflow, ...written }
    }
  }
  if (unclear) return { ...classified, ...(await clarifyOrHandOff(email, routed.reason, deps)) }
  return {
    ...classified,
    workflow: null,
    extracted: null,
    actions: [],
    reply: null,
    toJason: { reason: routed.reason },
  }
}

async function ownNewAddress(email: InboundEmail, deps: WorkflowDeps): Promise<EmailChange | null> {
  const sender = senderAddress(email.from)
  const others = addressesIn(email.bodyText).filter(
    (address) => address !== sender && !address.endsWith('@onlinedoctornote.com')
  )
  if (others.length === 0) return null
  const change = await deps.extractEmailChange(email)
  const isNew =
    change.correctEmail !== null && (change.correctEmail !== sender || change.wrongEmail !== null)
  return isNew ? change : null
}

async function resendAndRefund(
  resent: Ran,
  workflow: Workflow,
  email: InboundEmail,
  identity: NoteStatusExtraction,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<Ran> {
  if (resent.workflow?.tag === 'wrong_email') return resent
  const wanted: RequestDetails = {
    ...details,
    refundRequest: 'insists',
    refundReason: details.refundReason ?? 'other',
    refundDetails: details.refundDetails ?? 'The note never arrived.',
  }
  const refund = await runQueueRequest('refund', email, identity, wanted, deps)
  const extracted = { ...identity, ...wanted }
  if (!refund.queue || resent.reply?.templateId !== 'note_resent') {
    return { workflow, extracted, ...refund, actions: resent.actions }
  }
  return {
    workflow,
    extracted,
    ...refund,
    actions: resent.actions,
    reply: renderTemplate('queued_refund_resent', resent.reply.slots),
  }
}

async function neverArrived(
  email: InboundEmail,
  identity: NoteStatusExtraction,
  { refundRequest, refundReason }: RequestDetails,
  deps: WorkflowDeps
): Promise<boolean> {
  if (refundRequest === 'insists') return false
  if (refundReason !== null && NOTE_WOULD_NOT_HELP.includes(refundReason)) return false
  const eitherOne = refundRequest === 'not_asking' && SEND_THE_NOTE.test(email.bodyText)
  if (!NOTE_NOT_RECEIVED.test(email.bodyText) && !eitherOne) return false
  if (requestOpen(email.snapshot)) return false
  if ((email.history ?? []).some((message) => NOTE_RESENT.includes(message.templateId ?? null)))
    return false
  const verification = await verifySender(email, identity, deps, 'refund')
  return verification.verified && verification.submission.status === SubmissionStatus.APPROVED
}

type Ran = Omit<Decided, 'safety' | 'intent' | 'gate'>

async function clarifyOrHandOff(
  email: InboundEmail,
  reason: string,
  deps: WorkflowDeps
): Promise<Ran> {
  const nothing = { workflow: null, extracted: null, actions: [], reply: null }
  if (email.caseState?.clarified) {
    return {
      ...nothing,
      toJason: { reason: `still unclear after a clarifying question: ${reason}` },
    }
  }
  const { question, language } = await deps.clarify(email)
  const refused = refuseQuestion(question, email)
  if (refused) {
    return { ...nothing, toJason: { reason: `${reason}; clarifying question refused: ${refused}` } }
  }
  return { ...nothing, reply: renderTemplate('clarify', { question }, language), toJason: null }
}

function isDateTag(tag: IntentTag): tag is DateTag {
  return (DATE_TAGS as readonly IntentTag[]).includes(tag)
}

async function runWorkflow(
  workflow: Workflow,
  modelTag: IntentTag | null,
  email: InboundEmail,
  deps: WorkflowDeps,
  mode: Mode
): Promise<Ran> {
  const ran = await runTag(workflow, modelTag, email, deps, mode)
  if (!ran.queue || ran.workflow?.tag === 'wrong_email') return ran
  const change = await ownNewAddress(email, deps)
  if (!change) return ran
  const { correctEmail } = change
  return {
    ...ran,
    queue: {
      ...ran.queue,
      proposed: { ...ran.queue.proposed, correctEmail },
      summary: `${ran.queue.summary}. Also gave a corrected email address: ${correctEmail}`,
    },
  }
}

async function runStatus(
  workflow: Workflow,
  email: InboundEmail,
  identity: NoteStatusExtraction,
  deps: WorkflowDeps,
  mode: Mode
): Promise<Ran> {
  const change = await ownNewAddress(email, deps)
  if (change) {
    return {
      workflow: { tag: 'wrong_email', by: 'rule' },
      extracted: { ...identity, ...change },
      ...(await runWrongEmail(email, identity, change, deps)),
    }
  }
  return {
    workflow,
    extracted: identity,
    ...(await runNoteStatus(email, identity, deps, mode)),
  }
}

async function runTag(
  workflow: Workflow,
  modelTag: IntentTag | null,
  email: InboundEmail,
  deps: WorkflowDeps,
  mode: Mode
): Promise<Ran> {
  const { tag } = workflow
  if (isDateTag(tag)) return runDates(tag, email, deps, workflow.by)
  switch (tag) {
    case 'accommodations':
    case 'denied_followup':
    case 'duplicate_submission':
    case 'general_question':
      return { workflow, ...(await runReplyOnly(tag, email, deps)) }
    case 'note_status':
      return runStatus(workflow, email, await deps.extract(email), deps, mode)
    case 'wrong_email': {
      const extracted = await deps.extract(email)
      const change = await deps.extractEmailChange(email)
      const result = await runWrongEmail(email, extracted, change, deps)
      return { workflow, extracted: { ...extracted, ...change }, ...result }
    }
  }
  if (isReissueTag(tag)) {
    const extracted = await deps.extract(email)
    if (await ownNewAddress(email, deps)) {
      const reason = 'asks for a corrected note and gives another email address'
      return { workflow, extracted, actions: [], reply: null, toJason: { reason } }
    }
    const correction = await deps.extractCorrection(email)
    const result = await runReissue(tag, email, extracted, correction, deps, mode)
    return { workflow, extracted: { ...extracted, ...correction }, ...result }
  }
  if (isQueueTag(tag)) {
    const identity = await deps.extract(email)
    const details = await deps.extractRequest(email)
    const missingNote = tag === 'refund' && (await neverArrived(email, identity, details, deps))
    if (missingNote || asksStatusInstead(email, modelTag, details)) {
      const status: Workflow = { tag: 'note_status', by: 'rule' }
      const ran = await runStatus(status, email, identity, deps, mode)
      if (!missingNote || details.refundRequest === 'not_asking') return ran
      return resendAndRefund(ran, workflow, email, identity, details, deps)
    }
    const result = await runQueueRequest(tag, email, identity, details, deps)
    return { workflow, extracted: { ...identity, ...details }, ...result }
  }
  return {
    workflow: null,
    extracted: null,
    actions: [],
    reply: null,
    toJason: { reason: 'no workflow' },
  }
}
