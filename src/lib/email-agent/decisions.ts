import type { ChangeRequestKind } from '@/db/types'
import { renderTemplate, type Reply } from './templates'

export const ISSUE_ACTIONS = [
  'refund',
  'changeDates',
  'deny',
  'askInfo',
  'answer',
  'handled',
] as const

export type IssueAction = (typeof ISSUE_ACTIONS)[number]

export type IssueKind = 'refund' | 'dates' | 'question' | 'handOff'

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

export const ISSUE_ACTIONS_FOR: Record<IssueKind, readonly IssueAction[]> = {
  refund: ['refund', 'deny', 'askInfo'],
  dates: ['changeDates', 'deny', 'askInfo'],
  question: ['answer'],
  handOff: ['handled'],
}

export function allowsAction(kind: ChangeRequestKind, action: IssueAction): boolean {
  return ISSUE_ACTIONS_FOR[issueKind(kind)].includes(action)
}

export function takesText(action: IssueAction): boolean {
  return action === 'askInfo' || action === 'answer'
}

export type IssueTransition = 'approve' | 'decline' | 'needInfo'

export function issueTransition(action: IssueAction): IssueTransition {
  switch (action) {
    case 'deny':
      return 'decline'
    case 'askInfo':
      return 'needInfo'
    case 'refund':
    case 'changeDates':
    case 'answer':
    case 'handled':
      return 'approve'
  }
}

export function issueReply(
  kind: ChangeRequestKind,
  action: IssueAction,
  text: string
): Reply | null {
  switch (action) {
    case 'refund':
      return renderTemplate('decision_refund_issued')
    case 'changeDates':
      return renderTemplate('decision_note_updated')
    case 'deny':
      return renderTemplate(
        issueKind(kind) === 'refund' ? 'decision_refund_declined' : 'decision_dates_declined'
      )
    case 'askInfo':
      return renderTemplate('decision_needs_info', { question: text })
    case 'answer':
      return renderTemplate('decision_doctor_answer', { answer: text })
    case 'handled':
      return null
  }
}
