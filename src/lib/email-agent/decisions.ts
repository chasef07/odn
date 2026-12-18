import type { ChangeRequestKind } from '@/db/types'
import { renderTemplate, type Reply, type TemplateId } from './templates'

export type Decision = 'approve' | 'decline' | 'needInfo'

const DECISION_TEMPLATES: Partial<
  Record<ChangeRequestKind, Partial<Record<Exclude<Decision, 'needInfo'>, TemplateId>>>
> = {
  DATES: { approve: 'decision_note_updated', decline: 'decision_dates_declined' },
  EXTENSION: { approve: 'decision_note_updated', decline: 'decision_dates_declined' },
  DIAGNOSIS: { approve: 'decision_note_updated', decline: 'request_declined' },
  REFUND: { approve: 'decision_refund_issued' },
}

export function decisionReply(
  kind: ChangeRequestKind,
  decision: Decision,
  question: string | null
): Reply | null {
  if (decision === 'needInfo') {
    if (question === null) throw new Error('Needs info takes the question for the patient')
    return renderTemplate('decision_needs_info', { question })
  }
  const templateId = DECISION_TEMPLATES[kind]?.[decision]
  return templateId ? renderTemplate(templateId) : null
}

export function draftsOnDecision(
  kind: ChangeRequestKind,
  decision: Exclude<Decision, 'needInfo'>
): boolean {
  return DECISION_TEMPLATES[kind]?.[decision] !== undefined
}
