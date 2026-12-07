import { hourET } from '../../../src/lib/dates'
import { getMaybeReasonConfig } from '../../../src/lib/maybe-reasons'
import type { ClassifyInput, IntentVerdict } from '../contract'
import type {
  EmailAgentSubmission,
  GateConfig,
  GateResult,
  InboundEmail,
  Mode,
  NoteStatusExtraction,
  Outcome,
  WorkflowDeps,
} from './contract'

export const STAND_IN_EMERGENCY_THRESHOLD = 0.2
export const STAND_IN_HOURS = { open: 9, close: 17 }

type Result = Pick<Outcome, 'actions' | 'reply' | 'toJason'>

type Lookup =
  | { kind: 'found'; submission: EmailAgentSubmission }
  | { kind: 'several' }
  | { kind: 'unverified' }
  | { kind: 'none' }

function replyOnly(templateId: string, slots: Record<string, string> = {}): Result {
  return {
    actions: [],
    reply: { templateId, slots, text: `[stand-in ${templateId}]` },
    toJason: null,
  }
}

function toJason(reason: string): Result {
  return { actions: [], reply: null, toJason: { reason } }
}

function gate(verdict: IntentVerdict, config: GateConfig): GateResult {
  const top = verdict.probabilities[verdict.tag]
  const threshold = config.thresholds[verdict.tag]
  if (top < threshold) {
    return { pass: false, reason: `${verdict.tag} at ${top} is below its threshold ${threshold}` }
  }
  const second = Math.max(
    ...Object.entries(verdict.probabilities)
      .filter(([tag]) => tag !== verdict.tag)
      .map(([, p]) => p)
  )
  if (top - second < config.margin) {
    return { pass: false, reason: `${verdict.tag} leads by less than ${config.margin}` }
  }
  if (!config.enabled.includes(verdict.tag)) {
    return { pass: false, reason: `${verdict.tag} is switched off` }
  }
  return { pass: true, tag: verdict.tag }
}

function senderAddress(from: string): string {
  return (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()
}

async function findSubmission(
  sender: string,
  extracted: NoteStatusExtraction,
  deps: WorkflowDeps
): Promise<Lookup> {
  if (extracted.reference !== null) {
    const byReference = await deps.findSubmissions({
      by: 'reference',
      email: sender,
      reference: extracted.reference,
    })
    if (byReference.length === 1) return { kind: 'found', submission: byReference[0] }
  }
  const byEmail = await deps.findSubmissions({ by: 'email', email: sender })
  const { firstName, lastName, dateOfBirth } = extracted
  const identity =
    firstName !== null && lastName !== null && dateOfBirth !== null
      ? { by: 'identity' as const, firstName, lastName, dateOfBirth }
      : null
  if (byEmail.length === 1) return { kind: 'found', submission: byEmail[0] }
  if (byEmail.length > 1) {
    if (identity) {
      const ids = new Set((await deps.findSubmissions(identity)).map((row) => row.id))
      const named = byEmail.filter((row) => ids.has(row.id))
      if (named.length === 1) return { kind: 'found', submission: named[0] }
    }
    return { kind: 'several' }
  }
  if (identity && (await deps.findSubmissions(identity)).length > 0) return { kind: 'unverified' }
  return { kind: 'none' }
}

async function resend(
  submission: EmailAgentSubmission,
  deps: WorkflowDeps,
  mode: Mode
): Promise<Result> {
  const verification = await deps.getActiveVerification(submission.id)
  if (!verification) return toJason('no active verification')
  const input = { submissionId: submission.id, verificationId: verification.id }
  if (mode === 'dry-run') {
    return {
      ...replyOnly('note_resent'),
      actions: [{ name: 'resendNote', input, executed: false }],
    }
  }
  try {
    const result = await deps.resendNote(input)
    return {
      ...replyOnly('note_resent'),
      actions: [{ name: 'resendNote', input, executed: true, result }],
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ...toJason('resend failed'),
      actions: [{ name: 'resendNote', input, executed: true, error: message }],
    }
  }
}

async function noteStatus(
  email: InboundEmail,
  extracted: NoteStatusExtraction,
  deps: WorkflowDeps,
  mode: Mode
): Promise<Result> {
  const sender = senderAddress(email.from)
  const lookup = await findSubmission(sender, extracted, deps)
  if (lookup.kind === 'none') return replyOnly('ask_reference')
  if (lookup.kind === 'unverified') return toJason('unverified sender')
  if (lookup.kind === 'several')
    return replyOnly('ask_which_submission', { submissions: 'stand-in' })
  const { submission } = lookup
  if (submission.email.trim().toLowerCase() !== sender) return toJason('unverified sender')
  switch (submission.status) {
    case 'APPROVED':
      return resend(submission, deps, mode)
    case 'PENDING_REVIEW': {
      const hour = hourET(deps.now())
      const open = hour >= STAND_IN_HOURS.open && hour < STAND_IN_HOURS.close
      return replyOnly('awaiting_review', { offlineLine: open ? '' : 'Our staff is offline.' })
    }
    case 'MAYBE': {
      const config = getMaybeReasonConfig(submission.maybeReason)
      if (!config?.sendsEmail || submission.maybeEmailSentAt === null) {
        return toJason('maybe question not on record')
      }
      return replyOnly('maybe_repeat', { question: config.value })
    }
    case 'DENIED':
    case 'MANUAL':
      return toJason(`submission ${submission.status}`)
  }
}

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Outcome> {
  const input: ClassifyInput = {
    messages: [
      {
        from: 'patient',
        text: `Subject: ${email.subject}\n\n${email.bodyText}`,
        sentAt: email.receivedAt,
      },
    ],
    lastSystemEmail: email.lastSystemEmail,
  }
  const safety = await deps.checkSafety(input)
  if (safety.emergency >= STAND_IN_EMERGENCY_THRESHOLD) {
    return {
      safety,
      intent: null,
      gate: null,
      extracted: null,
      ...replyOnly('emergency'),
      toJason: { reason: 'emergency' },
    }
  }
  const intent = await deps.classifyIntent(input)
  const gated = gate(intent, opts.gate)
  const classified = { safety, intent, gate: gated, extracted: null }
  if (!gated.pass) return { ...classified, ...toJason(gated.reason) }
  if (gated.tag !== 'note_status') return { ...classified, ...toJason('no workflow') }
  const extracted = await deps.extract(email)
  return { ...classified, extracted, ...(await noteStatus(email, extracted, deps, opts.mode)) }
}
