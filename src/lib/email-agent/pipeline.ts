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
import { resendNote } from './actions/resend-note'
import { extractNoteStatus } from './extract'
import { extractRequestDetails } from './extract-request'
import { renderTemplate, type TemplateId } from './templates'
import type {
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  QueueRequest,
  SubmissionQuery,
  WorkflowDeps,
} from './types'
import { runNoteStatus } from './workflows/note-status'
import { QUEUE_ASKS, runQueueRequest } from './workflows/queue'

export type {
  ActionRecord,
  EmailAttachment,
  HistoryMessage,
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  QueueRequest,
  ResendNoteInput,
  ResendNoteResult,
  SubmissionQuery,
  WorkflowDeps,
} from './types'

export const EMERGENCY_THRESHOLD = 0.2

export function liveDeps(): WorkflowDeps {
  return {
    checkSafety: (input) => checkSafety(input),
    classifyIntent: (input) => classifyIntent(input),
    extract: extractNoteStatus,
    extractRequest: extractRequestDetails,
    findSubmissions: findSubmissionsFor,
    getActiveVerification: findActiveNoteVerification,
    resendNote,
    now,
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
