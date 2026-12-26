import {
  PATIENT_WROTE_AGAIN_REASON,
  REFUND_ASKED_NOTE,
  REFUND_MENTIONED_NOTE,
} from '@/db/support-case-lifecycle'
import { logger } from '@/lib/logger'
import type { IntentTag } from './classify'
import { TAG_LABELS } from './labels'
import { NO_DETAILS, type RequestDetails } from './extract-request'
import { REPLY_EFFECT } from './reply-effects'
import { renderTemplate, type TemplateId } from './templates'
import type {
  InboundEmail,
  Outcome,
  QueueRequest,
  Workflow,
  WorkflowDeps,
  WorkflowResult,
} from './types'
import { mentionsRefund, runQueueRequest, wantsRefund, withDeclinedRefund } from './workflows/queue'

export const REFUND_ASKED_REASON = 'patient asked for a refund'

const REFUND_TAGS: readonly IntentTag[] = ['refund', 'employer_declined']

export const ASKS_NOTHING: readonly IntentTag[] = [
  'note_status',
  'general_question',
  'not_patient',
  'other',
]

const REFUSALS: readonly TemplateId[] = [
  'cannot_modify',
  'cannot_excuse',
  'diagnosis_not_added',
  'denied_restate',
]

export type Settled = Omit<WorkflowResult, 'queue'> & {
  queue: QueueRequest | null
  workflow: Workflow | null
  extracted: Outcome['extracted']
  intent: Outcome['intent']
  gate: Outcome['gate']
}

type AsReview = (reason: string) => QueueRequest

export function withNote(item: QueueRequest, note: string | null): QueueRequest {
  return note === null ? item : { ...item, summary: `${item.summary}. ${note}` }
}

function noted(item: QueueRequest, note: string): QueueRequest {
  return { ...item, summary: `${item.summary}; ${note}` }
}

function surelyRefund({ intent, gate }: Settled): boolean {
  return intent?.tag === 'refund' && gate?.pass === true
}

function refundOpen({ requests, snapshot }: InboundEmail): boolean {
  const here = (requests ?? []).some(
    (made) => made.kind === 'REFUND' && (made.status === 'PENDING' || made.status === 'NEEDS_INFO')
  )
  const elsewhere = (snapshot?.openCases ?? []).some((open) =>
    open.openRequests.some((request) => request.kind === 'REFUND')
  )
  return here || elsewhere
}

function answersRefundQuestion({ caseState }: InboundEmail): boolean {
  if (!caseState?.tag || !caseState.lastReply) return false
  return REFUND_TAGS.includes(caseState.tag) && REPLY_EFFECT[caseState.lastReply] === 'asks'
}

function detailsIn(extracted: Outcome['extracted']): RequestDetails | null {
  return extracted !== null && 'refundRequest' in extracted
    ? { ...NO_DETAILS, ...(extracted as Partial<RequestDetails>) }
    : null
}

function handledByRefundWorkflow(email: InboundEmail, { reply, workflow }: Settled): boolean {
  if (!reply || !workflow || !REFUND_TAGS.includes(workflow.tag)) return false
  if (workflow.tag === 'refund' && REPLY_EFFECT[reply.templateId] === 'resolves') return true
  const jasonDecides = (email.requests ?? []).some((made) => made.status === 'PENDING')
  return REPLY_EFFECT[reply.templateId] === 'asks' && !jasonDecides
}

export async function refundAtOnce(
  email: InboundEmail,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<WorkflowResult> {
  const asked = {
    ...details,
    refundRequest: 'insists' as const,
    refundReason: details.refundReason ?? ('other' as const),
  }
  return runQueueRequest('refund', email, await deps.extract(email), asked, deps)
}

export async function keepRefund(
  email: InboundEmail,
  decided: Settled,
  deps: WorkflowDeps,
  asReview: AsReview
): Promise<Settled> {
  const { queue: item } = decided
  if (item?.kind === 'REFUND' || item?.proposed.reason === 'duplicate_charge') return decided
  if (refundOpen(email) || handledByRefundWorkflow(email, decided)) return decided
  const known = detailsIn(decided.extracted)
  const mentioned = mentionsRefund(email)
  const mayAsk =
    mentioned ||
    surelyRefund(decided) ||
    answersRefundQuestion(email) ||
    known?.newestAsksRefund === true ||
    (item !== null && known !== null && wantsRefund(known))
  if (!mayAsk) return decided
  try {
    const read = withDeclinedRefund(email, known ?? (await deps.extractRequest(email)))
    return await settle(email, decided, read, deps, asReview)
  } catch (error) {
    logger.error(
      '[EMAIL_AGENT] Checking for a refund request failed:',
      error instanceof Error ? error.name : 'unknown'
    )
    const unread = item ?? asReview('may ask for a refund, the agent could not check')
    return { ...decided, queue: noted(unread, REFUND_MENTIONED_NOTE) }
  }
}

function stillUnanswered(email: InboundEmail, { refundRequest }: RequestDetails): boolean {
  if (refundRequest !== 'asks' && refundRequest !== 'insists') return false
  if ((email.requests ?? []).some((made) => made.kind === 'REFUND')) return false
  return mentionsRefund(email) || answersRefundQuestion(email)
}

function withRefund(
  decided: Settled,
  details: RequestDetails,
  refund: WorkflowResult,
  queue: QueueRequest
): Settled {
  const { reply, actions, workflow, extracted } = decided
  const other =
    workflow && workflow.by !== 'case' && ![...REFUND_TAGS, ...ASKS_NOTHING].includes(workflow.tag)
      ? `May also be about: ${TAG_LABELS[workflow.tag]}`
      : null
  const resent = reply?.templateId === 'note_resent'
  const said = resent ? renderTemplate('queued_refund_resent', reply.slots) : refund.reply
  return {
    ...decided,
    ...refund,
    actions,
    toJason: null,
    reply: actions.length > 0 && !resent ? reply : said,
    queue: withNote(queue, other),
    workflow: workflow?.tag === 'employer_declined' ? workflow : { tag: 'refund', by: 'rule' },
    extracted: { ...extracted, ...details },
  }
}

async function settle(
  email: InboundEmail,
  decided: Settled,
  details: RequestDetails,
  deps: WorkflowDeps,
  asReview: AsReview
): Promise<Settled> {
  const { queue: item, reply } = decided
  const mentioned = mentionsRefund(email)
  const taggedRefund = surelyRefund(decided) && details.refundRequest === null
  if (!wantsRefund(details) && !taggedRefund && !stillUnanswered(email, details)) {
    if (!mentioned) return decided
    const refused = reply !== null && REFUSALS.includes(reply.templateId)
    if (!item && !refused) return decided
    return {
      ...decided,
      queue: noted(item ?? asReview('patient mentions a refund'), REFUND_MENTIONED_NOTE),
    }
  }
  if (item && item.reason !== PATIENT_WROTE_AGAIN_REASON) {
    return { ...decided, queue: noted(item, REFUND_ASKED_NOTE) }
  }
  const refund = await refundAtOnce(email, details, deps)
  if (refund.queue) return withRefund(decided, details, refund, refund.queue)
  if (refund.reply && REPLY_EFFECT[refund.reply.templateId] === 'resolves') return decided
  return {
    ...decided,
    queue: noted(item ?? asReview(REFUND_ASKED_REASON), REFUND_ASKED_NOTE),
  }
}
