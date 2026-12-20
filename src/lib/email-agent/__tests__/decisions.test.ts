import { describe, expect, it } from 'vitest'
import {
  allowsAction,
  formatDollars,
  isDoctorDecision,
  issueKind,
  issueReply,
  issueTransition,
  stepAfterDecision,
  takesText,
} from '../decisions'

describe('support issue decisions', () => {
  it('sorts each request into the card Jason sees', () => {
    expect(issueKind('REFUND')).toBe('refund')
    expect(issueKind('DATES')).toBe('dates')
    expect(issueKind('EXTENSION')).toBe('dates')
    expect(issueKind('DIAGNOSIS')).toBe('question')
    expect(issueKind('MAYBE_REPLY')).toBe('question')
    expect(issueKind('FORM')).toBe('question')
    expect(issueKind('REVIEW')).toBe('handOff')
  })

  it("keeps hand-offs out of Jason's queue", () => {
    expect(isDoctorDecision('REFUND')).toBe(true)
    expect(isDoctorDecision('FORM')).toBe(true)
    expect(isDoctorDecision('REVIEW')).toBe(false)
  })

  it('gives every doctor decision approve, deny and ask, and a hand-off only handled', () => {
    for (const kind of ['REFUND', 'DATES', 'DIAGNOSIS'] as const) {
      expect(allowsAction(kind, 'approve')).toBe(true)
      expect(allowsAction(kind, 'deny')).toBe(true)
      expect(allowsAction(kind, 'askInfo')).toBe(true)
      expect(allowsAction(kind, 'handled')).toBe(false)
    }
    expect(allowsAction('REVIEW', 'handled')).toBe(true)
    expect(allowsAction('REVIEW', 'approve')).toBe(false)
  })

  it('needs written text only to ask for info or to answer a question', () => {
    expect(takesText('REFUND', 'askInfo')).toBe(true)
    expect(takesText('FORM', 'approve')).toBe(true)
    expect(takesText('REFUND', 'approve')).toBe(false)
    expect(takesText('DATES', 'deny')).toBe(false)
  })

  it('records approve, decline or needs info', () => {
    expect(issueTransition('approve')).toBe('approve')
    expect(issueTransition('handled')).toBe('approve')
    expect(issueTransition('deny')).toBe('decline')
    expect(issueTransition('askInfo')).toBe('needInfo')
  })

  it('emails the agreed wording for each action', () => {
    expect(issueReply('REFUND', 'approve', '', '$24.95')?.text).toContain(
      'we have issued a refund of $24.95'
    )
    expect(() => issueReply('REFUND', 'approve', '')).toThrow('amount')
    expect(issueReply('DATES', 'approve', '')?.templateId).toBe('decision_note_updated')
    expect(issueReply('REFUND', 'deny', '')?.templateId).toBe('decision_refund_declined')
    expect(issueReply('EXTENSION', 'deny', '')?.templateId).toBe('decision_dates_declined')
    expect(issueReply('FORM', 'deny', '')?.templateId).toBe('decision_question_declined')
    expect(issueReply('DATES', 'askInfo', 'Which day did you return?')?.text).toContain(
      'Which day did you return?'
    )
    expect(issueReply('FORM', 'approve', 'We do not fill out that form.')?.text).toContain(
      'We do not fill out that form.'
    )
    expect(issueReply('REVIEW', 'handled', '')).toBeNull()
  })

  it('closes the case after a final decision, and waits on the patient after a question', () => {
    expect(stepAfterDecision('approve', [{ status: 'APPROVED' }])).toBe('close')
    expect(stepAfterDecision('deny', [{ status: 'DECLINED' }])).toBe('close')
    expect(stepAfterDecision('askInfo', [{ status: 'NEEDS_INFO' }])).toBe('awaitPatient')
    expect(stepAfterDecision('approve', [{ status: 'APPROVED' }, { status: 'PENDING' }])).toBeNull()
    expect(stepAfterDecision('deny', [{ status: 'NEEDS_INFO' }])).toBeNull()
  })

  it('formats cents as dollars', () => {
    expect(formatDollars(2495)).toBe('$24.95')
  })
})
