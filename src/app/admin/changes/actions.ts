'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { refundForCustomer } from '@/app/admin/_actions/shared'
import { refundState } from '@/db/submission-lifecycle'
import { findSubmissionById } from '@/db/submissions'
import {
  closeCase,
  decideChangeRequest,
  describeRefusal,
  holdsDecisionReply,
  isUndecided,
  sendDraft,
  type FollowUp,
} from '@/db/support-case-lifecycle'
import {
  findChangeRequest,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
} from '@/db/support-cases'
import type { ChangeRequest } from '@/db/types'
import { adminAction, type AdminSession } from '@/lib/admin-session'
import { dateOnlyFromUtcDate, now, parseDateOnly } from '@/lib/dates'
import { deliverApprovalEmail } from '@/lib/email'
import { reissueNote } from '@/lib/email-agent/actions/reissue-note'
import { AGENT_SENDER, replySubject } from '@/lib/email-agent/cases'
import {
  allowsAction,
  formatDollars,
  ISSUE_ACTIONS,
  issueKind,
  issueReply,
  issueTransition,
  NOTE_EMAIL_FAILED_REASON,
  takesText,
  type IssueAction,
} from '@/lib/email-agent/decisions'
import { mailCaseDraft } from '@/lib/email-agent/gmail/send'
import { NoteEmailFailedError } from '@/lib/note-reissue'

const actionSchema = z.enum(ISSUE_ACTIONS)
const textSchema = z
  .string()
  .trim()
  .min(1, 'Write the message for the patient')
  .max(2000, 'Keep the message under 2000 characters')

export type IssueResult = { ok: true; warning: string | null } | { ok: false; error: string }

export const resolveIssue = adminAction(
  async (admin, requestId: string, action: IssueAction, text = ''): Promise<IssueResult> => {
    const parsed = actionSchema.safeParse(action)
    if (!parsed.success) return { ok: false, error: 'Unknown action' }
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: 'Not updated: the request was not found' }
    if (!allowsAction(request.kind, parsed.data)) {
      return { ok: false, error: 'That action does not fit this request' }
    }
    const written = takesText(request.kind, parsed.data) ? textSchema.safeParse(text) : null
    if (written && !written.success) return { ok: false, error: written.error.issues[0].message }
    if (!isUndecided(request.status)) {
      return { ok: false, error: 'Not updated: this request was already decided. Reload the page' }
    }

    const effect = await runEffect(parsed.data, request, admin)
    if (!effect.ok) return effect

    const reply = issueReply(request.kind, parsed.data, written?.data ?? '', effect.refunded)
    const firstSubject = (await listCaseMessages(request.caseId))[0]?.subject ?? ''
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
    revalidateIssue(request.caseId)
    if (!decided.ok) {
      const done = effect.did ? `${effect.did}, but the request ` : 'The request '
      return { ok: false, error: `${done}was not updated: ${describeRefusal(decided.refusal)}` }
    }
    if (!reply) {
      if (parsed.data === 'handled') await closeIfSettled(request.caseId, admin.email)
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
    revalidateIssue(request.caseId)
    const warnings = [
      effect.warning,
      sent.ok ? null : `Decision saved, but the email to the patient was not sent: ${sent.error}.`,
    ].filter((warning) => warning !== null)
    return { ok: true, warning: warnings.length > 0 ? warnings.join(' ') : null }
  }
)

async function closeIfSettled(caseId: string, by: string): Promise<void> {
  const [supportCase, requests] = await Promise.all([
    findSupportCase(caseId),
    listCaseChangeRequests(caseId),
  ])
  if (!supportCase || supportCase.draftedAt !== null || supportCase.status === 'CLOSED') return
  if (requests.some((open) => isUndecided(open.status))) return
  await closeCase(caseId, { at: now(), by })
  revalidateIssue(caseId)
}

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
  admin: AdminSession
): Promise<Effect> {
  const kind = issueKind(request.kind)
  if (action === 'deny' && kind === 'refund' && request.submissionId) {
    const order = await findSubmissionById(request.submissionId)
    if (order && refundState(order.stripeRefundId) !== 'none') {
      return {
        ok: false,
        error: 'This order already has a refund, so it cannot be denied. Approve to record it.',
      }
    }
  }
  if (action !== 'approve') return NO_EFFECT
  if (kind === 'refund') {
    if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
    const order = await findSubmissionById(request.submissionId)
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
    const refunded = await refundForCustomer(request.submissionId, admin.doctorId, now())
    if (!refunded.success) return { ok: false, error: refunded.error ?? 'The refund failed' }
    return {
      ok: true,
      did: 'The refund was issued',
      refunded: formatDollars(order.paymentAmount),
      warning: null,
      followUp: null,
    }
  }
  if (kind === 'dates') {
    const changed = await changeDates(request)
    if (!changed.ok) return changed
    return {
      ok: true,
      did: changed.reissued ? 'The new note was issued' : null,
      refunded: null,
      warning: changed.warning,
      followUp: changed.warning
        ? { summary: 'Resend the new note: its email failed', reason: NOTE_EMAIL_FAILED_REASON }
        : null,
    }
  }
  return NO_EFFECT
}

type Changed =
  { ok: true; reissued: boolean; warning: string | null } | { ok: false; error: string }

async function changeDates(request: ChangeRequest): Promise<Changed> {
  if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
  const submission = await findSubmissionById(request.submissionId)
  if (!submission) return { ok: false, error: 'The order was not found' }
  const proposed = proposedDays(request.proposed)
  const firstDayOff = proposed.firstDay ?? dateOnlyFromUtcDate(submission.firstDayOff)
  const lastDayOff = proposed.lastDay ?? dateOnlyFromUtcDate(submission.lastDayOff)
  if (proposed.firstDay === null && proposed.lastDay === null) {
    return { ok: false, error: 'The request has no new dates' }
  }
  if (lastDayOff < firstDayOff) return { ok: false, error: 'The last day is before the first day' }
  const current = {
    first: dateOnlyFromUtcDate(submission.firstDayOff),
    last: dateOnlyFromUtcDate(submission.lastDayOff),
  }
  if (current.first === firstDayOff && current.last === lastDayOff) {
    return { ok: true, reissued: false, warning: null }
  }
  try {
    await reissueNote(
      { submissionId: submission.id, kind: 'DATES', value: { firstDayOff, lastDayOff } },
      { sendPatientEmail: deliverApprovalEmail }
    )
    return { ok: true, reissued: true, warning: null }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (error instanceof NoteEmailFailedError) {
      return {
        ok: true,
        reissued: true,
        warning: `The dates changed and the new note was issued, but its email failed (${message}). Resend the note from the order page.`,
      }
    }
    return { ok: false, error: `Dates not changed: ${message}` }
  }
}

function proposedDays(proposed: unknown) {
  const values =
    typeof proposed === 'object' && proposed !== null ? (proposed as Record<string, unknown>) : {}
  const day = (value: unknown) => (typeof value === 'string' ? parseDateOnly(value) : null)
  return { firstDay: day(values.firstDay), lastDay: day(values.lastDay) }
}

function revalidateIssue(caseId: string): void {
  revalidatePath('/admin/changes')
  revalidatePath('/admin/inbox')
  revalidatePath('/admin')
  revalidatePath(`/admin/cases/${caseId}`)
}
