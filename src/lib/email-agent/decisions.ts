import {
  NO_REPLY_REFUND,
  SubmissionStatus,
  type ChangeRequestKind,
  type Submission,
} from '@/db/types'
import { TEMPLATES, renderTemplate, wrapEmailBody, type Reply, type TemplateId } from './templates'

export const ISSUE_ACTIONS = ['approve', 'deny', 'askInfo', 'handled', 'refund'] as const

export type IssueAction = (typeof ISSUE_ACTIONS)[number]

export type IssueKind = 'refund' | 'dates' | 'note' | 'question' | 'handOff'

export type DoctorIssueKind = Exclude<IssueKind, 'handOff'>

export function issueKind(kind: ChangeRequestKind): IssueKind {
  switch (kind) {
    case 'REFUND':
      return 'refund'
    case 'DATES':
    case 'EXTENSION':
      return 'dates'
    case 'DIAGNOSIS':
    case 'MAYBE_REPLY':
      return 'note'
    case 'REVIEW':
      return 'handOff'
    case 'FORM':
      return 'question'
  }
}

export function isNoteIssue(kind: ChangeRequestKind): boolean {
  const issue = issueKind(kind)
  return issue === 'dates' || issue === 'note'
}

export function isNoReplyRefund(request: { kind: ChangeRequestKind; proposed: unknown }): boolean {
  const { kind, proposed } = request
  return (
    kind === 'REFUND' &&
    typeof proposed === 'object' &&
    proposed !== null &&
    'reason' in proposed &&
    proposed.reason === NO_REPLY_REFUND
  )
}

export function isDoctorDecision(kind: ChangeRequestKind): boolean {
  return issueKind(kind) !== 'handOff'
}

export function allowsAction(kind: ChangeRequestKind, action: IssueAction): boolean {
  if (action === 'refund') return issueKind(kind) !== 'refund'
  return isDoctorDecision(kind) === (action !== 'handled')
}

export function takesText(kind: ChangeRequestKind, action: IssueAction, hasOrder = true): boolean {
  if (action === 'askInfo') return true
  if (action !== 'approve') return false
  const issue = issueKind(kind)
  return issue === 'question' || (issue === 'note' && !hasOrder)
}

const ASK_ANYTHING_ELSE = 'Is there anything else the doctor should know about your request?'

export function askForInfo(kind: ChangeRequestKind, proposed: unknown): string {
  const values =
    typeof proposed === 'object' && proposed !== null ? (proposed as Record<string, unknown>) : {}
  const given = (key: string) => values[key] !== undefined && values[key] !== null
  switch (issueKind(kind)) {
    case 'refund':
      return given('reason')
        ? ASK_ANYTHING_ELSE
        : 'Could you tell us a little more about why you would like a refund?'
    case 'dates':
      if (!given('firstDay') && !given('lastDay')) {
        return 'Could you confirm the exact first and last day you need on the note, and why the dates changed?'
      }
      return given('reason')
        ? ASK_ANYTHING_ELSE
        : 'Could you tell us a little more about why the dates on your note need to change?'
    case 'note':
    case 'question':
    case 'handOff':
      return 'Could you tell us a little more, so the doctor can help with your request?'
  }
}

type NoteRecord = Pick<Submission, 'status' | 'approvalEmailSentAt'>

export function neverHadNote(order: NoteRecord | null): boolean {
  return (
    order !== null &&
    order.status !== SubmissionStatus.APPROVED &&
    order.approvalEmailSentAt === null
  )
}

export function defaultDeclineText(kind: ChangeRequestKind, order: NoteRecord | null): string {
  switch (issueKind(kind)) {
    case 'refund':
      return TEMPLATES[declineTemplateId('refund', order)].body
    case 'dates':
      return 'Sorry, you have already reached the limit for note changes, so we are not able to change the dates on your note at this time. Your current note stays valid.'
    case 'note':
      return 'Sorry, you have already reached the limit for note changes, so we are not able to make this change to your note at this time. Your current note stays valid.'
    case 'question':
    case 'handOff':
      return TEMPLATES.decision_question_declined.body
  }
}

export type IssueTransition = 'approve' | 'decline' | 'needInfo'

export function issueTransition(action: IssueAction): IssueTransition {
  switch (action) {
    case 'deny':
    case 'refund':
      return 'decline'
    case 'askInfo':
      return 'needInfo'
    case 'approve':
    case 'handled':
      return 'approve'
  }
}

export const EMAIL_UNSENT =
  'Nothing was done: an earlier decision email on this case was not sent. Retry it on this page first, or mark it as sent.'

export const REFUND_UNKNOWN =
  'A refund for this order was started but its outcome is unknown. Settle it on the order page, then decide here.'

export const NOTE_EMAIL_FAILED_REASON = 'note email failed: resend the note from the order page'

function declineTemplateId(issue: IssueKind, order: NoteRecord | null): TemplateId {
  if (issue === 'refund') {
    return neverHadNote(order) ? 'decision_refund_declined_no_note' : 'decision_refund_declined'
  }
  if (issue === 'dates') return 'decision_dates_declined'
  return 'decision_question_declined'
}

export function issueReply(
  kind: ChangeRequestKind,
  action: IssueAction,
  text: string,
  refundAmount: string | null,
  order: NoteRecord | null
): Reply | null {
  const issue = issueKind(kind)
  if (action === 'refund' || (action === 'approve' && issue === 'refund')) {
    if (refundAmount === null) throw new Error('A refund reply needs the amount')
    return renderTemplate(
      neverHadNote(order) ? 'decision_refund_issued_no_note' : 'decision_refund_issued',
      { amount: refundAmount }
    )
  }
  switch (action) {
    case 'approve':
      if (issue === 'dates' || (issue === 'note' && order !== null)) return null
      return renderTemplate('decision_doctor_answer', { answer: text })
    case 'deny': {
      const templateId = declineTemplateId(issue, order)
      const trimmed = text.trim()
      if (trimmed.length > 0) {
        return { templateId, slots: {}, text: wrapEmailBody(trimmed) }
      }
      return renderTemplate(templateId)
    }
    case 'askInfo':
      return renderTemplate('decision_needs_info', { question: text })
    case 'handled':
      return null
  }
}

export function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}

export function daysOff(count: number): string {
  return `${count} ${count === 1 ? 'day' : 'days'} off`
}
