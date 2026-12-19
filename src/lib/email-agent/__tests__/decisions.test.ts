import { describe, expect, it } from 'vitest'
import { allowsAction, issueKind, issueReply, issueTransition } from '../decisions'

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

  it('offers only the buttons that fit the request', () => {
    expect(allowsAction('REFUND', 'refund')).toBe(true)
    expect(allowsAction('REFUND', 'changeDates')).toBe(false)
    expect(allowsAction('DATES', 'changeDates')).toBe(true)
    expect(allowsAction('EXTENSION', 'refund')).toBe(false)
    expect(allowsAction('DIAGNOSIS', 'answer')).toBe(true)
    expect(allowsAction('DIAGNOSIS', 'deny')).toBe(false)
    expect(allowsAction('REVIEW', 'handled')).toBe(true)
    expect(allowsAction('REVIEW', 'refund')).toBe(false)
  })

  it('records approve, decline or needs info', () => {
    expect(issueTransition('refund')).toBe('approve')
    expect(issueTransition('changeDates')).toBe('approve')
    expect(issueTransition('answer')).toBe('approve')
    expect(issueTransition('handled')).toBe('approve')
    expect(issueTransition('deny')).toBe('decline')
    expect(issueTransition('askInfo')).toBe('needInfo')
  })

  it('emails the agreed wording for each action', () => {
    expect(issueReply('REFUND', 'refund', '')?.text).toContain(
      'We have issued your refund and voided the note.'
    )
    expect(issueReply('DATES', 'changeDates', '')?.templateId).toBe('decision_note_updated')
    expect(issueReply('REFUND', 'deny', '')?.templateId).toBe('decision_refund_declined')
    expect(issueReply('EXTENSION', 'deny', '')?.templateId).toBe('decision_dates_declined')
    expect(issueReply('DATES', 'askInfo', 'Which day did you return?')?.text).toContain(
      'Which day did you return?'
    )
    expect(issueReply('FORM', 'answer', 'We do not fill out that form.')?.text).toContain(
      'We do not fill out that form.'
    )
    expect(issueReply('REVIEW', 'handled', '')).toBeNull()
  })
})
