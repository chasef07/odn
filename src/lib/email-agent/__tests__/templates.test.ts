import { describe, expect, it } from 'vitest'
import { BANNED_PROMISES } from '../banned-promises'
import { DRAFT, TEMPLATES, renderTemplate, type TemplateId } from '../templates'

const MENTIONS_REFUND: TemplateId[] = [
  'decision_refund_issued',
  'decision_refund_declined',
  'ask_refund_reason',
  'queued_refund',
  'queued_refund_duplicate',
  'refund_already_started',
  'request_declined',
  'employer_feedback',
  'school_feedback',
  'not_able_to_include',
]

const REFUND_VOIDS_NOTE: TemplateId[] = [
  'ask_refund_reason',
  'queued_refund',
  'queued_refund_duplicate',
]

function render(id: TemplateId): string {
  return renderTemplate(id, {
    question: 'Q?',
    submissions: '#X',
    which: 'end',
    submittedOn: 'D',
    firstDay: 'D',
    reason: 'R',
    answer: 'A',
    reference: '#A1B2C3D4',
    email: 'pat@example.com',
    amount: '$24.95',
  }).text
}

describe('templates', () => {
  it('marks every template as a draft and wraps rendered output in greeting and sign-off', () => {
    for (const template of Object.values(TEMPLATES)) expect(template.status).toBe(DRAFT)
    const text = renderTemplate('note_resent', { email: 'pat@example.com' }).text
    expect(text.startsWith("Hi there,\n\nWe've resent ")).toBe(true)
    expect(text).toContain('to the email address on your request (pat@example.com).')
    expect(text.endsWith('\n\nThank you,\nThe OnlineDoctorNote Team')).toBe(true)
  })

  it('fills slots and refuses a missing one', () => {
    expect(renderTemplate('maybe_repeat', { question: 'Q?' }).text).toContain(
      "Here's what we asked:\n\nQ?\n\n"
    )
    expect(() => renderTemplate('maybe_repeat')).toThrow('needs the slot question')
  })

  it('enforces refund-void notice and zero banned or unbacked claims across every template', () => {
    for (const id of Object.keys(TEMPLATES) as TemplateId[]) {
      const text = render(id)
      if (id !== 'note_resent') expect(text, id).not.toMatch(/resent|sent you/i)
      if (!MENTIONS_REFUND.includes(id)) expect(text, id).not.toMatch(/refund|money back/i)
      for (const phrase of BANNED_PROMISES) expect(text, id).not.toMatch(phrase)
    }
    for (const id of REFUND_VOIDS_NOTE) {
      expect(render(id), id).toContain('if a refund is made, your note is voided')
    }
  })
})
