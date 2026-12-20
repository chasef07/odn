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
  it('marks every template as a draft for the client to confirm', () => {
    for (const template of Object.values(TEMPLATES)) expect(template.status).toBe(DRAFT)
  })

  it('wraps the body in the greeting and the team sign-off', () => {
    const text = renderTemplate('note_resent', { email: 'pat@example.com' }).text
    expect(text.startsWith("Hi there,\n\nWe've resent ")).toBe(true)
    expect(text.endsWith('\n\nThank you,\nThe OnlineDoctorNote Team')).toBe(true)
  })

  it('names the address the note was resent to', () => {
    expect(renderTemplate('note_resent', { email: 'pat@example.com' }).text).toContain(
      'to the email address on your request (pat@example.com).'
    )
  })

  it('fills slots and refuses a missing one', () => {
    expect(renderTemplate('maybe_repeat', { question: 'Q?' }).text).toContain(
      "Here's what we asked:\n\nQ?\n\n"
    )
    expect(() => renderTemplate('maybe_repeat')).toThrow('needs the slot question')
  })

  it.each(Object.keys(TEMPLATES) as TemplateId[])('%s claims nothing it cannot back', (id) => {
    const text = render(id)
    if (id !== 'note_resent') expect(text).not.toMatch(/resent|sent you/i)
    if (!MENTIONS_REFUND.includes(id)) expect(text).not.toMatch(/refund|money back/i)
    for (const phrase of BANNED_PROMISES) expect(text).not.toMatch(phrase)
  })

  it.each(REFUND_VOIDS_NOTE)('%s says a refund voids the note', (id) => {
    expect(render(id)).toContain('if a refund is made, your note is voided')
  })
})
