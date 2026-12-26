import { isOwnAddress } from '@/lib/email-noise'
import { withoutQuotedReply } from '@/lib/gmail'

const CLINIC_DOMAIN = 'platinumhealthclinic.com'
const FROM = /^\*?From:\*?\s/i
const NEXT_FIELD = /^\*?(To|Cc|Sent|Date|Subject|Reply-To):/i
const SENT_AT = /^\*?(Sent|Date):/i
const FORWARD_MARKER =
  /^(-+\s*(Forwarded|Original) message\s*-+|Begin forwarded message:|_{8,}|-{8,})$/i
const SIGNATURE_START = /^--$/
const ADDRESS = /[^\s<>()[\]"',;:&@]+@[^\s<>()[\]"',;:&@]+/g
const FORWARD_SUBJECT = /^\s*(fwd?|fw):\s*/i

export type ForwardedEmail = {
  fromAddress: string
  fromHeader: string
  subject: string
  bodyText: string
}

export function isClinicAddress(address: string): boolean {
  return address.toLowerCase().endsWith(`@${CLINIC_DOMAIN}`)
}

function linesOf(body: string): string[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.find((line) => line.trim() !== '')
  return first?.startsWith('>') ? lines.map((line) => line.replace(/^> ?/, '')) : lines
}

function hasNote(above: string[]): boolean {
  const signature = above.findIndex((line) => SIGNATURE_START.test(line))
  return (signature === -1 ? above : above.slice(0, signature)).some(
    (line) => line !== '' && !FORWARD_MARKER.test(line)
  )
}

function soleAddress(text: string): string | null {
  const found = new Set((text.match(ADDRESS) ?? []).map((address) => address.toLowerCase()))
  const [address] = found
  if (found.size !== 1 || isClinicAddress(address) || isOwnAddress(address)) return null
  return address
}

export function forwardedEmail(email: {
  subject: string
  bodyText: string
}): ForwardedEmail | null {
  const lines = linesOf(email.bodyText)
  const trimmed = lines.map((line) => line.trim())
  const start = trimmed.findIndex((line) => FROM.test(line))
  if (start === -1 || hasNote(trimmed.slice(0, start))) return null
  const blank = trimmed.indexOf('', start)
  const end = blank === -1 ? trimmed.length : blank
  const header = trimmed.slice(start, end)
  if (!header.some((line) => SENT_AT.test(line))) return null
  const next = header.findIndex((line) => NEXT_FIELD.test(line))
  const sender = header.slice(0, next).join(' ').replace(FROM, '').trim()
  const fromAddress = soleAddress(sender)
  if (!fromAddress) return null
  const name = sender.split(/<|&lt;|\[/)[0].trim()
  return {
    fromAddress,
    fromHeader: name === '' || name.includes('@') ? fromAddress : `${name} <${fromAddress}>`,
    subject: email.subject.replace(FORWARD_SUBJECT, ''),
    bodyText: withoutQuotedReply(lines.slice(end).join('\n')),
  }
}
