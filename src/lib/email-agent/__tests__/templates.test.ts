import { describe, expect, it } from 'vitest'
import { BANNED_PROMISES } from '../banned-promises'
import {
  DRAFT,
  TEMPLATES,
  renderTemplate,
  withSignOff,
  withAfterHoursNotice,
  withoutAfterHoursNotice,
  type TemplateId,
} from '../templates'

const MENTIONS_REFUND: TemplateId[] = [
  'decision_refund_issued',
  'decision_refund_declined',
  'decision_refund_issued_no_note',
  'decision_refund_declined_no_note',
  'ask_refund_reason',
  'queued_refund',
  'queued_refund_duplicate',
  'queued_refund_resent',
  'refund_already_started',
  'request_declined',
  'employer_feedback',
  'school_feedback',
  'not_able_to_include',
  'refund_confirm_void',
]

const CONFIDENTIAL =
  'CONFIDENTIAL. This message (and any attachments) is intended solely for the use of the intended recipient(s) and may contain information that is privileged, confidential, or proprietary. If you are not an intended recipient, please notify the sender, and then please delete and destroy all copies and attachments, and be advised that any review or dissemination of, or the taking of any action in reliance on, the information contained in or attached to this message is prohibited.'
const SIGNATURE_EN = `Thank you,\nThe OnlineDoctorNote.com Team\nhello@onlinedoctornote.com\n917-300-8543\n\n${CONFIDENTIAL}`
const SIGNATURE_ES = `Gracias,\nEl equipo de OnlineDoctorNote.com\nhello@onlinedoctornote.com\n917-300-8543\n\n${CONFIDENTIAL}`

const REFUND_VOIDS_NOTE: TemplateId[] = [
  'queued_refund',
  'queued_refund_duplicate',
  'queued_refund_resent',
]

function render(id: TemplateId): string {
  return renderTemplate(id, {
    question: 'Q?',
    submissions: '#X',
    which: 'end',
    submittedOn: 'D',
    firstDay: 'D',
    lastDay: 'D',
    limit: '3 days',
    asked: '5 days',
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
    expect(text.startsWith("Hello,\n\nWe've resent ")).toBe(true)
    expect(text).toContain('to the email address on your request (pat@example.com).')
    expect(text.endsWith(`\n\n${SIGNATURE_EN}`)).toBe(true)
    expect(renderTemplate('clarify', { question: 'Q?' }, 'es').text).toBe(
      `Hola,\n\nQ?\n\n${SIGNATURE_ES}`
    )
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
      if (id !== 'note_resent' && id !== 'queued_refund_resent')
        expect(text, id).not.toMatch(/resent|sent you/i)
      if (!MENTIONS_REFUND.includes(id)) expect(text, id).not.toMatch(/refund|money back/i)
      for (const phrase of BANNED_PROMISES) expect(text, id).not.toMatch(phrase)
    }
    for (const id of REFUND_VOIDS_NOTE) {
      expect(render(id), id).toContain('if a refund is made, your note is voided')
    }
  })

  it('signs every email once, including text a person typed', () => {
    for (const id of Object.keys(TEMPLATES) as TemplateId[]) {
      expect(render(id).endsWith(SIGNATURE_EN), id).toBe(true)
      expect(withSignOff(render(id)), id).toBe(render(id))
    }
    expect(withSignOff('See you.')).toBe(`See you.\n\n${SIGNATURE_EN}`)
  })

  it('words every decision reply as customer service, never as the doctor reviewing it', () => {
    const decisions = (Object.keys(TEMPLATES) as TemplateId[]).filter((id) =>
      id.startsWith('decision_')
    )
    expect(decisions).toHaveLength(9)
    for (const id of decisions) expect(TEMPLATES[id].body, id).not.toMatch(/doctor/i)
    expect(renderTemplate('decision_doctor_answer', { answer: 'We resent your note.' }).text).toBe(
      `Hello,\n\nWe resent your note.\n\n${SIGNATURE_EN}`
    )
  })
})

describe('after-hours notice', () => {
  const answered =
    "Thank you for your email. You have reached us outside of our regular business hours, but we're happy to help right away."
  const queued =
    'Thank you for your email. You have reached us outside of our regular business hours. Your message has been received and will be addressed as soon as our team is available.\n\nWe appreciate your patience and understanding.'

  it('opens the reply with the notice under the greeting and keeps the full answer', () => {
    const reply = renderTemplate('note_resent', { email: 'pat@example.com' })
    const noticed = withAfterHoursNotice(reply, 'answered')
    expect(noticed.templateId).toBe('note_resent')
    expect(noticed.text).toBe(reply.text.replace('Hello,\n\n', `Hello,\n\n${answered}\n\n`))
    expect(withAfterHoursNotice(renderTemplate('queued_refund'), 'queued').text).toBe(
      renderTemplate('queued_refund').text.replace('Hello,\n\n', `Hello,\n\n${queued}\n\n`)
    )
  })

  it('writes the notice in Spanish under a Spanish greeting', () => {
    const reply = renderTemplate('clarify', { question: '¿Qué fecha necesita?' }, 'es')
    const text = withAfterHoursNotice(reply, 'queued').text
    expect(text.startsWith('Hola,\n\nGracias por su correo. ')).toBe(true)
    expect(text).toContain('fuera de nuestro horario de atención habitual')
    expect(text).toContain('disponible.\n\nAgradecemos su paciencia y comprensión.\n\n¿Qué')
    expect(text).toContain(`\n\n¿Qué fecha necesita?\n\n${SIGNATURE_ES}`)
  })

  it('refuses a reply without a greeting instead of guessing where the notice goes', () => {
    const bare = { ...renderTemplate('note_resent', { email: 'pat@example.com' }), text: 'Hello' }
    expect(() => withAfterHoursNotice(bare, 'answered')).toThrow('no greeting')
  })

  it('strips the notice back off so an earlier reply still matches the template', () => {
    const reply = renderTemplate('ask_reference')
    for (const notice of ['answered', 'queued'] as const) {
      expect(withoutAfterHoursNotice(withAfterHoursNotice(reply, notice).text)).toBe(reply.text)
    }
    const spanish = renderTemplate('clarify', { question: 'Q?' }, 'es')
    expect(withoutAfterHoursNotice(withAfterHoursNotice(spanish, 'answered').text)).toBe(
      spanish.text
    )
    expect(withoutAfterHoursNotice(reply.text)).toBe(reply.text)
  })
})
