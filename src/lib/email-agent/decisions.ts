import type { CaseTransition } from '@/db/support-case-lifecycle'
import type { ChangeRequest, ChangeRequestKind } from '@/db/types'
import { renderTemplate, type Reply } from './templates'

export const ISSUE_ACTIONS = ['approve', 'deny', 'askInfo', 'handled'] as const

export type IssueAction = (typeof ISSUE_ACTIONS)[number]

export type IssueKind = 'refund' | 'dates' | 'question' | 'handOff'

export type DoctorIssueKind = Exclude<IssueKind, 'handOff'>

export function issueKind(kind: ChangeRequestKind): IssueKind {
  switch (kind) {
    case 'REFUND':
      return 'refund'
    case 'DATES':
    case 'EXTENSION':
      return 'dates'
    case 'REVIEW':
      return 'handOff'
    case 'DIAGNOSIS':
    case 'MAYBE_REPLY':
    case 'FORM':
      return 'question'
  }
}

export function isDoctorDecision(kind: ChangeRequestKind): boolean {
  return issueKind(kind) !== 'handOff'
}

export function allowsAction(kind: ChangeRequestKind, action: IssueAction): boolean {
  return isDoctorDecision(kind) ? action !== 'handled' : action === 'handled'
}

export function takesText(kind: ChangeRequestKind, action: IssueAction): boolean {
  return action === 'askInfo' || (action === 'approve' && issueKind(kind) === 'question')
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
    case 'question':
    case 'handOff':
      return 'Could you tell us a little more, so the doctor can help with your request?'
  }
}

export type IssueTransition = 'approve' | 'decline' | 'needInfo'

export function issueTransition(action: IssueAction): IssueTransition {
  switch (action) {
    case 'deny':
      return 'decline'
    case 'askInfo':
      return 'needInfo'
    case 'approve':
    case 'handled':
      return 'approve'
  }
}

export function issueReply(
  kind: ChangeRequestKind,
  action: IssueAction,
  text: string,
  refundAmount: string | null = null
): Reply | null {
  const issue = issueKind(kind)
  switch (action) {
    case 'approve':
      if (issue === 'refund') {
        if (refundAmount === null) throw new Error('A refund reply needs the amount')
        return renderTemplate('decision_refund_issued', { amount: refundAmount })
      }
      if (issue === 'dates') return renderTemplate('decision_note_updated')
      return renderTemplate('decision_doctor_answer', { answer: text })
    case 'deny':
      if (issue === 'refund') return renderTemplate('decision_refund_declined')
      if (issue === 'dates') return renderTemplate('decision_dates_declined')
      return renderTemplate('decision_question_declined')
    case 'askInfo':
      return renderTemplate('decision_needs_info', { question: text })
    case 'handled':
      return null
  }
}

export function stepAfterDecision(
  action: IssueAction,
  requests: Pick<ChangeRequest, 'status'>[]
): CaseTransition | null {
  if (action === 'askInfo') return 'awaitPatient'
  if (requests.some((request) => request.status === 'PENDING' || request.status === 'NEEDS_INFO')) {
    return null
  }
  return 'close'
}

export function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}
