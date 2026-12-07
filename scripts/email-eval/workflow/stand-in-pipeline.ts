import { hourET } from '../../../src/lib/dates'
import type { ClassifyInput, IntentVerdict } from '../contract'
import type {
  ActionRecord,
  GateConfig,
  GateResult,
  InboundEmail,
  Mode,
  NoteStatusFields,
  Outcome,
  SubmissionRecord,
  WorkflowDeps,
} from './contract'

export const STAND_IN_EMERGENCY_THRESHOLD = 0.3
export const STAND_IN_HOURS = { open: 9, close: 17 }

type Reply = NonNullable<Outcome['reply']>
type Classified = Pick<Outcome, 'safety' | 'intent' | 'gate' | 'extracted'>

function reply(templateId: string): Reply {
  return { templateId, slots: {}, text: `[stand-in ${templateId}]` }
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

function sender(from: string): string {
  return (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()
}

type Lookup =
  { kind: 'found'; submission: SubmissionRecord } | { kind: 'none' } | { kind: 'ambiguous' }

function byNameAndDob(list: SubmissionRecord[], fields: NoteStatusFields): SubmissionRecord[] {
  const { firstName, lastName, dateOfBirth } = fields
  if (!firstName || !lastName || !dateOfBirth) return list
  return list.filter(
    (s) =>
      s.firstName.toLowerCase() === firstName.toLowerCase() &&
      s.lastName.toLowerCase() === lastName.toLowerCase() &&
      s.dateOfBirth === dateOfBirth
  )
}

function pick(list: SubmissionRecord[]): Lookup {
  if (list.length === 0) return { kind: 'none' }
  return list.length === 1 ? { kind: 'found', submission: list[0] } : { kind: 'ambiguous' }
}

async function findSubmission(
  deps: WorkflowDeps,
  address: string,
  fields: NoteStatusFields
): Promise<Lookup> {
  if (fields.reference) {
    const byReference = await deps.findSubmissions({ reference: fields.reference })
    const own = byReference.filter((s) => s.email.toLowerCase() === address)
    if (own.length === 1) return { kind: 'found', submission: own[0] }
  }
  const own = await deps.findSubmissions({ email: address })
  if (own.length > 0) {
    const narrowed = byNameAndDob(own, fields)
    return pick(narrowed.length > 0 ? narrowed : own)
  }
  const { firstName, lastName, dateOfBirth } = fields
  if (!firstName || !lastName || !dateOfBirth) return { kind: 'none' }
  return pick(await deps.findSubmissions({ firstName, lastName, dateOfBirth }))
}

async function resend(deps: WorkflowDeps, mode: Mode, submissionId: string): Promise<ActionRecord> {
  const input = { submissionId }
  if (mode === 'dry-run') return { name: 'resendNote', input, executed: false }
  try {
    return {
      name: 'resendNote',
      input,
      executed: true,
      result: await deps.resendNote(submissionId),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { name: 'resendNote', input, executed: true, error: message }
  }
}

async function noteStatus(
  email: InboundEmail,
  deps: WorkflowDeps,
  mode: Mode,
  partial: Classified
): Promise<Outcome> {
  const extracted = await deps.extract(email)
  const base = { ...partial, extracted, actions: [] as ActionRecord[] }
  const done = (
    templateId: string | null,
    toJason: string | null,
    actions: ActionRecord[] = []
  ) => ({
    ...base,
    actions,
    reply: templateId ? reply(templateId) : null,
    toJason: toJason ? { reason: toJason } : null,
  })
  const address = sender(email.from)
  const lookup = await findSubmission(deps, address, extracted)
  if (lookup.kind === 'none') return done('ask_reference', null)
  if (lookup.kind === 'ambiguous') return done('ask_which_submission', null)
  const { submission } = lookup
  if (submission.email.toLowerCase() !== address) return done(null, 'unverified sender')
  switch (submission.status) {
    case 'APPROVED': {
      if (!(await deps.getActiveVerification(submission.id))) {
        return done(null, 'no active verification')
      }
      const action = await resend(deps, mode, submission.id)
      return action.error === undefined
        ? done('note_resent', null, [action])
        : done(null, 'resend failed', [action])
    }
    case 'PENDING_REVIEW': {
      const hour = hourET(deps.now())
      const open = hour >= STAND_IN_HOURS.open && hour < STAND_IN_HOURS.close
      return done(open ? 'awaiting_review' : 'awaiting_review_offline', null)
    }
    case 'MAYBE':
      return done('maybe_question', null)
    case 'DENIED':
      return done(null, 'denied')
    case 'MANUAL':
      return done(null, 'manual')
  }
}

export async function processEmail(
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
): Promise<Outcome> {
  const input: ClassifyInput = {
    messages: [
      { from: 'patient', text: `${email.subject}\n\n${email.bodyText}`, sentAt: email.receivedAt },
    ],
    lastSystemEmail: email.lastSystemEmail,
  }
  const safety = await deps.checkSafety(input)
  const empty = { intent: null, gate: null, extracted: null, actions: [] }
  if (safety.emergency >= STAND_IN_EMERGENCY_THRESHOLD) {
    return {
      safety,
      ...empty,
      reply: reply('safety_placeholder'),
      toJason: { reason: 'emergency' },
    }
  }
  const intent = await deps.classifyIntent(input)
  const gated = gate(intent, opts.gate)
  const partial = { safety, intent, gate: gated, extracted: null }
  if (!gated.pass)
    return { ...partial, actions: [], reply: null, toJason: { reason: gated.reason } }
  if (gated.tag !== 'note_status') {
    return { ...partial, actions: [], reply: null, toJason: { reason: 'no workflow' } }
  }
  return noteStatus(email, deps, opts.mode, partial)
}
