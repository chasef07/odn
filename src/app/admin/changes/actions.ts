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
import { refundState } from '@/db/submission-lifecycle'
import {
  findSubmissionById,
  updateSubmissionDetails,
  type SubmissionDetailsPatch,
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
import { findChangeRequest, findSupportCase, listCaseMessages } from '@/db/support-cases'
import {
  SubmissionStatus,
  type ChangeRequest,
  type DenialChoice,
  type Submission,
} from '@/db/types'
import { adminAction, type AdminSession } from '@/lib/admin-session'
import {
  dateOnlyFromUtcDate,
  now,
  parseDateOnly,
  utcDateFromDateOnly,
  type DateOnly,
} from '@/lib/dates'
import { AGENT_SENDER, replySubject } from '@/lib/email-agent/cases'
import {
  allowsAction,
  defaultDeclineText,
  formatDollars,
  ISSUE_ACTIONS,
  issueKind,
  issueReply,
  issueTransition,
  NOTE_EMAIL_FAILED_REASON,
  takesText,
  type IssueAction,
} from '@/lib/email-agent/decisions'
import { mailCaseDraft, markCaseThreadRead } from '@/lib/email-agent/gmail/send'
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
}

export type ResolveIssueOptions = {
  noteEdits?: InlineNoteEdits
  denial?: DenialChoice
  maybe?: MaybeSubmissionInput
}

export type IssueResult = { ok: true; warning: string | null } | { ok: false; error: string }

const STANDARD_DENY_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.PENDING_REVIEW,
  SubmissionStatus.MAYBE,
  SubmissionStatus.MANUAL,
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
    text = '',
    options?: ResolveIssueOptions
  ): Promise<IssueResult> => {
    const parsed = actionSchema.safeParse(action)
    if (!parsed.success) return { ok: false, error: 'Unknown action' }
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: 'Not updated: the request was not found' }
    if (!allowsAction(request.kind, parsed.data)) {
      return { ok: false, error: 'That action does not fit this request' }
    }
    if (!isUndecided(request.status)) {
      return { ok: false, error: 'Not updated: this request was already decided. Reload the page' }
    }

    const order = request.submissionId ? await findSubmissionById(request.submissionId) : null
    const kind = issueKind(request.kind)
    const usesStandardDeny =
      parsed.data === 'deny' &&
      kind !== 'refund' &&
      order !== null &&
      STANDARD_DENY_STATUSES.has(order.status) &&
      options?.denial !== undefined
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
      : parsed.data === 'deny' && !usesStandardDeny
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
    const reply =
      usesStandardDeny || usesStandardMaybe
        ? null
        : issueReply(
            request.kind,
            parsed.data,
            parsed.data === 'deny' ? declineBody : (written?.data ?? ''),
            effect.refunded,
            order !== null
          )
    const firstSubject = reply ? ((await listCaseMessages(request.caseId))[0]?.subject ?? '') : ''
    const at = now()
    const decided = await decideChangeRequest(
      issueTransition(parsed.data),
      requestId,
      { at, decidedBy: admin.email },
      reply && {
        subject: replySubject(firstSubject),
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

    if (!reply) {
      if (parsed.data === 'askInfo') {
        await transitionCase('awaitPatient', request.caseId, { at: now() })
        await markCaseThreadRead(request.caseId)
      } else if (!effect.followUp) {
        await closeCaseIfSettled(request.caseId, admin.email, now())
        if (usesStandardDeny && order) {
          await settleOrderSupportCases(order.id, 'denied', admin.email, now())
        } else if (
          parsed.data === 'approve' &&
          (kind === 'dates' || kind === 'note') &&
          order &&
          order.status !== SubmissionStatus.MANUAL
        ) {
          await settleOrderSupportCases(order.id, 'approved', admin.email, now())
        }
      }
      revalidateIssue(request.caseId, request.submissionId)
      return { ok: true, warning: effect.warning }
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
    }
    revalidateIssue(request.caseId, request.submissionId)
    const warnings = [
      effect.warning,
      sent.ok ? null : `Decision saved, but the email to the patient was not sent: ${sent.error}.`,
    ].filter((warning) => warning !== null)
    return { ok: true, warning: warnings.length > 0 ? warnings.join(' ') : null }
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
      did: 'The order was denied and refunded',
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
  if (action === 'refund' && order?.status !== SubmissionStatus.MAYBE) {
    return { ok: false, error: 'Only a Maybe order can be refunded here. Reload the page' }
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
      action === 'refund' ? 'deny' : 'overrideDeny'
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

async function approveNoteIssue(
  request: ChangeRequest,
  order: Submission | null,
  admin: AdminSession,
  edits: InlineNoteEdits | undefined
): Promise<NoteIssueOutcome> {
  if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
  if (!order) return { ok: false, error: 'The order was not found' }
  if (!APPROVABLE_STATUSES.has(order.status)) {
    return { ok: false, error: `Cannot approve submission with status: ${order.status}` }
  }
  if (refundState(order.stripeRefundId) !== 'none') {
    return { ok: false, error: 'Cannot approve an order that has a refund' }
  }

  const currentFirst = dateOnlyFromUtcDate(order.firstDayOff)
  const currentLast = dateOnlyFromUtcDate(order.lastDayOff)
  const proposed = proposedValues(request.proposed)

  const firstDayOff = edits ? parseDateOnly(edits.firstDayOff) : (proposed.firstDay ?? currentFirst)
  const lastDayOff = edits ? parseDateOnly(edits.lastDayOff) : (proposed.lastDay ?? currentLast)
  if (!edits && issueKind(request.kind) === 'dates' && !proposed.firstDay && !proposed.lastDay) {
    return { ok: false, error: 'The request has no new dates' }
  }
  if (!firstDayOff || !lastDayOff) {
    return { ok: false, error: 'Enter valid first and last days off' }
  }
  if (firstDayOff < DATE_LIMITS.EARLIEST_DAY || lastDayOff < DATE_LIMITS.EARLIEST_DAY) {
    return { ok: false, error: `Every date must be ${DATE_LIMITS.EARLIEST_DAY} or later.` }
  }
  if (lastDayOff < firstDayOff) {
    return { ok: false, error: 'The last day is before the first day' }
  }

  let evaluationDate: string | undefined
  if (edits?.evaluationDate) {
    const parsedEval = parseDateOnly(edits.evaluationDate)
    if (!parsedEval || parsedEval < DATE_LIMITS.EARLIEST_DAY) {
      return { ok: false, error: 'Enter a valid evaluation date' }
    }
    evaluationDate = parsedEval
  }

  const patch = buildDetailPatch(order, firstDayOff, lastDayOff, edits)
  if (
    !edits &&
    issueKind(request.kind) === 'dates' &&
    order.status === SubmissionStatus.APPROVED &&
    Object.keys(patch).length === 0
  ) {
    return { ok: true, issued: false, warning: null }
  }

  const at = now()
  if (Object.keys(patch).length > 0) {
    await updateSubmissionDetails(order.id, patch, at)
  }

  const diagnosis = edits
    ? edits.diagnosis.trim() || undefined
    : (proposed.diagnosis ?? order.approvalDiagnosis ?? undefined)
  const withRestrictions = edits ? edits.withRestrictions : Boolean(order.approvalWithRestrictions)

  const approved = await approveOrReapproveOrder({
    submissionId: order.id,
    doctorId: admin.doctorId,
    evaluationDate,
    diagnosis,
    withRestrictions,
    at,
  })
  if (!approved.success) {
    return { ok: false, error: approved.error ?? 'Failed to issue note' }
  }
  return {
    ok: true,
    issued: true,
    warning: approved.warning ? `${approved.warning}. Resend the note from the order page.` : null,
  }
}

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
