import { describe, expect, it } from 'vitest'
import { noiseReason } from '@/lib/email-noise'

function email(fromAddress: string, headers: Record<string, string> = {}, labelIds = ['INBOX']) {
  return { fromAddress, headers, labelIds }
}

describe('noiseReason', () => {
  it('keeps a plain customer email', () => {
    expect(noiseReason(email('patient@gmail.com'))).toBeNull()
  })

  it('keeps an email that says Auto-Submitted: no', () => {
    expect(noiseReason(email('patient@gmail.com', { 'auto-submitted': 'No' }))).toBeNull()
  })

  it('does not mistake a lookalike domain for one of ours', () => {
    expect(noiseReason(email('patient@notonlinedoctornote.com'))).toBeNull()
    expect(noiseReason(email('patient@stripe.com.example'))).toBeNull()
  })

  it.each([
    ['spam', email('patient@gmail.com', {}, ['SPAM'])],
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
  ])('skips %s mail from %o', (reason, input) => {
    expect(noiseReason(input)).toBe(reason)
  })
})
