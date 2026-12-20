'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { refundForCustomer } from '@/app/admin/_actions/shared'
import { findSubmissionById } from '@/db/submissions'
import { decideChangeRequest, describeRefusal, isUndecided } from '@/db/support-case-lifecycle'
import { findChangeRequest, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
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
  stepAfterDecision,
  takesText,
  type IssueAction,
} from '@/lib/email-agent/decisions'
import { mailCaseDraft } from '@/lib/email-agent/gmail/send'

const actionSchema = z.enum(ISSUE_ACTIONS)
const textSchema = z
  .string()
  .trim()
  .min(1, 'Write the message for the patient')
  .max(2000, 'Keep the message under 2000 characters')

export type IssueResult = { ok: true } | { ok: false; error: string }

type Done = { ok: true } | { ok: false; error: string }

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
      }
    )
    revalidateIssue(request.caseId)
    if (!decided.ok) {
      const done = effect.did ? `${effect.did}, but the request ` : 'The request '
      return { ok: false, error: `${done}was not updated: ${describeRefusal(decided.refusal)}` }
    }
    if (!reply) return { ok: true }

    const sent = await mailCaseDraft(request.caseId, {
      at: now(),
      draftedAt: at,
      from: AGENT_SENDER,
      body: reply.text,
      sentBy: admin.email,
      tag: null,
      step: stepAfterDecision(parsed.data, await listCaseChangeRequests(request.caseId)),
    })
    revalidateIssue(request.caseId)
    if (!sent.ok) {
      return {
        ok: false,
        error: `Decision saved, but the email to the patient was not sent: ${sent.error}. Send it from the case page.`,
      }
    }
    return { ok: true }
  }
)

type Effect =
  { ok: true; did: string | null; refunded: string | null } | { ok: false; error: string }

async function runEffect(
  action: IssueAction,
  request: ChangeRequest,
  admin: AdminSession
): Promise<Effect> {
  if (action !== 'approve') return { ok: true, did: null, refunded: null }
  const kind = issueKind(request.kind)
  if (kind === 'refund') {
    if (!request.submissionId) return { ok: false, error: 'No order is linked to this request' }
    const order = await findSubmissionById(request.submissionId)
    if (!order?.paymentAmount) return { ok: false, error: 'No payment is linked to this request' }
    const refunded = await refundForCustomer(request.submissionId, admin.doctorId, now())
    if (!refunded.success) return { ok: false, error: refunded.error ?? 'The refund failed' }
    return {
      ok: true,
      did: 'The refund was issued',
      refunded: formatDollars(order.paymentAmount),
    }
  }
  if (kind === 'dates') {
    const changed = await changeDates(request)
    return changed.ok ? { ok: true, did: 'The new note was sent', refunded: null } : changed
  }
  return { ok: true, did: null, refunded: null }
}

async function changeDates(request: ChangeRequest): Promise<Done> {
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
  try {
    await reissueNote(
      { submissionId: submission.id, kind: 'DATES', value: { firstDayOff, lastDayOff } },
      { sendPatientEmail: deliverApprovalEmail }
    )
    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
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
