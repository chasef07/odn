import {
  findActiveNoteVerification,
  findEmailAgentSubmissionsByEmail,
  findEmailAgentSubmissionsByIdentity,
  findEmailAgentSubmissionsByReference,
} from '@/db/email-agent'
import { now, utcDateFromDateOnly } from '@/lib/dates'
import {
  checkSafety,
  classifyIntent,
  gate,
  type ClassifyInput,
  type GateConfig,
} from '@/lib/email-agent/classify'
import { findSubmissionById } from '@/db/submissions'
import { reissueNote } from './actions/reissue-note'
import { resendNote } from './actions/resend-note'
import { extractCorrection } from './extract-correction'
import { extractNoteStatus } from './extract'
import { extractRequestDetails } from './extract-request'
import { extractReplyDetails } from './extract-reply'
import { selectFaqEntries } from './faq'
import { renderTemplate, type TemplateId } from './templates'
import type {
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  QueueRequest,
  SendPatientEmail,
  SubmissionQuery,
  WorkflowDeps,
} from './types'
import { runNoteStatus } from './workflows/note-status'
import { QUEUE_ASKS, runQueueRequest } from './workflows/queue'
import { runReplyOnly } from './workflows/reply-only'
import { isReissueTag, runReissue } from './workflows/reissue'

export type {
  ActionRecord,
  CaseRequest,
  EmailAttachment,
  HistoryMessage,
  InboundEmail,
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
    selectFaqEntries,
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
]

type Decided = Omit<Outcome, 'queue' | 'patientCase'> & { queue?: QueueRequest | null }

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Outcome> {
  return handOff(email, await decide(email, deps, opts))
}

function handOff(email: InboundEmail, decided: Decided): Outcome {
  const queue = decided.queue ?? (decided.toJason ? review(email, decided.toJason.reason) : null)
  return { ...decided, queue, patientCase: { status: caseStatus(decided, queue) } }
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

async function decide(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Decided> {
  const input = classifyInput(email)
  const safety = await deps.checkSafety(input)
  const empty = { intent: null, gate: null, extracted: null, actions: [] }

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
  const classified = { safety, intent, gate: gated, extracted: null, actions: [], reply: null }

  if (!gated.pass) return { ...classified, toJason: { reason: gated.reason } }

  switch (gated.tag) {
    case 'issue_or_eval_date':
    case 'date_over_7_days':
    case 'accommodations':
    case 'denied_followup':
    case 'duplicate_submission':
    case 'general_question':
      return { safety, intent, gate: gated, ...(await runReplyOnly(gated.tag, email, deps)) }
  }
  if (isReissueTag(gated.tag)) {
    const extracted = await deps.extract(email)
    const correction = await deps.extractCorrection(email)
    const result = await runReissue(gated.tag, email, extracted, correction, deps, opts.mode)
    return { safety, intent, gate: gated, extracted: { ...extracted, ...correction }, ...result }
  }

  switch (gated.tag) {
    case 'note_status': {
      const extracted = await deps.extract(email)
      const result = await runNoteStatus(email, extracted, deps, opts.mode)
      return { safety, intent, gate: gated, extracted, ...result }
    }
    case 'extension':
    case 'dates_wrong':
    case 'diagnosis_change':
    case 'refund':
    case 'maybe_reply':
    case 'employer_declined':
    case 'form':
    case 'under_18': {
      const identity = await deps.extract(email)
      const details = await deps.extractRequest(email)
      const result = await runQueueRequest(gated.tag, email, identity, details, deps)
      return { safety, intent, gate: gated, extracted: { ...identity, ...details }, ...result }
    }
    default:
      return { ...classified, toJason: { reason: 'no workflow' } }
  }
}
