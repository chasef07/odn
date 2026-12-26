import { isOwnAddress } from '@/lib/email-noise'
import { withoutQuotedReply } from '@/lib/gmail'

const CLINIC_DOMAIN = 'platinumhealthclinic.com'
const FROM = /^\*?From:\*?\s/i
const NEXT_FIELD = /^\*?(To|Cc|Sent|Date|Subject|Reply-To|Importance):/i
const SENT_AT = /^\*?(Sent|Date):/i
const REPLY_TO = /^\*?Reply-To:/i
const NOT_A_NOTE =
  /^(-+\s*(Forwarded|Original) message\s*-+|Begin forwarded message:|_{8,}|-{8,}|Sent from my \w+|Get Outlook for \w+(<\S*>)?)$/i
const SIGNATURE_START = /^--$/
const FORWARD_SUBJECT = /^\s*(fwd?|fw):\s*/i
const WHOLE_ADDRESS = /^[^\s<>()[\]",;:@]{1,64}@[^\s<>()[\]",;:@]{1,255}$/
const NO_REPLY = /^(no|do-?not)[-_.]?reply/
const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&amp;': '&',
}

export type ForwardedEmail = {
  fromAddress: string
  fromHeader: string
  subject: string
  bodyText: string
}

export function isClinicAddress(address: string): boolean {
  return address.toLowerCase().endsWith(`@${CLINIC_DOMAIN}`)
}

type Block = { start: number; end: number; header: string[] }

function blockAt(lines: string[], start: number): Block | null {
  const header: string[] = []
  let end = start
  for (; end < lines.length; end += 1) {
    if (lines[end] !== '') header.push(lines[end])
    else if (!NEXT_FIELD.test(lines.slice(end).find((line) => line !== '') ?? '')) break
  }
  return header.some((line) => SENT_AT.test(line)) ? { start, end, header } : null
}

function hasNote(above: string[]): boolean {
  const signature = above.findIndex((line) => SIGNATURE_START.test(line))
  const signatureEnd = above.indexOf('', signature)
  const written =
    signature === -1
      ? above
      : [...above.slice(0, signature), ...(signatureEnd === -1 ? [] : above.slice(signatureEnd))]
  return written.some((line) => line !== '' && !NOT_A_NOTE.test(line))
}

function senderOf({ header }: Block): { name: string; address: string } | null {
  const next = header.findIndex((line) => NEXT_FIELD.test(line))
  const sender = header
    .slice(0, next)
    .join(' ')
    .replace(FROM, '')
    .replace(/&(lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity])
    .replace(/\[mailto:([^\]]*)\]/i, '<$1>')
    .trim()
  const open = sender.indexOf('<')
  const name = (open === -1 ? '' : sender.slice(0, open)).trim()
  const address = open === -1 ? sender : /^<([^<>]*)>$/.exec(sender.slice(open))?.[1].trim()
  if (address === undefined || !WHOLE_ADDRESS.test(address)) return null
  if (name.includes('@') && name.replace(/["']/g, '').toLowerCase() !== address.toLowerCase()) {
    return null
  }
  return { name: name.includes('@') ? '' : name, address: address.toLowerCase() }
}

export function forwardedEmail(email: {
  subject: string
  bodyText: string
}): ForwardedEmail | null {
  const received = email.bodyText.replace(/\r\n?/g, '\n').split('\n')
  const first = received.findIndex((line) => FROM.test(line.replace(/^>\s?/, '').trim()))
  if (first === -1) return null
  const lines = received[first].startsWith('>')
    ? received.map((line) => line.replace(/^> ?/, ''))
    : received
  const trimmed = lines.map((line) => line.trim())
  const [forward, ...inner] = trimmed.flatMap((line, index) => {
    const block = FROM.test(line) ? blockAt(trimmed, index) : null
    return block ? [block] : []
  })
  if (!forward || hasNote(trimmed.slice(0, forward.start))) return null
  if (inner.some((block) => !isOwnAddress(senderOf(block)?.address ?? ''))) return null
  const sender = senderOf(forward)
  if (!sender || NO_REPLY.test(sender.address)) return null
  if (isClinicAddress(sender.address) || isOwnAddress(sender.address)) return null
  if (forward.header.some((line) => REPLY_TO.test(line))) return null
  return {
    fromAddress: sender.address,
    fromHeader: sender.name === '' ? sender.address : `${sender.name} <${sender.address}>`,
    subject: email.subject.replace(FORWARD_SUBJECT, ''),
    bodyText: withoutQuotedReply(lines.slice(forward.end).join('\n')),
  }
}
