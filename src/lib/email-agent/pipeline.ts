import {
  findActiveNoteVerification,
  findEmailAgentSubmissionsByEmail,
  findEmailAgentSubmissionsByIdentity,
  findEmailAgentSubmissionsByReference,
} from '@/db/email-agent'
import { now, utcDateFromDateOnly } from '@/lib/dates'
import {
  DATE_TAGS,
  checkSafety,
  classifyIntent,
  gate,
  judgeKnowledge,
  type ClassifyInput,
  type GateConfig,
  type GateResult,
  type IntentTag,
} from '@/lib/email-agent/classify'
import { findSubmissionById } from '@/db/submissions'
import { reissueNote } from './actions/reissue-note'
import { resendNote } from './actions/resend-note'
import { extractCorrection } from './extract-correction'
import { extractNoteStatus } from './extract'
import { extractRequestDetails } from './extract-request'
import { extractReplyDetails } from './extract-reply'
import { answerFromKnowledge, clarifyingQuestion, refuseQuestion } from './knowledge'
import { KNOWLEDGE_BASE } from './knowledge-base'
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
import { runNoteStatus } from './workflows/note-status'
import { QUEUE_ASKS, isQueueTag, runQueueRequest } from './workflows/queue'
import { runReplyOnly, writeFromKnowledge } from './workflows/reply-only'
import { isReissueTag, runReissue } from './workflows/reissue'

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
    judgeKnowledge: (email) => judgeKnowledge(classifyInput(email), KNOWLEDGE_BASE),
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
      ...(email.history ?? []),
      {
        from: 'patient',
        text: `Subject: ${email.subject}\n\n${email.bodyText}`,
        sentAt: email.receivedAt,
      },
    ],
    lastSystemEmail: email.lastSystemEmail,
  }
}

export const ASKS_PATIENT: readonly TemplateId[] = [
  'ask_reference',
  'ask_which_submission',
  'maybe_repeat',
  ...QUEUE_ASKS,
  'not_able_to_include',
  'duplicate_check',
  'ask_new_dob',
  'ask_guardian',
  'ask_new_purpose',
  'ask_corrected_name',
  'clarify',
]

const ANSWERED_BY_WORKFLOW: readonly TemplateId[] = ASKS_PATIENT.filter(
  (id) => !['not_able_to_include', 'duplicate_check', 'clarify'].includes(id)
)

const FOLLOW_UP_TAGS: readonly IntentTag[] = ['note_status', 'other']

type Decided = Omit<Outcome, 'queue' | 'patientCase' | 'knowledgeGap'> & {
  queue?: QueueRequest | null
  knowledgeGap?: KnowledgeGap | null
}

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Outcome> {
  return handOff(email, await decide(email, deps, opts))
}

function handOff(email: InboundEmail, decided: Decided): Outcome {
  const queue = decided.queue ?? (decided.toJason ? review(email, decided.toJason.reason) : null)
  return {
    ...decided,
    queue,
    knowledgeGap: decided.knowledgeGap ?? null,
    patientCase: { status: caseStatus(decided, queue) },
  }
}

function review(email: InboundEmail, reason: string): QueueRequest {
  return {
    kind: 'REVIEW',
    submissionId: null,
    proposed: {},
    summary: email.subject.trim() === '' ? '(no subject)' : email.subject.trim(),
    reason,
  }
}

function caseStatus(decided: Decided, queue: QueueRequest | null): PatientCaseStatus {
  if (queue) return 'WAITING_DOCTOR'
  if (decided.reply && ASKS_PATIENT.includes(decided.reply.templateId)) return 'WAITING_PATIENT'
  return 'OPEN'
}

type Route =
  | { kind: 'workflow'; workflow: Workflow }
  | { kind: 'pending'; workflow: Workflow }
  | { kind: 'unsure'; reason: string }
  | { kind: 'off'; reason: string }

function changesNote(tag: IntentTag): boolean {
  return isQueueTag(tag) || isReissueTag(tag) || isDateTag(tag)
}

export function route(email: InboundEmail, gated: GateResult): Route {
  const state = email.caseState
  const caseTag = state?.tag ?? null
  if (caseTag !== null && (email.requests ?? []).some((r) => r.status === 'PENDING')) {
    if (
      !gated.pass ||
      FOLLOW_UP_TAGS.includes(gated.tag) ||
      (gated.tag === caseTag && changesNote(caseTag))
    ) {
      return { kind: 'pending', workflow: { tag: caseTag, by: 'case' } }
    }
  }
  if (
    caseTag !== null &&
    state?.status === 'WAITING_PATIENT' &&
    state.lastReply !== null &&
    ANSWERED_BY_WORKFLOW.includes(state.lastReply)
  ) {
    const tag = state.lastReply === 'maybe_repeat' ? 'maybe_reply' : caseTag
    return { kind: 'workflow', workflow: { tag, by: 'case' } }
  }
  if (email.lastSystemEmail === 'maybe' && caseTag === null && !gated.pass) {
    return { kind: 'workflow', workflow: { tag: 'maybe_reply', by: 'case' } }
  }
  if (gated.pass) return { kind: 'workflow', workflow: { tag: gated.tag, by: 'model' } }
  return { kind: gated.unsure ? 'unsure' : 'off', reason: gated.reason }
}

async function decide(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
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
    }
  }

  const intent = await deps.classifyIntent(input)
  const gated = gate(intent, opts.gate)
  const classified = { safety, intent, gate: gated }
  const routed = route(email, gated)

  if (routed.kind === 'pending') {
    return {
      ...classified,
      workflow: routed.workflow,
      extracted: null,
      actions: [],
      reply: renderTemplate('request_pending'),
      toJason: null,
    }
  }
  if (routed.kind === 'workflow') {
    return { ...classified, ...(await runWorkflow(routed.workflow, email, deps, opts.mode)) }
  }
  const unclear = routed.kind === 'unsure' || intent.tag === 'other'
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

type Ran = Omit<Decided, 'safety' | 'intent' | 'gate'>

async function clarifyOrHandOff(
  email: InboundEmail,
  reason: string,
  deps: WorkflowDeps
): Promise<Ran> {
  const nothing = { workflow: null, extracted: null, actions: [], reply: null }
  if (email.caseState?.lastReply === 'clarify') {
    return {
      ...nothing,
      toJason: { reason: `still unclear after a clarifying question: ${reason}` },
    }
  }
  const question = await deps.clarify(email)
  const refused = refuseQuestion(question, email)
  if (refused) {
    return { ...nothing, toJason: { reason: `${reason}; clarifying question refused: ${refused}` } }
  }
  return { ...nothing, reply: renderTemplate('clarify', { question }), toJason: null }
}

function isDateTag(tag: IntentTag): tag is DateTag {
  return (DATE_TAGS as readonly IntentTag[]).includes(tag)
}

async function runWorkflow(
  workflow: Workflow,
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
    case 'note_status': {
      const extracted = await deps.extract(email)
      return { workflow, extracted, ...(await runNoteStatus(email, extracted, deps, mode)) }
    }
  }
  if (isReissueTag(tag)) {
    const extracted = await deps.extract(email)
    const correction = await deps.extractCorrection(email)
    const result = await runReissue(tag, email, extracted, correction, deps, mode)
    return { workflow, extracted: { ...extracted, ...correction }, ...result }
  }
  if (isQueueTag(tag)) {
    const identity = await deps.extract(email)
    const details = await deps.extractRequest(email)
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
