import { describe, expect, it } from 'vitest'
import {
  allowsAction,
  askForInfo,
  defaultDeclineText,
  formatDollars,
  isDoctorDecision,
  isNoteIssue,
  issueKind,
  issueReply,
  issueTransition,
  takesText,
} from '../decisions'

describe('support issue decisions', () => {
  it('sorts each request into the card Jason sees', () => {
    expect(issueKind('REFUND')).toBe('refund')
    expect(issueKind('DATES')).toBe('dates')
    expect(issueKind('EXTENSION')).toBe('dates')
    expect(issueKind('DIAGNOSIS')).toBe('note')
    expect(issueKind('MAYBE_REPLY')).toBe('note')
    expect(issueKind('FORM')).toBe('question')
    expect(issueKind('REVIEW')).toBe('handOff')
    expect(isNoteIssue('DATES')).toBe(true)
    expect(isNoteIssue('DIAGNOSIS')).toBe(true)
    expect(isNoteIssue('REFUND')).toBe(false)
    expect(isNoteIssue('FORM')).toBe(false)
  })

  it("keeps hand-offs out of Jason's queue", () => {
    expect(isDoctorDecision('REFUND')).toBe(true)
    expect(isDoctorDecision('FORM')).toBe(true)
    expect(isDoctorDecision('REVIEW')).toBe(false)
  })

  it('gives every doctor decision approve, deny and ask, and lets anything be handled', () => {
    for (const kind of ['REFUND', 'DATES', 'DIAGNOSIS'] as const) {
      expect(allowsAction(kind, 'approve')).toBe(true)
      expect(allowsAction(kind, 'deny')).toBe(true)
      expect(allowsAction(kind, 'askInfo')).toBe(true)
      expect(allowsAction(kind, 'handled')).toBe(true)
    }
    expect(allowsAction('REVIEW', 'handled')).toBe(true)
    expect(allowsAction('REVIEW', 'approve')).toBe(false)
    expect(allowsAction('REVIEW', 'deny')).toBe(false)
    expect(allowsAction('REVIEW', 'askInfo')).toBe(false)
  })

  it('needs written text only to ask for info or to answer a question without a linked order', () => {
    expect(takesText('REFUND', 'askInfo')).toBe(true)
    expect(takesText('FORM', 'approve')).toBe(true)
    expect(takesText('REVIEW', 'handled')).toBe(false)
    expect(takesText('DIAGNOSIS', 'approve', false)).toBe(true)
    expect(takesText('DIAGNOSIS', 'approve', true)).toBe(false)
    expect(takesText('REFUND', 'approve')).toBe(false)
    expect(takesText('DATES', 'approve')).toBe(false)
    expect(takesText('DATES', 'deny')).toBe(false)
  })

  it('records approve, decline, needs info, or handled on anything but a hand-off', () => {
    expect(issueTransition('REFUND', 'approve')).toBe('approve')
    expect(issueTransition('REVIEW', 'handled')).toBe('approve')
    expect(issueTransition('REFUND', 'handled')).toBe('handle')
    expect(issueTransition('REFUND', 'deny')).toBe('decline')
    expect(issueTransition('REFUND', 'askInfo')).toBe('needInfo')
  })

  it('emails the agreed wording for each action and skips extra replies when a note email goes out', () => {
    expect(issueReply('REFUND', 'approve', '', '$24.95')?.text).toContain(
      'We have issued a refund of $24.95'
    )
    expect(() => issueReply('REFUND', 'approve', '')).toThrow('amount')
    expect(issueReply('DATES', 'approve', '')).toBeNull()
    expect(issueReply('DIAGNOSIS', 'approve', '', undefined, true)).toBeNull()
    expect(issueReply('DIAGNOSIS', 'approve', 'Updated answer.', undefined, false)?.text).toContain(
      'Updated answer.'
    )
    expect(issueReply('REFUND', 'deny', '')?.templateId).toBe('decision_refund_declined')
    expect(issueReply('EXTENSION', 'deny', '')?.templateId).toBe('decision_dates_declined')
    expect(
      issueReply('EXTENSION', 'deny', 'Sorry, you already reached the limit.')?.text
    ).toContain('Sorry, you already reached the limit.')
    expect(issueReply('FORM', 'deny', '')?.templateId).toBe('decision_question_declined')
    expect(issueReply('DATES', 'askInfo', 'Which day did you return?')?.text).toContain(
      'Which day did you return?'
    )
    expect(issueReply('FORM', 'approve', 'We do not fill out that form.')?.text).toContain(
      'We do not fill out that form.'
    )
    expect(issueReply('REVIEW', 'handled', '')).toBeNull()
    expect(issueReply('REVIEW', 'approve', 'We resent your note.')).toMatchObject({
      templateId: 'decision_doctor_answer',
      text: expect.stringContaining('We resent your note.'),
    })
  })

  it('provides an editable default decline message per issue kind', () => {
    expect(defaultDeclineText('DATES')).toMatch(/already reached the limit/)
    expect(defaultDeclineText('DIAGNOSIS')).toMatch(/already reached the limit/)
    expect(defaultDeclineText('REFUND')).toMatch(/not able to issue a refund/)
    expect(defaultDeclineText('FORM')).toMatch(/not able to help/)
    for (const kind of ['REFUND', 'FORM', 'REVIEW'] as const) {
      expect(defaultDeclineText(kind)).not.toMatch(/doctor/i)
    }
  })

  it('formats cents as dollars', () => {
    expect(formatDollars(2495)).toBe('$24.95')
  })
})

describe('askForInfo', () => {
  it('asks for the dates only when the request has none', () => {
    expect(askForInfo('DATES', {})).toMatch(/exact first and last day/)
    const dated = askForInfo('DATES', { firstDay: '2026-12-08', lastDay: '2026-12-10' })
    expect(dated).not.toMatch(/first and last day/)
    expect(dated).toMatch(/why the dates on your note need to change/)
    const extension = askForInfo('EXTENSION', { reason: 'still sick', lastDay: '2026-12-12' })
    expect(extension).not.toMatch(/first and last day|why/)
  })

  it('asks why a refund is wanted only when the reason is missing', () => {
    expect(askForInfo('REFUND', { reason: null })).toMatch(/why you would like a refund/)
    expect(askForInfo('REFUND', { reason: 'duplicate_charge' })).not.toMatch(/why/)
  })

  it('asks a question for the doctor to say more', () => {
    expect(askForInfo('DIAGNOSIS', { diagnosis: 'flu' })).toMatch(/tell us a little more/)
  })
})
