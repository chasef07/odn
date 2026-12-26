import { describe, expect, it } from 'vitest'
import { forwardedEmail } from '@/lib/clinic-forward'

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
    ['no date line, so it may be plain text', GMAIL.replace(/^Date:.*\n/m, '')],
  ])('refuses to guess when there is %s', (_, body) => {
    expect(forward(body)).toBeNull()
  })
})
