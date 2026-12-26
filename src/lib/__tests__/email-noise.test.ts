import { describe, expect, it } from 'vitest'
import { noiseReason } from '@/lib/email-noise'

function email(fromAddress: string, headers: Record<string, string> = {}, labelIds = ['INBOX']) {
  return { fromAddress, headers, labelIds }
}

describe('noiseReason', () => {
  it('keeps plain customer mail, Auto-Submitted: no, and lookalike domains', () => {
    expect(noiseReason(email('patient@gmail.com'))).toBeNull()
    expect(noiseReason(email('patient@gmail.com', { 'auto-submitted': 'No' }))).toBeNull()
    expect(noiseReason(email('patient@notonlinedoctornote.com'))).toBeNull()
    expect(noiseReason(email('patient@stripe.com.example'))).toBeNull()
  })

  it('filters mail in the spam folder exactly like mail in the inbox', () => {
    const bulk = { 'list-unsubscribe': '<mailto:u@shop.example>' }
    expect(noiseReason(email('patient@gmail.com', {}, ['SPAM']))).toBeNull()
    expect(noiseReason(email('news@shop.example', bulk, ['SPAM']))).toBe('bulk')
  })

  it('skips own-domain, payment, voicemail, bounce, auto-reply, and bulk mail', () => {
    const cases = [
      ['own-domain', email('hello@onlinedoctornote.com')],
      ['own-domain', email('noreply@updates.onlinedoctornote.com')],
      ['own-domain', email('staff@acuityhealth.io')],
      ['payment-notice', email('notifications@stripe.com')],
      ['payment-notice', email('support@mercury.com')],
      ['payment-notice', email('receipts@mail.stripe.com')],
      ['voicemail-alert', email('voice-noreply@google.com')],
      ['bounce', email('mailer-daemon@googlemail.com')],
      ['bounce', email('postmaster@outlook.com')],
      ['auto-reply', email('patient@gmail.com', { 'auto-submitted': 'auto-replied' })],
      ['auto-reply', email('patient@gmail.com', { 'x-autoreply': 'yes' })],
      ['bulk', email('news@shop.example', { 'list-unsubscribe': '<mailto:u@shop.example>' })],
    ] as const

    for (const [reason, input] of cases) {
      expect(noiseReason(input)).toBe(reason)
    }
  })
})
