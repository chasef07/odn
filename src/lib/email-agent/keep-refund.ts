import { setTimeout as sleep } from 'node:timers/promises'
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
import { guessOrder } from './workflows/match-order'
import {
  declinesRefund,
  mentionedRefundBefore,
  mentionsRefund,
  runQueueRequest,
  wantsRefund,
} from './workflows/queue'

export const REFUND_ASKED_REASON = 'patient asked for a refund'

export const REFUND_UNREAD_REASON = 'may ask for a refund, the agent could not check'

export const READ_REFUND_MS = 15_000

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

export const REFUSALS: readonly TemplateId[] = [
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

function isRefund({ kind, proposed }: Pick<QueueRequest, 'kind' | 'proposed'>): boolean {
  return kind === 'REFUND' || proposed.reason === 'duplicate_charge'
}

function noted(item: QueueRequest, note: string): QueueRequest {
  return { ...item, summary: `${item.summary}; ${note}` }
}

function surelyRefund({ intent, gate }: Settled): boolean {
  return intent?.tag === 'refund' && gate?.pass === true
}

function ordersWaiting({ requests, snapshot }: InboundEmail): (string | null)[] {
  const open = [
    ...(requests ?? []).filter(({ status }) => status === 'PENDING' || status === 'NEEDS_INFO'),
    ...(snapshot?.openCases ?? []).flatMap((found) => found.openRequests),
  ]
  return open.filter(({ kind }) => kind === 'REFUND').map((made) => made.submissionId ?? null)
}

function chargedTwice({ refundReason, newestAsksRefund }: RequestDetails): boolean {
  return refundReason === 'duplicate_charge' && newestAsksRefund !== false
}

function refundHandled(
  email: InboundEmail,
  { reply, submissionId: matched }: Settled,
  details: RequestDetails
): boolean {
  if (reply?.templateId === 'refund_already_started') return true
  const guess = matched ? null : guessOrder(email.snapshot?.orders ?? [], email, 'refund')
  const submissionId = matched ?? (guess?.sure ? guess.order.id : null)
  if (!submissionId && chargedTwice(details)) return ordersWaiting(email).includes(null)
  return ordersWaiting(email).some(
    (order) => order === null || !submissionId || order === submissionId
  )
}

function wantsOtherOrder(
  email: InboundEmail,
  details: RequestDetails | null,
  submissionId?: string
): boolean {
  if (!details?.refundForAnotherOrder) return false
  const waiting = ordersWaiting(email)
  return (email.snapshot?.orders ?? []).some(
    ({ id, refundedAt }) => id !== submissionId && refundedAt === null && !waiting.includes(id)
  )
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

function handledByRefundWorkflow(
  email: InboundEmail,
  { reply, workflow, submissionId, extracted }: Settled,
  repliesHeld: boolean
): boolean {
  if (!reply || !workflow || !REFUND_TAGS.includes(workflow.tag)) return false
  if (REFUND_DONE.includes(reply.templateId)) {
    return !wantsOtherOrder(email, detailsIn(extracted), submissionId)
  }
  if (workflow.tag === 'refund' && REPLY_EFFECT[reply.templateId] === 'resolves') return true
  const jasonDecides = (email.requests ?? []).some((made) => made.status === 'PENDING')
  return REPLY_EFFECT[reply.templateId] === 'asks' && !jasonDecides && !repliesHeld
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

export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  const timer = new AbortController()
  const limit = sleep(ms, undefined, { signal: timer.signal }).then(() => {
    throw new Error('timed out')
  })
  try {
    return await Promise.race([work, limit])
  } finally {
    timer.abort()
  }
}

function failed(what: string, error: unknown): null {
  logger.error(`[EMAIL_AGENT] ${what} failed:`, error instanceof Error ? error.name : 'unknown')
  return null
}

export async function keepRefund(
  email: InboundEmail,
  decided: Settled,
  deps: WorkflowDeps,
  asReview: AsReview,
  repliesHeld: boolean
): Promise<Settled> {
  const { queue: item } = decided
  if (item?.kind === 'REFUND' && ordersWaiting(email).includes(item.submissionId)) {
    const answering = (email.requests ?? []).some((made) => made.status === 'NEEDS_INFO')
    return {
      ...decided,
      queue: asReview(PATIENT_WROTE_AGAIN_REASON),
      toJason: null,
      reply: answering ? null : renderTemplate('queued_while_reviewing'),
    }
  }
  if (item && isRefund(item)) return decided
  if (handledByRefundWorkflow(email, decided, repliesHeld)) return decided
  const details =
    detailsIn(decided.extracted) ??
    (await within(READ_REFUND_MS, deps.extractRequest(email, 'refund')).catch((error) =>
      failed('Reading a refund request', error)
    ))
  if (details) return settle(email, decided, details, deps, asReview, repliesHeld)
  const unread = item
    ? withNote(item, 'The agent could not check for a refund')
    : asReview(REFUND_UNREAD_REASON)
  return {
    ...decided,
    queue: mentionsRefund(email) ? noted(unread, REFUND_MENTIONED_NOTE) : unread,
  }
}

function asksRefund(email: InboundEmail, decided: Settled, details: RequestDetails): boolean {
  const { refundRequest } = details
  if (declinesRefund(email, details) || refundRequest === 'not_asking') return false
  if (wantsRefund(details)) return true
  if (refundRequest === null && surelyRefund(decided)) return true
  const doubleCharge = chargedTwice(details)
  if (refundRequest === null && !doubleCharge) return false
  const answered = (email.requests ?? []).some(({ kind, proposed }) =>
    isRefund({ kind, proposed: Object(proposed) })
  )
  return (
    !answered &&
    (doubleCharge || mentionsRefund(email) || answersRefundQuestion(email, decided.queue))
  )
}

function wantsRefundOtherwise(email: InboundEmail, details: RequestDetails): boolean {
  if (mentionsRefund(email)) return true
  const helpTaken = email.caseState?.tag != null && REFUND_TAGS.includes(email.caseState.tag)
  return (
    details.refundRequest === 'not_asking' &&
    (details.newestAsksRefund === true || mentionedRefundBefore(email)) &&
    !declinesRefund(email, details) &&
    !helpTaken &&
    (email.requests ?? []).length === 0 &&
    !WHY_REFUND.some((id) => hasSent(email, id))
  )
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
  asReview: AsReview,
  repliesHeld: boolean
): Promise<Settled> {
  const { queue: item, reply, submissionId } = decided
  if (item && declinesRefund(email, details)) {
    return { ...decided, queue: noted(item, REFUND_WITHDRAWN_NOTE) }
  }
  const handled = refundHandled(email, decided, details)
  if (handled && !wantsOtherOrder(email, details, submissionId)) return decided
  if (!asksRefund(email, decided, details)) {
    const refused = reply !== null && REFUSALS.includes(reply.templateId)
    const held = reply !== null && (repliesHeld || reply.templateId === 'clarify')
    const reachesPatient = !item && !refused && !held
    if (handled || reachesPatient || !wantsRefundOtherwise(email, details)) return decided
    return {
      ...decided,
      queue: noted(item ?? asReview('patient mentions a refund'), REFUND_MENTIONED_NOTE),
    }
  }
  const failedStatus =
    item?.kind === 'REVIEW' && decided.workflow?.tag === 'note_status' && submissionId !== undefined
  if (item && item.reason !== PATIENT_WROTE_AGAIN_REASON && !failedStatus) {
    return { ...decided, queue: noted(item, REFUND_ASKED_NOTE) }
  }
  const orderUnclear = reply !== null && WHICH_ORDER.includes(reply.templateId)
  let orderDone = handled
  if (!handled && !orderUnclear && ordersWaiting(email).length === 0) {
    const refund = await refundAtOnce(email, details, deps).catch((error) =>
      failed('Queueing a refund request', error)
    )
    const sameOrder = !submissionId || submissionId === refund?.submissionId
    if (refund?.queue && isRefund(refund.queue) && sameOrder) {
      const queue = failedStatus
        ? withNote(refund.queue, `Note status: ${item.reason}`)
        : refund.queue
      return withRefund(decided, details, refund, queue)
    }
    orderDone = refund?.reply != null && REFUND_DONE.includes(refund.reply.templateId)
    if (orderDone && !wantsOtherOrder(email, details, refund?.submissionId)) return decided
  }
  const review = { ...asReview(REFUND_ASKED_REASON), ...(orderDone && { submissionId: null }) }
  return {
    ...decided,
    reply: reply && REFUND_DONE.includes(reply.templateId) ? null : reply,
    queue: noted(item ?? review, REFUND_ASKED_NOTE),
  }
}
