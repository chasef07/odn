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
import { renderTemplate } from './templates'
import type { InboundEmail, Mode, Outcome, SubmissionQuery, WorkflowDeps } from './types'
import { runNoteStatus } from './workflows/note-status'

export type {
  ActionRecord,
  InboundEmail,
  Mode,
  Outcome,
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
      {
        from: 'patient',
        text: `Subject: ${email.subject}\n\n${email.bodyText}`,
        sentAt: email.receivedAt,
      },
    ],
    lastSystemEmail: email.lastSystemEmail,
  }
}

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Outcome> {
  const input = classifyInput(email)
  const safety = await deps.checkSafety(input)
  const empty = { intent: null, gate: null, extracted: null, actions: [] }

  if (safety.emergency >= EMERGENCY_THRESHOLD) {
    return {
      safety,
      ...empty,
      reply: renderTemplate('emergency_placeholder'),
      toJason: { reason: 'emergency' },
    }
  }

  const intent = await deps.classifyIntent(input)
  const gated = gate(intent, opts.gate)
  const classified = { safety, intent, gate: gated, extracted: null, actions: [], reply: null }

  if (!gated.pass) return { ...classified, toJason: { reason: gated.reason } }
  if (gated.tag !== 'note_status') return { ...classified, toJason: { reason: 'no workflow' } }

  const extracted = await deps.extract(email)
  const result = await runNoteStatus(email, extracted, deps, opts.mode)
  return { safety, intent, gate: gated, extracted, ...result }
}
