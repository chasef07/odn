import type { GmailEmail } from '@/lib/gmail'

export type NoiseReason =
  'own-domain' | 'payment-notice' | 'voicemail-alert' | 'bounce' | 'auto-reply' | 'bulk'

const OWN_DOMAINS = ['onlinedoctornote.com', 'acuityhealth.io']
const PAYMENT_DOMAINS = ['stripe.com', 'mercury.com']
const VOICEMAIL_SENDERS = ['voice-noreply@google.com']
const BOUNCE_LOCAL_PARTS = ['mailer-daemon', 'postmaster']

type NoiseInput = Pick<GmailEmail, 'fromAddress' | 'headers'>

function inDomain(domain: string, domains: string[]): boolean {
  return domains.some((owned) => domain === owned || domain.endsWith(`.${owned}`))
}

export function isOwnAddress(address: string): boolean {
  return inDomain(address.slice(address.lastIndexOf('@') + 1), OWN_DOMAINS)
}

export function noiseReason({ fromAddress, headers }: NoiseInput): NoiseReason | null {
  const at = fromAddress.lastIndexOf('@')
  const localPart = fromAddress.slice(0, at)
  const domain = fromAddress.slice(at + 1)
  const autoSubmitted = headers['auto-submitted']?.trim().toLowerCase()

  if (isOwnAddress(fromAddress)) return 'own-domain'
  if (inDomain(domain, PAYMENT_DOMAINS)) return 'payment-notice'
  if (VOICEMAIL_SENDERS.includes(fromAddress)) return 'voicemail-alert'
  if (BOUNCE_LOCAL_PARTS.includes(localPart)) return 'bounce'
  if ((autoSubmitted && autoSubmitted !== 'no') || 'x-autoreply' in headers) return 'auto-reply'
  if ('list-unsubscribe' in headers) return 'bulk'
  return null
}
