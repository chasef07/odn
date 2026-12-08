import { describe, expect, it } from 'vitest'
import { DRAFT, TEMPLATES, renderTemplate, type TemplateId } from '../templates'

describe('templates', () => {
  it('marks every template as a draft for the client to confirm', () => {
    for (const template of Object.values(TEMPLATES)) expect(template.status).toBe(DRAFT)
  })

  it('wraps the body in the greeting and the team sign-off', () => {
    const text = renderTemplate('note_resent').text
    expect(text.startsWith("Hi there,\n\nWe've resent ")).toBe(true)
    expect(text.endsWith('\n\nThank you,\nThe OnlineDoctorNote Team')).toBe(true)
  })

  it('fills slots and refuses a missing one', () => {
    expect(renderTemplate('maybe_repeat', { question: 'Q?' }).text).toContain(
      "Here's what we asked:\n\nQ?\n\n"
    )
    expect(() => renderTemplate('maybe_repeat')).toThrow('needs the slot question')
  })

  it.each(Object.keys(TEMPLATES) as TemplateId[])('%s claims nothing it cannot back', (id) => {
    const text = renderTemplate(id, {
      offlineLine: '',
      question: 'Q?',
      submissions: '#X',
      submittedOn: 'D',
      firstDay: 'D',
      reason: 'R',
      answer: 'A',
    }).text
    if (id !== 'note_resent') expect(text).not.toMatch(/resent|refund|sent you/i)
  })
})
