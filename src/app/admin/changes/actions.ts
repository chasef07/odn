'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { MaybeSubmissionInput } from '@/app/admin/_actions/maybe'
import {
  approveOrReapproveOrder,
  denyPendingOrder,
  moveSubmissionToMaybe,
  refundForCustomer,
  settleOrderSupportCases,
} from '@/app/admin/_actions/shared'
import { linkRequestOrder } from '@/db/request-order'
import { refundState } from '@/db/submission-lifecycle'
import {
  findSubmissionById,
  searchSubmissionsPage,
  updateSubmissionDetails,
  type SubmissionDetailsPatch,
  type SubmissionSearch,
} from '@/db/submissions'
import {
  decideChangeRequest,
  describeRefusal,
  holdsDecisionReply,
  isUndecided,
  sendDraft,
  transitionCase,
  type FollowUp,
} from '@/db/support-case-lifecycle'
import {
  findChangeRequest,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
} from '@/db/support-cases'
import {
  SubmissionStatus,
  type ChangeRequest,
  type DenialChoice,
  type Submission,
  type SupportCaseMessage,
} from '@/db/types'
import { adminAction, type AdminSession } from '@/lib/admin-session'
import {
  dateOnlyFromUtcDate,
  now,
  parseDateOnly,
  todayET,
  utcDateFromDateOnly,
  type DateOnly,
} from '@/lib/dates'
import { AGENT_SENDER, replySubject, TEAM_SENDER } from '@/lib/email-agent/cases'
import {
  allowsAction,
  defaultDeclineText,
  formatDollars,
  ISSUE_ACTIONS,
  issueKind,
  issueReply,
  issueTransition,
  NOTE_EMAIL_FAILED_REASON,
  isNoteIssue,
  takesText,
  type IssueAction,
} from '@/lib/email-agent/decisions'
import { mailCaseDraft, mailTeamReply, markCaseThreadRead } from '@/lib/email-agent/gmail/send'
import { renderTemplate, wrapEmailBody } from '@/lib/email-agent/templates'
import { closeCaseIfSettled } from '@/lib/email-agent/settle-submission-cases'
import { DATE_LIMITS } from '@/lib/validation-constants'

const actionSchema = z.enum(ISSUE_ACTIONS)
const textSchema = z
  .string()
  .trim()
  .min(1, 'Write the message for the patient')
  .max(2000, 'Keep the message under 2000 characters')
const optionalTextSchema = z.string().trim().max(2000, 'Keep the message under 2000 characters')

export type InlineNoteEdits = {
  firstDayOff: string
  lastDayOff: string
  evaluationDate: string
  diagnosis: string
  withRestrictions: boolean
  symptoms?: string[]
  otherSymptomText?: string
  additionalInformation?: string
  patientFirstName?: string
  patientLastName?: string
  notePurpose?: string
  otherNotePurpose?: string
  absenceReason?: string
  otherAbsenceReason?: string
  email?: string
  patientDateOfBirth?: string
}

export type SeenOnScreen = {
  orderId: string | null
  orderUpdatedAt: string | null
  lastInboundId: string | null
}

export type ResolveIssueOptions = {
  noteEdits?: InlineNoteEdits
  denial?: DenialChoice
  maybe?: MaybeSubmissionInput
}

export type IssueResult = { ok: true; warning: string | null } | { ok: false; error: string }

const ORDER_CHANGED =
  'Nothing was done: this request now points to another order. Check the order, then decide.'
const CHART_CHANGED =
  'Nothing was done: this chart changed after you opened it. The current chart is shown now; check it, then decide.'
const EMAIL_UNSENT =
  'Nothing was done: an earlier decision email on this case was not sent. Retry it on this page first, or mark it as sent.'
const REQUEST_GONE =
  'Nothing was done: this request is no longer here. The patient may have corrected it. Open the case again from the list.'
const PATIENT_WROTE =
  'Nothing was done: the patient wrote again after you opened this. Read the new message, then decide.'

function changedSinceSeen(
  seen: SeenOnScreen,
  request: ChangeRequest,
  order: Submission | null,
  messages: SupportCaseMessage[]
): string | null {
  if (request.submissionId !== seen.orderId) return ORDER_CHANGED
  if ((order?.updatedAt.toISOString() ?? null) !== seen.orderUpdatedAt) return CHART_CHANGED
  const lastInbound = messages.findLast((message) => message.direction === 'INBOUND')
  return (lastInbound?.id ?? null) === seen.lastInboundId ? null : PATIENT_WROTE
}

const STANDARD_DENY_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.PENDING_REVIEW,
  SubmissionStatus.MAYBE,
  SubmissionStatus.MANUAL,
])

const REFUNDABLE_ANYWHERE: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.MAYBE,
  SubmissionStatus.APPROVED,
])

const APPROVABLE_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.PENDING_REVIEW,
  SubmissionStatus.MAYBE,
  SubmissionStatus.MANUAL,
  SubmissionStatus.APPROVED,
])

export const resolveIssue = adminAction(
  async (
    admin,
    requestId: string,
    action: IssueAction,
    seen: SeenOnScreen,
    text = '',
    options?: ResolveIssueOptions
  ): Promise<IssueResult> => {
    const parsed = actionSchema.safeParse(action)
    if (!parsed.success) return { ok: false, error: 'Unknown action' }
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: REQUEST_GONE }
    if (!allowsAction(request.kind, parsed.data)) {
      return { ok: false, error: 'That action does not fit this request' }
    }
    if (!isUndecided(request.status)) {
      return { ok: false, error: 'Not updated: this request was already decided. Reload the page' }
    }

    const [order, messages, supportCase] = await Promise.all([
      request.submissionId ? findSubmissionById(request.submissionId) : null,
      listCaseMessages(request.caseId),
      findSupportCase(request.caseId),
    ])
    const changed = changedSinceSeen(seen, request, order, messages)
    if (changed) return { ok: false, error: changed }
    if (supportCase && holdsDecisionReply(supportCase)) return { ok: false, error: EMAIL_UNSENT }
    const kind = issueKind(request.kind)
    const usesStandardDeny =
      parsed.data === 'deny' &&
      kind !== 'refund' &&
      order !== null &&
      STANDARD_DENY_STATUSES.has(order.status)
    if (usesStandardDeny && !options?.denial) {
      return { ok: false, error: 'Nothing was done: choose a denial reason for this order first' }
    }
    const usesStandardMaybe =
      parsed.data === 'askInfo' &&
      kind !== 'refund' &&
      order !== null &&
      order.status === SubmissionStatus.PENDING_REVIEW &&
      options?.maybe !== undefined

    const needsWrittenText =
      !usesStandardMaybe && takesText(request.kind, parsed.data, order !== null)
    const written = needsWrittenText
      ? textSchema.safeParse(text)
      : (parsed.data === 'deny' && !usesStandardDeny) ||
          (parsed.data === 'approve' && isNoteIssue(request.kind))
        ? optionalTextSchema.safeParse(text)
        : null
    if (written && !written.success) return { ok: false, error: written.error.issues[0].message }

    const effect = await runEffect(parsed.data, request, order, admin, options, {
      usesStandardDeny,
      usesStandardMaybe,
    })
    if (!effect.ok) return effect

    const declineBody =
      parsed.data === 'deny' && !usesStandardDeny
        ? written?.data || defaultDeclineText(request.kind)
        : ''
    const extra =
      parsed.data === 'approve' && isNoteIssue(request.kind) && order ? written?.data : ''
    const reply =
      usesStandardDeny || usesStandardMaybe || (extra && effect.followUp)
        ? null
        : extra
          ? renderTemplate('decision_doctor_answer', { answer: extra })
          : issueReply(
              request.kind,
              parsed.data,
              parsed.data === 'deny' ? declineBody : (written?.data ?? ''),
              effect.refunded,
              order !== null
            )
    const at = now()
    const decided = await decideChangeRequest(
      issueTransition(parsed.data),
      requestId,
      { at, decidedBy: admin.email },
      reply && {
        subject: replySubject(messages[0]?.subject ?? ''),
        body: reply.text,
        templateId: reply.templateId,
      },
      effect.followUp
    )
    revalidateIssue(request.caseId, request.submissionId)
    if (!decided.ok) {
      const done = effect.did ? `${effect.did}, but the request ` : 'The request '
      return { ok: false, error: `${done}was not updated: ${describeRefusal(decided.refusal)}` }
    }

    const settlesNote =
      parsed.data === 'approve' &&
      isNoteIssue(request.kind) &&
      order !== null &&
      order.status !== SubmissionStatus.MANUAL
    if (!reply) {
      if (parsed.data === 'askInfo') {
        await transitionCase('awaitPatient', request.caseId, { at: now() })
        await markCaseThreadRead(request.caseId)
      } else if (!effect.followUp) {
        await closeCaseIfSettled(request.caseId, admin.email, now())
        if (usesStandardDeny && order) {
          await settleOrderSupportCases(order.id, 'denied', admin.email, now())
        } else if (settlesNote && order) {
          await settleOrderSupportCases(order.id, 'approved', admin.email, now())
        }
      }
      revalidateIssue(request.caseId, request.submissionId)
      return {
        ok: true,
        warning: extra
          ? `${effect.warning ?? ''} Your message was not sent either: "${extra}"`.trim()
          : effect.warning,
      }
    }

    const sent = await mailCaseDraft(request.caseId, {
      at: now(),
      draftedAt: at,
      from: AGENT_SENDER,
      body: reply.text,
      sentBy: admin.email,
      tag: null,
      step: null,
    })
    if (effect.refunded && order) {
      await settleOrderSupportCases(order.id, 'denied', admin.email, now())
    } else if (settlesNote && order) {
      await settleOrderSupportCases(order.id, 'approved', admin.email, now())
    }
    revalidateIssue(request.caseId, request.submissionId)
    const warnings = [
      effect.warning,
      sent.ok ? null : `The email to the patient was not sent: ${sent.error}.`,
    ].filter((warning) => warning !== null)
    return { ok: true, warning: warnings.length > 0 ? warnings.join(' ') : null }
  }
)

const NEEDS_LOOK_FIRST =
  'Not sent: this case has a "Needs a look" item, and a message without a decision would close it. Decide that item first'

export const tellPatient = adminAction(
  async (admin, requestId: string, seen: SeenOnScreen, text: string): Promise<IssueResult> => {
    const written = textSchema.safeParse(text)
    if (!written.success) return { ok: false, error: written.error.issues[0].message }
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: REQUEST_GONE }
    if (!isUndecided(request.status)) {
      return { ok: false, error: 'Not sent: this request was already decided. Reload the page' }
    }
    const [order, messages, supportCase, requests] = await Promise.all([
      request.submissionId ? findSubmissionById(request.submissionId) : null,
      listCaseMessages(request.caseId),
      findSupportCase(request.caseId),
      listCaseChangeRequests(request.caseId),
    ])
    const changed = changedSinceSeen(seen, request, order, messages)
    if (changed) return { ok: false, error: changed }
    if (supportCase && holdsDecisionReply(supportCase)) return { ok: false, error: EMAIL_UNSENT }
    if (requests.some((other) => other.kind === 'REVIEW' && isUndecided(other.status))) {
      return { ok: false, error: NEEDS_LOOK_FIRST }
    }
    const sent = await mailTeamReply(request.caseId, {
      at: now(),
      from: TEAM_SENDER,
      subject: replySubject(messages[0]?.subject ?? ''),
      body: wrapEmailBody(written.data),
      writtenBy: admin.email,
    })
    revalidateIssue(request.caseId, request.submissionId)
    return sent.ok ? { ok: true, warning: null } : { ok: false, error: sent.error }
  }
)

export const markDecisionReplySent = adminAction(
  async (admin, caseId: string): Promise<IssueResult> => {
    const supportCase = await findSupportCase(caseId)
    if (!supportCase?.draftedAt || !supportCase.draftBody || !holdsDecisionReply(supportCase)) {
      return { ok: false, error: 'Not updated: there is no unsent decision email on this case' }
    }
    const recorded = await sendDraft(caseId, {
      at: now(),
      draftedAt: supportCase.draftedAt,
      from: AGENT_SENDER,
      body: supportCase.draftBody,
      sentBy: admin.email,
      tag: null,
      step: null,
    })
    revalidateIssue(caseId)
    return recorded.ok
      ? { ok: true, warning: null }
      : { ok: false, error: `Not updated: ${describeRefusal(recorded.refusal)}` }
  }
)

export const retryDecisionReply = adminAction(
  async (admin, caseId: string): Promise<IssueResult> => {
    const supportCase = await findSupportCase(caseId)
    if (!supportCase?.draftedAt || !supportCase.draftBody || !holdsDecisionReply(supportCase)) {
      return { ok: false, error: 'Not sent: there is no unsent decision email on this case' }
    }
    const sent = await mailCaseDraft(caseId, {
      at: now(),
      draftedAt: supportCase.draftedAt,
      from: AGENT_SENDER,
      body: supportCase.draftBody,
      sentBy: admin.email,
      tag: null,
      step: null,
    })
    revalidateIssue(caseId)
    return sent.ok ? { ok: true, warning: null } : { ok: false, error: sent.error }
  }
)

type Effect =
  | {
      ok: true
      did: string | null
      refunded: string | null
      warning: string | null
      followUp: FollowUp | null
    }
  | { ok: false; error: string }

const NO_EFFECT = { ok: true, did: null, refunded: null, warning: null, followUp: null } as const

async function runEffect(
  action: IssueAction,
  request: ChangeRequest,
  order: Submission | null,
  admin: AdminSession,
  options: ResolveIssueOptions | undefined,
  mode: { usesStandardDeny: boolean; usesStandardMaybe: boolean }
): Promise<Effect> {
  const kind = issueKind(request.kind)
  if (action === 'deny' && kind === 'refund' && order) {
    if (refundState(order.stripeRefundId) !== 'none') {
      return {
        ok: false,
        error: 'This order already has a refund, so it cannot be denied. Approve to record it.',
      }
    }
  }
  if (mode.usesStandardDeny && order && options?.denial) {
    const denied = await denyPendingOrder({
      submissionId: order.id,
      doctorId: admin.doctorId,
      input: options.denial,
      at: now(),
    })
    if (!denied.success) return { ok: false, error: denied.error ?? 'Failed to deny submission' }
    return {
      ok: true,
      did:
        order.status === SubmissionStatus.MANUAL
          ? 'The order was denied'
          : 'The order was denied and refunded',
      refunded: null,
      warning: denied.warning ?? null,
      followUp: null,
    }
  }
  if (mode.usesStandardMaybe && order && options?.maybe) {
    const moved = await moveSubmissionToMaybe({
      transition: 'maybe',
      submissionId: order.id,
      doctorId: admin.doctorId,
      input: options.maybe,
      revalidatePaths: ['/admin', '/admin/review', '/admin/maybe', `/admin/search/${order.id}`],
    })
    if (!moved.success) {
      return { ok: false, error: moved.error ?? 'Failed to move submission to Maybe' }
    }
    return {
      ok: true,
      did: 'The order was moved to Maybe',
      refunded: null,
      warning: moved.warning ?? null,
      followUp: null,
    }
  }
  if (action === 'refund' && !(order && REFUNDABLE_ANYWHERE.has(order.status))) {
    return { ok: false, error: 'This order cannot be refunded from this request. Reload the page' }
  }
  if (action !== 'approve' && action !== 'refund') return NO_EFFECT

  if (action === 'refund' || kind === 'refund') {
    if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
    if (!order?.paymentAmount) return { ok: false, error: 'No payment is linked to this request' }
    const state = refundState(order.stripeRefundId)
    if (state === 'refunded') {
      return {
        ok: true,
        did: null,
        refunded: formatDollars(order.paymentAmount),
        warning: null,
        followUp: null,
      }
    }
    if (state === 'reserved') {
      return {
        ok: false,
        error:
          'A refund for this order was started but its outcome is unknown. Settle it on the order page, then decide here.',
      }
    }
    const refunded = await refundForCustomer(
      request.submissionId,
      admin.doctorId,
      now(),
      options?.denial
    )
    if (!refunded.success) return { ok: false, error: refunded.error ?? 'The refund failed' }
    return {
      ok: true,
      did: 'The refund was issued',
      refunded: formatDollars(order.paymentAmount),
      warning: null,
      followUp: null,
    }
  }

  if (kind === 'dates' || (kind === 'note' && order !== null)) {
    const issued = await approveNoteIssue(request, order, admin, options?.noteEdits)
    if (!issued.ok) return issued
    return {
      ok: true,
      did: issued.issued ? 'The new note was issued' : null,
      refunded: null,
      warning: issued.warning,
      followUp: issued.warning
        ? { summary: 'Resend the new note: its email failed', reason: NOTE_EMAIL_FAILED_REASON }
        : null,
    }
  }

  return NO_EFFECT
}

type NoteIssueOutcome =
  { ok: true; issued: boolean; warning: string | null } | { ok: false; error: string }

type NotePlan = {
  patch: SubmissionDetailsPatch
  approval: { evaluationDate?: string; diagnosis?: string; withRestrictions: boolean }
}

function checkedDates(
  firstDayOff: DateOnly | null,
  lastDayOff: DateOnly | null
): { ok: true; first: DateOnly; last: DateOnly } | { ok: false; error: string } {
  if (!firstDayOff || !lastDayOff) {
    return { ok: false, error: 'Enter valid first and last days off' }
  }
  if (firstDayOff < DATE_LIMITS.EARLIEST_DAY || lastDayOff < DATE_LIMITS.EARLIEST_DAY) {
    return { ok: false, error: `Every date must be ${DATE_LIMITS.EARLIEST_DAY} or later.` }
  }
  if (lastDayOff < firstDayOff) {
    return { ok: false, error: 'The last day is before the first day' }
  }
  return { ok: true, first: firstDayOff, last: lastDayOff }
}

function planFromEdits(
  order: Submission,
  edits: InlineNoteEdits
): { ok: true; plan: NotePlan } | { ok: false; error: string } {
  const dates = checkedDates(parseDateOnly(edits.firstDayOff), parseDateOnly(edits.lastDayOff))
  if (!dates.ok) return dates
  if (edits.evaluationDate) {
    const evaluated = parseDateOnly(edits.evaluationDate)
    if (!evaluated || evaluated < DATE_LIMITS.EARLIEST_DAY) {
      return { ok: false, error: 'Enter a valid evaluation date' }
    }
  }
  if (edits.email !== undefined && !z.email().safeParse(edits.email.trim()).success) {
    return { ok: false, error: 'Enter a valid email address' }
  }
  if (edits.patientDateOfBirth !== undefined) {
    const born = parseDateOnly(edits.patientDateOfBirth)
    if (!born || born < DATE_LIMITS.EARLIEST_DAY || born > todayET()) {
      return { ok: false, error: 'Enter a valid date of birth' }
    }
  }
  return {
    ok: true,
    plan: {
      patch: buildDetailPatch(order, dates.first, dates.last, edits),
      approval: {
        evaluationDate: edits.evaluationDate || undefined,
        diagnosis: edits.diagnosis.trim() || undefined,
        withRestrictions: edits.withRestrictions,
      },
    },
  }
}

function planFromRequest(
  order: Submission,
  request: ChangeRequest
): { ok: true; plan: NotePlan } | { ok: false; error: string } {
  const proposed = proposedValues(request.proposed)
  if (issueKind(request.kind) === 'dates' && !proposed.firstDay && !proposed.lastDay) {
    return { ok: false, error: 'The request has no new dates' }
  }
  const dates = checkedDates(
    proposed.firstDay ?? dateOnlyFromUtcDate(order.firstDayOff),
    proposed.lastDay ?? dateOnlyFromUtcDate(order.lastDayOff)
  )
  if (!dates.ok) return dates
  return {
    ok: true,
    plan: {
      patch: buildDetailPatch(order, dates.first, dates.last, undefined),
      approval: {
        diagnosis: proposed.diagnosis ?? order.approvalDiagnosis ?? undefined,
        withRestrictions: Boolean(order.approvalWithRestrictions),
      },
    },
  }
}

function notApprovable(order: Submission): string | null {
  if (!APPROVABLE_STATUSES.has(order.status)) {
    return `Cannot approve submission with status: ${order.status}`
  }
  return refundState(order.stripeRefundId) === 'none'
    ? null
    : 'Cannot approve an order that has a refund'
}

async function issueNote(
  order: Submission,
  { patch, approval }: NotePlan,
  admin: AdminSession
): Promise<NoteIssueOutcome> {
  const at = now()
  const saved = Object.keys(patch).length > 0
  if (saved) await updateSubmissionDetails(order.id, patch, at)
  const approved = await approveOrReapproveOrder({
    submissionId: order.id,
    doctorId: admin.doctorId,
    ...approval,
    at,
  })
  if (!approved.success) {
    const error = approved.error ?? 'Failed to issue note'
    return {
      ok: false,
      error: saved ? `The chart was saved, but the note was not sent: ${error}` : error,
    }
  }
  return { ok: true, issued: true, warning: approved.warning ?? null }
}

async function approveNoteIssue(
  request: ChangeRequest,
  order: Submission | null,
  admin: AdminSession,
  edits: InlineNoteEdits | undefined
): Promise<NoteIssueOutcome> {
  if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
  if (!order) return { ok: false, error: 'The order was not found' }
  const refusal = notApprovable(order)
  if (refusal) return { ok: false, error: refusal }
  const planned = edits ? planFromEdits(order, edits) : planFromRequest(order, request)
  if (!planned.ok) return planned
  if (
    !edits &&
    issueKind(request.kind) === 'dates' &&
    order.status === SubmissionStatus.APPROVED &&
    Object.keys(planned.plan.patch).length === 0
  ) {
    return { ok: true, issued: false, warning: null }
  }
  const issued = await issueNote(order, planned.plan, admin)
  return issued.ok && issued.warning
    ? { ...issued, warning: `${issued.warning}. Resend the note from the order page.` }
    : issued
}

export const updateChart = adminAction(
  async (
    admin,
    requestId: string,
    seen: SeenOnScreen,
    edits: InlineNoteEdits,
    send: boolean
  ): Promise<IssueResult> => {
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: REQUEST_GONE }
    if (!isUndecided(request.status)) {
      return { ok: false, error: 'Not saved: this request was already decided. Reload the page' }
    }
    const [order, messages] = await Promise.all([
      request.submissionId ? findSubmissionById(request.submissionId) : null,
      listCaseMessages(request.caseId),
    ])
    const changed = changedSinceSeen(seen, request, order, messages)
    if (changed) return { ok: false, error: changed }
    if (!order) return { ok: false, error: 'No order is linked to this request' }
    const planned = planFromEdits(order, edits)
    if (!planned.ok) return planned

    if (!send) {
      if (Object.keys(planned.plan.patch).length === 0) {
        return { ok: false, error: 'Nothing to save: the chart already says this' }
      }
      await updateSubmissionDetails(order.id, planned.plan.patch, now())
      revalidateIssue(request.caseId, order.id)
      return { ok: true, warning: null }
    }

    const refusal =
      order.status === SubmissionStatus.MANUAL
        ? 'A Manual order has no note email. Save the chart, then send the note yourself'
        : notApprovable(order)
    if (refusal) return { ok: false, error: refusal }
    const issued = await issueNote(order, planned.plan, admin)
    if (issued.ok && !issued.warning) {
      await settleOrderSupportCases(order.id, 'approved', admin.email, now())
    }
    revalidateIssue(request.caseId, order.id)
    if (!issued.ok) return issued
    return {
      ok: true,
      warning: issued.warning && `${issued.warning}. This request stays open; send the note again.`,
    }
  }
)

const requestIdsSchema = z.array(z.string().min(1)).min(1).max(50)

export const chooseOrder = adminAction(
  async (
    _admin,
    requestIds: string[],
    { from, to }: { from: string | null; to: string }
  ): Promise<IssueResult> => {
    const ids = requestIdsSchema.safeParse(requestIds)
    if (!ids.success) return { ok: false, error: 'Unknown requests' }
    const requests = await Promise.all(ids.data.map((id) => findChangeRequest(id)))
    const caseIds = new Set(requests.map((request) => request?.caseId ?? null))
    const [caseId] = caseIds
    if (caseIds.size !== 1 || !caseId) {
      return { ok: false, error: 'Not changed: these requests are not on one case' }
    }
    if (!(await findSubmissionById(to))) {
      return { ok: false, error: 'Not changed: the order was not found' }
    }
    const linked = await linkRequestOrder(ids.data, { from, to })
    revalidateIssue(caseId, to)
    if (linked.length === ids.data.length) return { ok: true, warning: null }
    return {
      ok: false,
      error:
        linked.length === 0
          ? 'Not changed: the request was decided or moved to another order meanwhile'
          : `Only ${linked.length} of ${ids.data.length} requests moved: the others were decided or moved meanwhile`,
    }
  }
)

export type FoundOrder = Pick<
  Submission,
  | 'id'
  | 'patientFirstName'
  | 'patientLastName'
  | 'email'
  | 'status'
  | 'firstDayOff'
  | 'lastDayOff'
  | 'createdAt'
>

const FOUND_ORDERS = 5

function orderSearch(term: string): SubmissionSearch {
  if (term.includes('@')) return { by: 'email', term: term.toLowerCase() }
  const reference = term.replace(/^#/, '').toLowerCase()
  if (term.startsWith('#') || (/^[0-9a-z-]{6,}$/.test(reference) && /\d/.test(reference))) {
    return { by: 'idPrefix', prefix: reference }
  }
  const [firstName, ...rest] = term.split(/\s+/)
  const lastName = rest.at(-1)
  return lastName ? { by: 'fullName', firstName, lastName } : { by: 'anyName', term }
}

export const findOrders = adminAction(
  async (_admin, query: string): Promise<{ orders: FoundOrder[]; total: number }> => {
    const term = z.string().trim().max(200).parse(query)
    if (term === '') return { orders: [], total: 0 }
    const { submissions, total } = await searchSubmissionsPage(orderSearch(term), {
      skip: 0,
      take: FOUND_ORDERS,
    })
    return {
      orders: submissions.map((order) => ({
        id: order.id,
        patientFirstName: order.patientFirstName,
        patientLastName: order.patientLastName,
        email: order.email,
        status: order.status,
        firstDayOff: order.firstDayOff,
        lastDayOff: order.lastDayOff,
        createdAt: order.createdAt,
      })),
      total,
    }
  }
)

function buildDetailPatch(
  order: Submission,
  firstDayOff: DateOnly,
  lastDayOff: DateOnly,
  edits: InlineNoteEdits | undefined
): SubmissionDetailsPatch {
  const patch: SubmissionDetailsPatch = {}
  const currentFirst = dateOnlyFromUtcDate(order.firstDayOff)
  const currentLast = dateOnlyFromUtcDate(order.lastDayOff)
  if (firstDayOff !== currentFirst || lastDayOff !== currentLast) {
    patch.firstDayOff = utcDateFromDateOnly(firstDayOff)
    patch.lastDayOff = utcDateFromDateOnly(lastDayOff)
  }
  if (!edits) return patch
  if (edits.symptoms !== undefined) {
    const currentSymptoms = Array.isArray(order.symptoms) ? order.symptoms : []
    const same =
      edits.symptoms.length === currentSymptoms.length &&
      edits.symptoms.every((value, index) => value === currentSymptoms[index])
    if (!same) patch.symptoms = edits.symptoms
  }
  if (edits.otherSymptomText !== undefined) {
    const next = edits.otherSymptomText.trim() || null
    if (next !== (order.otherSymptomText ?? null)) patch.otherSymptomText = next
  }
  if (edits.additionalInformation !== undefined) {
    const next = edits.additionalInformation.trim() || null
    if (next !== (order.additionalInformation ?? null)) patch.additionalInformation = next
  }
  if (edits.patientFirstName !== undefined) {
    const next = edits.patientFirstName.trim()
    if (next && next !== order.patientFirstName) patch.patientFirstName = next
  }
  if (edits.email !== undefined) {
    const next = edits.email.trim()
    if (next !== order.email) patch.email = next
  }
  if (edits.patientDateOfBirth !== undefined) {
    const next = parseDateOnly(edits.patientDateOfBirth)
    if (next && next !== dateOnlyFromUtcDate(order.patientDateOfBirth)) {
      patch.patientDateOfBirth = utcDateFromDateOnly(next)
    }
  }
  if (edits.patientLastName !== undefined) {
    const next = edits.patientLastName.trim()
    if (next && next !== order.patientLastName) patch.patientLastName = next
  }
  if (edits.notePurpose !== undefined && edits.notePurpose !== order.notePurpose) {
    patch.notePurpose = edits.notePurpose
  }
  if (edits.otherNotePurpose !== undefined) {
    const next = edits.otherNotePurpose.trim() || null
    if (next !== (order.otherNotePurpose ?? null)) patch.otherNotePurpose = next
  }
  if (edits.absenceReason !== undefined && edits.absenceReason !== order.absenceReason) {
    patch.absenceReason = edits.absenceReason
  }
  if (edits.otherAbsenceReason !== undefined) {
    const next = edits.otherAbsenceReason.trim() || null
    if (next !== (order.otherAbsenceReason ?? null)) patch.otherAbsenceReason = next
  }
  return patch
}

function proposedValues(proposed: unknown) {
  const values =
    typeof proposed === 'object' && proposed !== null ? (proposed as Record<string, unknown>) : {}
  const day = (value: unknown) => (typeof value === 'string' ? parseDateOnly(value) : null)
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
  return {
    firstDay: day(values.firstDay),
    lastDay: day(values.lastDay),
    diagnosis: text(values.diagnosis),
  }
}

function revalidateIssue(caseId: string, submissionId?: string | null): void {
  revalidatePath('/admin/changes')
  revalidatePath('/admin/inbox')
  revalidatePath('/admin')
  revalidatePath(`/admin/cases/${caseId}`)
  if (submissionId) {
    revalidatePath('/admin/search')
    revalidatePath(`/admin/search/${submissionId}`)
    revalidatePath('/admin/review')
    revalidatePath('/admin/maybe')
    revalidatePath('/admin/approved')
    revalidatePath('/admin/denied')
  }
}
