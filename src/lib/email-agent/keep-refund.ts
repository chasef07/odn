import {
  PATIENT_WROTE_AGAIN_REASON,
  REFUND_ASKED_NOTE,
  REFUND_MENTIONED_NOTE,
  REFUND_WITHDRAWN_NOTE,
} from '@/db/support-case-lifecycle'
import { logger } from '@/lib/logger'
import type { IntentTag } from './classify'
import { hasSent } from './communicate'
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
import {
  declinesRefund,
  mayAskRefund,
  mentionedRefundBefore,
  mentionsRefund,
  runQueueRequest,
  wantsRefund,
  withDeclinedRefund,
} from './workflows/queue'

export const REFUND_ASKED_REASON = 'patient asked for a refund'

const REFUND_TAGS: readonly IntentTag[] = ['refund', 'employer_declined']

export const ASKS_NOTHING: readonly IntentTag[] = [
  'note_status',
  'general_question',
  'not_patient',
  'other',
]

const WHICH_ORDER: readonly TemplateId[] = [
  'ask_which_submission',
  'ask_reference',
  'reference_not_found',
]

const WHY_REFUND: readonly TemplateId[] = [
  'ask_refund_reason',
  'employer_feedback',
  'school_feedback',
  'offer_note_help',
  'refund_confirm_void',
]

const REFUSALS: readonly TemplateId[] = [
  'already_covered',
  'not_able_to_include',
  'cannot_modify',
  'cannot_excuse',
  'diagnosis_not_added',
  'denied_restate',
]

const REFUND_DONE: readonly TemplateId[] = ['refund_already_started', 'request_approved']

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

function isRefund({ kind, proposed }: QueueRequest): boolean {
  return kind === 'REFUND' || proposed.reason === 'duplicate_charge'
}

function noted(item: QueueRequest, note: string): QueueRequest {
  return { ...item, summary: `${item.summary}; ${note}` }
}

function surelyRefund({ intent, gate }: Settled): boolean {
  return intent?.tag === 'refund' && gate?.pass === true
}

function refundWaitsHere({ requests }: InboundEmail, submissionId?: string | null): boolean {
  return (requests ?? []).some(
    (made) =>
      made.kind === 'REFUND' &&
      (made.status === 'PENDING' || made.status === 'NEEDS_INFO') &&
      (!made.submissionId || !submissionId || made.submissionId === submissionId)
  )
}

function refundOpen(email: InboundEmail, submissionId?: string | null): boolean {
  const elsewhere = (email.snapshot?.openCases ?? []).some((open) =>
    open.openRequests.some((request) => request.kind === 'REFUND')
  )
  return elsewhere || refundWaitsHere(email, submissionId)
}

function answersRefundQuestion({ caseState }: InboundEmail, item: QueueRequest | null): boolean {
  if (!caseState?.tag || !caseState.lastReply) return false
  if (!REFUND_TAGS.includes(caseState.tag)) return false
  return item
    ? REPLY_EFFECT[caseState.lastReply] === 'asks'
    : [...WHY_REFUND, ...WHICH_ORDER].includes(caseState.lastReply)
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
  if (item?.kind === 'REFUND' && refundWaitsHere(email, item.submissionId)) {
    const answering = (email.requests ?? []).some((made) => made.status === 'NEEDS_INFO')
    return {
      ...decided,
      queue: asReview(PATIENT_WROTE_AGAIN_REASON),
      toJason: null,
      reply: answering ? null : renderTemplate('queued_while_reviewing'),
    }
  }
  if (item && isRefund(item)) return decided
  if (refundOpen(email, decided.submissionId) || handledByRefundWorkflow(email, decided))
    return decided
  if (item && declinesRefund(email)) {
    return { ...decided, queue: noted(item, REFUND_WITHDRAWN_NOTE) }
  }
  const known = detailsIn(decided.extracted)
  const mayAsk =
    mayAskRefund(email) ||
    (mentionedRefundBefore(email) && item !== null && known !== null) ||
    decided.intent?.tag === 'refund' ||
    answersRefundQuestion(email, item) ||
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

function conditionStands(email: InboundEmail, { refundRequest }: RequestDetails): boolean {
  const decidedYet = (email.requests ?? []).length > 0
  const helpTaken = email.caseState?.tag != null && REFUND_TAGS.includes(email.caseState.tag)
  return (
    refundRequest === 'not_asking' &&
    !decidedYet &&
    !helpTaken &&
    !WHY_REFUND.some((id) => hasSent(email, id)) &&
    mentionedRefundBefore(email)
  )
}

function stillUnanswered(
  email: InboundEmail,
  { refundRequest }: RequestDetails,
  item: QueueRequest | null
): boolean {
  if (refundRequest !== 'asks' && refundRequest !== 'insists') return false
  if ((email.requests ?? []).some((made) => made.kind === 'REFUND')) return false
  return mentionsRefund(email) || answersRefundQuestion(email, item)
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
    reply: actions.length > 0 && reply && !resent ? reply : said,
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
  const mentioned = mentionsRefund(email) || (item !== null && conditionStands(email, details))
  const taggedRefund = surelyRefund(decided) && details.refundRequest === null
  if (!wantsRefund(details) && !taggedRefund && !stillUnanswered(email, details, item)) {
    if (!mentioned) return decided
    const refused = reply !== null && REFUSALS.includes(reply.templateId)
    if (!item && !refused) return decided
    return {
      ...decided,
      queue: noted(item ?? asReview('patient mentions a refund'), REFUND_MENTIONED_NOTE),
    }
  }
  const failedStatus =
    item?.kind === 'REVIEW' &&
    decided.workflow?.tag === 'note_status' &&
    decided.submissionId !== undefined
  if (item && item.reason !== PATIENT_WROTE_AGAIN_REASON && !failedStatus) {
    return { ...decided, queue: noted(item, REFUND_ASKED_NOTE) }
  }
  const orderUnclear = reply !== null && WHICH_ORDER.includes(reply.templateId)
  if (!orderUnclear) {
    const refund = await refundAtOnce(email, details, deps)
    const sameOrder = !decided.submissionId || decided.submissionId === refund.submissionId
    if (refund.queue && isRefund(refund.queue) && sameOrder) {
      const queue = failedStatus
        ? withNote(refund.queue, `Note status: ${item.reason}`)
        : refund.queue
      return withRefund(decided, details, refund, queue)
    }
    if (refund.reply && REFUND_DONE.includes(refund.reply.templateId)) return decided
  }
  return {
    ...decided,
    queue: noted(item ?? asReview(REFUND_ASKED_REASON), REFUND_ASKED_NOTE),
  }
}
