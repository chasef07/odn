import { describe, expect, it } from 'vitest'
import { decisionReply, draftsOnDecision } from '../decisions'

describe('decisionReply', () => {
  it('drafts the client wording for each decision that has one', () => {
    expect(decisionReply('DATES', 'approve', null)?.templateId).toBe('decision_note_updated')
    expect(decisionReply('EXTENSION', 'decline', null)?.templateId).toBe('decision_dates_declined')
    expect(decisionReply('DIAGNOSIS', 'decline', null)?.templateId).toBe('request_declined')
    expect(decisionReply('REFUND', 'approve', null)?.text).toContain(
      'We have issued your refund and voided the note.'
    )
  })

  it('drafts nothing where no wording is agreed, and says so', () => {
    expect(decisionReply('REFUND', 'decline', null)).toBeNull()
    expect(decisionReply('FORM', 'approve', null)).toBeNull()
    expect(draftsOnDecision('REFUND', 'decline')).toBe(false)
    expect(draftsOnDecision('REFUND', 'approve')).toBe(true)
    expect(draftsOnDecision('MAYBE_REPLY', 'approve')).toBe(false)
  })

  it('puts the doctor’s question in the needs-info draft and requires one', () => {
    expect(decisionReply('DATES', 'needInfo', 'Which day did you return?')?.text).toContain(
      'Which day did you return?'
    )
    expect(() => decisionReply('DATES', 'needInfo', null)).toThrow()
  })
})
