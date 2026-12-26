import { describe, expect, it } from 'vitest'
import { forwardedEmail } from '@/lib/clinic-forward'

const OUTLOOK = [
  '________________________________',
  'From: Pat Doe <pat.doe@example.com>',
  'Sent: Monday, December 14, 2026 9:12 AM',
  'To: Hello <hello@platinumhealthclinic.com>',
  'Subject: My note',
  '',
  'Please change my dates to Dec 10.',
].join('\n')

const GMAIL = [
  '---------- Forwarded message ---------',
  'From: Pat Doe <Pat.Doe@example.com>',
  'Date: Mon, Dec 14, 2026 at 9:12 AM',
  'Subject: My note',
  'To: <hello@platinumhealthclinic.com>',
  '',
  '',
  'Please change my dates to Dec 10.',
].join('\n')

function forward(bodyText: string) {
  return forwardedEmail({ subject: 'Fwd: My note', bodyText })
}

describe('forwardedEmail', () => {
  it.each([
    ['Gmail', GMAIL],
    ['Gmail with a signature above', `-- \nPlatinum Health Clinic\n\n${GMAIL}`],
    ['Gmail with a wrapped sender', GMAIL.replace('Doe <', 'Doe\n<')],
    ['Gmail, HTML only', GMAIL.replace(/</g, '&lt;').replace(/>/g, '&gt;')],
    [
      'Apple Mail',
      '> Begin forwarded message:\n> \n> From: Pat Doe <pat.doe@example.com>\n> Subject: My note\n> Date: December 14, 2026\n> To: hello@platinumhealthclinic.com\n> \n> Please change my dates to Dec 10.',
    ],
    [
      'Outlook',
      '________________________________\nFrom: Pat Doe <pat.doe@example.com>\nSent: Monday, December 14, 2026 9:12 AM\nTo: hello@platinumhealthclinic.com\nSubject: My note\n\nPlease change my dates to Dec 10.',
    ],
    [
      'Outlook for iPhone',
      '\nGet Outlook for iOS<https://aka.ms/o0ukef>\n________________________________\nFrom: Pat Doe <pat.doe@example.com>\nSent: Monday, December 14, 2026 9:12 AM\nTo: Hello <hello@platinumhealthclinic.com>\nSubject: My note\n\nPlease change my dates to Dec 10.',
    ],
    [
      'Outlook, HTML only, with blank lines between the headers',
      '\n\nFrom: Pat Doe &lt;pat.doe@example.com&gt;\n\nSent: Monday, December 14, 2026 9:12 AM\n\nTo: Hello &lt;hello@platinumhealthclinic.com&gt;\n\nSubject: My note\n\n\nPlease change my dates to Dec 10.',
    ],
    [
      'Outlook, plain text',
      '-----Original Message-----\nFrom: Pat Doe <pat.doe@example.com>\nSent: Monday, December 14, 2026 9:12 AM\nTo: hello@platinumhealthclinic.com\nSubject: My note\n\nPlease change my dates to Dec 10.',
    ],
    [
      'iPhone',
      'Sent from my iPhone\n\nBegin forwarded message:\n\n> From: Pat Doe <pat.doe@example.com>\n> Date: December 14, 2026\n> To: hello@platinumhealthclinic.com\n> Subject: My note\n> \n> Please change my dates to Dec 10.',
    ],
  ])('reads the patient and only their words from a forward: %s', (_, body) => {
    expect(forward(body.replace(/\n/g, '\r\n'))).toEqual({
      fromAddress: 'pat.doe@example.com',
      fromHeader: expect.stringContaining('pat.doe@example.com'),
      subject: 'My note',
      bodyText: 'Please change my dates to Dec 10.',
    })
  })

  it('takes the outer sender when the patient forwarded or quoted our own email', () => {
    const inner = GMAIL.replace(
      'Pat Doe <Pat.Doe@example.com>',
      'Support <hello@onlinedoctornote.com>'
    )
    expect(forward(`${GMAIL}\n\n${inner}`)).toMatchObject({
      fromAddress: 'pat.doe@example.com',
      bodyText: expect.stringContaining('Please change my dates'),
    })
    expect(
      forward(`${GMAIL}\n\nOn Mon, Dec 14 Support wrote:\n> Your refund was sent`)?.bodyText
    ).toBe('Please change my dates to Dec 10.')
  })

  it('keeps a patient message that itself starts like a header', () => {
    const text = 'Date: Dec 10 to 12\nPlease cancel and refund me.\n\nThanks'
    expect(forward(OUTLOOK.replace('Please change my dates to Dec 10.', text))?.bodyText).toBe(text)
  })

  it.each([
    'Get Outlook for iOS <https://aka.ms/o0ukef>',
    'Sent from Outlook for iOS<https://aka.ms/o0ukef>',
    'Sent from Mail<https://go.microsoft.com/fwlink/?LinkId=550986> for Windows',
  ])('reads past the mail app line "%s"', (line) => {
    expect(forward(`${line}\n${OUTLOOK}`)?.fromAddress).toBe('pat.doe@example.com')
  })

  it('reads a reply in which the patient quotes the clinic', () => {
    const quoted = OUTLOOK.replace('pat.doe@example.com', 'hello@platinumhealthclinic.com')
    expect(forward(`${OUTLOOK}\n\n${quoted}`)).toMatchObject({
      fromAddress: 'pat.doe@example.com',
      bodyText: 'Please change my dates to Dec 10.',
    })
  })

  it.each([
    ["Pat O'Brien <pat.o'brien@example.com>", "pat.o'brien@example.com"],
    ['a&b@example.com', 'a&b@example.com'],
    ['Pat &lt;pat.o&#39;brien@example.com&gt;', "pat.o'brien@example.com"],
    ['Pat <pat@example.com<mailto:pat@example.com>>', 'pat@example.com'],
    ['"Doe, Pat" <pat@example.com>', 'pat@example.com'],
    ['pat@example.com [mailto:pat@example.com]', 'pat@example.com'],
  ])('reads the whole address in %s', (sender, address) => {
    expect(forward(GMAIL.replace('Pat Doe <Pat.Doe@example.com>', sender))?.fromAddress).toBe(
      address
    )
  })

  it.each([
    ['no forward in it', 'Can you help this patient? Her email is pat.doe@example.com'],
    ['a name without an address', GMAIL.replace(' <Pat.Doe@example.com>', '')],
    ['two addresses', GMAIL.replace('Pat Doe <', 'other@example.com <')],
    ['our own address', GMAIL.replace('Pat.Doe@example.com', 'hello@onlinedoctornote.com')],
    [
      'the clinic itself as sender',
      GMAIL.replace('Pat.Doe@example.com', 'hello@platinumhealthclinic.com'),
    ],
    ['a note from the clinic above it', `Please refund this patient.\n\n${GMAIL}`],
    ['a note between the signature and the forward', `-- \nPlatinum\n\nRefund her.\n\n${GMAIL}`],
    ['a conversation with a newer message', `${GMAIL}\n\n${GMAIL}\n\nLATEST: refund me`],
    ['a website form robot', GMAIL.replace('Pat.Doe@', 'no-reply@')],
    ['a form robot', GMAIL.replace('Pat.Doe@', 'forms.noreply@')],
    ['a notification robot', GMAIL.replace('Pat.Doe@', 'notifications@')],
    ['a link to another address', GMAIL.replace('.com>', '.com<mailto:sam@example.com>>')],
    ['a note that starts like a phone signature', `Sent from my office, refund her\n${GMAIL}`],
    ['an invisible character in the address', GMAIL.replace('Pat.Doe@', 'Pat\u200b.Doe@')],
    ['another reply address', GMAIL.replace('Date:', 'Reply-To: pat@other.example\nDate:')],
    ['half an address', GMAIL.replace('Pat.Doe@example.com', 'Pat Doe@example.com')],
    ['no date line, so it may be plain text', GMAIL.replace(/^Date:.*\n/m, '')],
  ])('refuses to guess when there is %s', (_, body) => {
    expect(forward(body)).toBeNull()
  })
})
