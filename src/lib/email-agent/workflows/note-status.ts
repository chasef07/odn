import type { EmailAgentSubmission } from '@/db/email-agent'
import { refundState } from '@/db/submission-lifecycle'
import { SubmissionStatus } from '@/db/types'
import { formatDateOnly, instantOf, todayET } from '@/lib/dates'
import type { IntentTag } from '@/lib/email-agent/classify'
import { maybeOnlyUpdatesPatient, maybeQuestionText } from '@/lib/maybe-reasons'
import type { PatientSnapshot } from '@/db/patient-snapshot'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import { hasSent } from '../communicate'
import type { NoteStatusExtraction } from '../extract'
import { renderTemplate, type Reply } from '../templates'
import type { ActionRecord, InboundEmail, Mode, WorkflowDeps, WorkflowResult } from '../types'
import { CHANGES_NOTE_ALONE, pickOrder, referencedOrders, submissionReference } from './match-order'

export { REFERENCE_LENGTH, submissionReference } from './match-order'

type Lookup =
  | { kind: 'found'; submission: EmailAgentSubmission }
  | { kind: 'several'; submissions: EmailAgentSubmission[] }
  | { kind: 'named'; submissions: EmailAgentSubmission[] }
  | { kind: 'none'; identityMatchedElsewhere: boolean }

export function senderAddress(from: string): string {
  const bracketed = /<([^<>]+)>\s*$/.exec(from)
  return (bracketed ? bracketed[1] : from).trim().toLowerCase()
}

export type Verification =
  { verified: true; submission: EmailAgentSubmission } | { verified: false; result: WorkflowResult }

export async function verifySender(
  email: InboundEmail,
  extracted: NoteStatusExtraction,
  deps: WorkflowDeps,
  tag: IntentTag
): Promise<Verification> {
  const sender = senderAddress(email.from)
  const lookup = await findSubmission(email, extracted, deps, tag)

  if (lookup.kind === 'none') {
    const reply =
      extracted.reference === null
        ? renderTemplate('ask_reference')
        : renderTemplate('reference_not_found', { reference: `#${extracted.reference}` })
    if (alreadyAsked(email, reply)) return { verified: false, result: askedAgain(reply) }
    return {
      verified: false,
      result: {
        actions: [],
        reply,
        toJason: lookup.identityMatchedElsewhere ? { reason: 'unverified sender' } : null,
      },
    }
  }
  if (lookup.kind === 'named') return { verified: false, result: severalNamed(lookup.submissions) }
  if (lookup.kind === 'several') {
    const reply = renderTemplate('ask_which_submission', {
      submissions: listSubmissions(lookup.submissions),
    })
    if (alreadyAsked(email, reply)) return { verified: false, result: askedAgain(reply) }
    return { verified: false, result: { actions: [], reply, toJason: null } }
  }

  const { submission } = lookup
  if (submission.email.trim().toLowerCase() !== sender) {
    return { verified: false, result: toJason('unverified sender') }
  }
  return { verified: true, submission }
}

function severalNamed(named: EmailAgentSubmission[]): WorkflowResult {
  const references = named.map((row) => `#${submissionReference(row.id)}`).join(', ')
  const reason = `patient named ${named.length} requests: ${references}`
  return {
    ...replyOnly('queued_review'),
    queue: {
      kind: 'REVIEW',
      submissionId: named[0].id,
      proposed: { references },
      summary: `Patient named ${named.length} requests: ${references}`,
      reason,
    },
  }
}

function alreadyAsked(email: InboundEmail, reply: Reply): boolean {
  return (email.history ?? []).some(
    (message) => message.from === 'us' && message.text === reply.text
  )
}

function askedAgain(reply: Reply): WorkflowResult {
  return toJason(`patient already answered ${reply.templateId} and is still not matched`)
}

export async function runNoteStatus(
  email: InboundEmail,
  extracted: NoteStatusExtraction,
  deps: WorkflowDeps,
  mode: Mode
): Promise<WorkflowResult> {
  const verification = await verifySender(email, extracted, deps, 'note_status')
  if (!verification.verified) return verification.result
  const { submission } = verification
  return { ...(await answerStatus(email, submission, deps, mode)), submissionId: submission.id }
}

async function answerStatus(
  email: InboundEmail,
  submission: EmailAgentSubmission,
  deps: WorkflowDeps,
  mode: Mode
): Promise<WorkflowResult> {
  switch (submission.status) {
    case SubmissionStatus.APPROVED: {
      if (refundState(submission.stripeRefundId) !== 'none') {
        return replyOnly('refund_already_started')
      }
      if (requestOpen(email.snapshot)) {
        return (await deps.addsNothing(email)) >= ADDS_NOTHING_THRESHOLD
          ? replyOnly('still_reviewing')
          : wroteAgain(email, submission)
      }
      if ((await deps.noteUnwanted(email)) >= NOTE_UNWANTED_THRESHOLD) {
        return toJason('patient has the note already, or wants something else')
      }
      return resend(submission, deps, mode)
    }
    case SubmissionStatus.PENDING_REVIEW:
      return answerWhileReviewing(email, submission, deps)
    case SubmissionStatus.MAYBE:
      return maybeOnlyUpdatesPatient(submission.maybeReason)
        ? answerWhileReviewing(email, submission, deps)
        : repeatMaybeQuestion(submission)
    case SubmissionStatus.DENIED:
    case SubmissionStatus.MANUAL:
      return toJason(`submission ${submission.status}`)
  }
}

export const ADDS_NOTHING_THRESHOLD = 0.8

const NOTE_UNWANTED_THRESHOLD = 0.7

export async function answerWhileReviewing(
  email: InboundEmail,
  submission: EmailAgentSubmission,
  deps: WorkflowDeps
): Promise<WorkflowResult> {
  if (submission.status === SubmissionStatus.PENDING_REVIEW && !hasSent(email, 'awaiting_review')) {
    return replyOnly('awaiting_review')
  }
  if ((await deps.addsNothing(email)) >= ADDS_NOTHING_THRESHOLD) return replyOnly('still_reviewing')
  return wroteAgain(email, submission)
}

function wroteAgain(email: InboundEmail, submission: EmailAgentSubmission): WorkflowResult {
  return {
    ...replyOnly('queued_while_reviewing'),
    queue: {
      kind: 'REVIEW',
      submissionId: submission.id,
      proposed: {},
      summary: email.subject.trim() === '' ? '(no subject)' : email.subject.trim(),
      reason: PATIENT_WROTE_AGAIN_REASON,
    },
  }
}

async function findSubmission(
  email: InboundEmail,
  extracted: NoteStatusExtraction,
  deps: WorkflowDeps,
  tag: IntentTag
): Promise<Lookup> {
  const sender = senderAddress(email.from)
  const byEmail = await deps.findSubmissions({ by: 'email', email: sender })
  const named = referencedOrders(byEmail, email)
  if (named.length === 1) return { kind: 'found', submission: named[0] }
  if (named.length > 1) return { kind: 'named', submissions: named }

  if (extracted.reference !== null) {
    const byReference = await deps.findSubmissions({
      by: 'reference',
      email: sender,
      reference: extracted.reference,
    })
    if (byReference.length === 1) return { kind: 'found', submission: byReference[0] }
    if (byReference.length > 1) return { kind: 'several', submissions: byReference }
    return { kind: 'none', identityMatchedElsewhere: false }
  }

  const { firstName, lastName, dateOfBirth } = extracted
  const identity =
    firstName !== null && lastName !== null && dateOfBirth !== null
      ? { by: 'identity' as const, firstName, lastName, dateOfBirth }
      : null

  if (byEmail.length === 1) return { kind: 'found', submission: byEmail[0] }
  if (byEmail.length > 1) {
    if (identity) {
      const ids = new Set((await deps.findSubmissions(identity)).map((row) => row.id))
      const identified = byEmail.filter((row) => ids.has(row.id))
      if (identified.length === 1) return { kind: 'found', submission: identified[0] }
    }
    const picked = CHANGES_NOTE_ALONE.includes(tag) ? null : pickOrder(byEmail, email, tag)
    if (picked) return { kind: 'found', submission: picked }
    return { kind: 'several', submissions: byEmail }
  }

  const matchedElsewhere = identity !== null && (await deps.findSubmissions(identity)).length > 0
  return { kind: 'none', identityMatchedElsewhere: matchedElsewhere }
}

async function resend(
  submission: EmailAgentSubmission,
  deps: WorkflowDeps,
  mode: Mode
): Promise<WorkflowResult> {
  const verification = await deps.getActiveVerification(submission.id)
  if (!verification) return toJason('no active verification')

  const input = { submissionId: submission.id, verificationId: verification.id }
  if (mode === 'dry-run') {
    return {
      actions: [{ name: 'resendNote', input, executed: false }],
      reply: renderTemplate('note_resent', { email: submission.email }),
      toJason: null,
    }
  }

  try {
    const result = await deps.resendNote(input)
    return {
      actions: [{ name: 'resendNote', input, executed: true, result }],
      reply: renderTemplate('note_resent', { email: submission.email }),
      toJason: null,
    }
  } catch (error) {
    const action: ActionRecord = {
      name: 'resendNote',
      input,
      executed: true,
      error: error instanceof Error ? error.message : String(error),
    }
    return { actions: [action], reply: null, toJason: { reason: 'resend failed' } }
  }
}

export function requestOpen(snapshot: PatientSnapshot | undefined): boolean {
  return (snapshot?.openCases ?? []).some((found) => found.openRequests.length > 0)
}

export function repeatMaybeQuestion(submission: EmailAgentSubmission): WorkflowResult {
  if (maybeOnlyUpdatesPatient(submission.maybeReason)) return replyOnly('still_reviewing')
  const question = maybeQuestionText(submission)
  if (question === null) return toJason('maybe question not on record')
  return replyOnly('maybe_repeat', { question })
}

export function listSubmissions(submissions: EmailAgentSubmission[]): string {
  return submissions
    .map(
      (row) =>
        `#${submissionReference(row.id)}, submitted ${formatDateOnly(todayET(instantOf(row.createdAt)))}`
    )
    .join('\n')
}

export function replyOnly(...args: Parameters<typeof renderTemplate>): WorkflowResult {
  return { actions: [], reply: renderTemplate(...args), toJason: null }
}

export function toJason(reason: string): WorkflowResult {
  return { actions: [], reply: null, toJason: { reason } }
}
