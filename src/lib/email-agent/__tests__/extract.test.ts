import { describe, expect, it } from 'vitest'
import { noteStatusPrompt, patientText, validateExtraction } from '../extract'
import type { InboundEmail } from '../types'

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: 'pat.example@example.com',
  subject: 'Missing note #914645E0',
  bodyText: 'I am Pat Example, born 1990-01-01.',
  receivedAt: '2026-12-07T15:00:00.000Z',
  lastSystemEmail: null,
}

const EMPTY = {
  reference: null,
  chosenReference: null,
  firstName: null,
  lastName: null,
  dateOfBirth: null,
}

describe('validateExtraction', () => {
  it('keeps fields the email contains', () => {
    expect(
      validateExtraction(
        {
          reference: '#914645e0',
          chosenReference: null,
          firstName: ' Pat ',
          lastName: 'Example',
          dateOfBirth: '1990-01-01',
        },
        EMAIL
      )
    ).toEqual({
      reference: '914645E0',
      firstName: 'Pat',
      lastName: 'Example',
      dateOfBirth: '1990-01-01',
    })
  })

  it('drops a reference the email does not contain', () => {
    expect(validateExtraction({ ...EMPTY, reference: 'ABCDEF12' }, EMAIL).reference).toBeNull()
  })

  it('drops a reference that is not 8 hex characters', () => {
    const email = { ...EMAIL, subject: 'Missing note #91464' }
    expect(validateExtraction({ ...EMPTY, reference: '91464' }, email).reference).toBeNull()
  })

  it('drops blank names and an invalid date of birth', () => {
    expect(
      validateExtraction(
        { ...EMPTY, firstName: '  ', lastName: '', dateOfBirth: '1990-02-30' },
        EMAIL
      )
    ).toEqual({ reference: null, firstName: null, lastName: null, dateOfBirth: null })
  })
})

describe('validateExtraction with history', () => {
  const THREAD: InboundEmail = {
    ...EMAIL,
    subject: 'Re: Missing note',
    bodyText: 'My date of birth is 1990-01-01.',
    history: [
      {
        from: 'patient',
        text: 'Subject: Missing note\n\nMy reference is #914645E0.',
        sentAt: '2026-12-07T14:00:00.000Z',
      },
      { from: 'us', text: 'We found #A1B2C3D4 and #B2C3D4E5.', sentAt: '2026-12-07T14:01:00.000Z' },
    ],
  }

  it('keeps a reference the patient gave in an earlier message', () => {
    expect(validateExtraction({ ...EMPTY, reference: '914645E0' }, THREAD).reference).toBe(
      '914645E0'
    )
  })

  it('drops a reference only our own reply contains', () => {
    expect(validateExtraction({ ...EMPTY, reference: 'A1B2C3D4' }, THREAD).reference).toBeNull()
  })
})

describe('a request the patient picks from our list by its date', () => {
  const LISTED: InboundEmail = {
    ...EMAIL,
    subject: 'Re: Missing note',
    bodyText: 'The one from December 19, 2026',
    receivedAt: '2026-12-20T21:00:00.000Z',
    history: [
      {
        from: 'patient',
        text: 'Subject: Missing note\n\nI never received the note I paid for yesterday.',
        sentAt: '2026-12-20T20:57:00.000Z',
      },
      {
        from: 'us',
        text: 'We found more than one request under this email address:\n\n#B1B2C3D4, submitted December 19, 2026\n#A1B2C3D4, submitted November 21, 2026',
        sentAt: '2026-12-20T20:58:00.000Z',
      },
    ],
  }

  it('keeps a reference from our list', () => {
    expect(validateExtraction({ ...EMPTY, chosenReference: '#b1b2c3d4' }, LISTED).reference).toBe(
      'B1B2C3D4'
    )
  })

  it('drops a chosen reference we never listed', () => {
    expect(
      validateExtraction({ ...EMPTY, chosenReference: 'C1B2C3D4' }, LISTED).reference
    ).toBeNull()
    expect(validateExtraction({ ...EMPTY, chosenReference: 'B1B2C3D4' }, EMAIL).reference).toBe(
      null
    )
  })

  it('prefers a reference the patient wrote', () => {
    const written = { ...LISTED, bodyText: 'It is #A1B2C3D4' }
    expect(
      validateExtraction({ ...EMPTY, reference: 'A1B2C3D4', chosenReference: 'B1B2C3D4' }, written)
        .reference
    ).toBe('A1B2C3D4')
  })

  it("shows the model our list and the day the email came, so 'yesterday' and 'the 19th' resolve", () => {
    const prompt = noteStatusPrompt(LISTED)
    expect(prompt).toContain(patientText(LISTED))
    expect(prompt).toContain('#B1B2C3D4, submitted December 19, 2026')
    expect(prompt).toContain('2026-12-20')
  })

  it('sends only the patient text when we listed nothing', () => {
    expect(noteStatusPrompt(EMAIL)).toBe(patientText(EMAIL))
  })
})

describe('patientText', () => {
  it('joins the patient messages oldest first and leaves out ours', () => {
    expect(
      patientText({
        ...EMAIL,
        history: [
          { from: 'patient', text: 'first', sentAt: '2026-12-07T14:00:00.000Z' },
          { from: 'us', text: 'ours', sentAt: '2026-12-07T14:01:00.000Z' },
        ],
      })
    ).toBe(`first\n\n---\n\nSubject: ${EMAIL.subject}\n\n${EMAIL.bodyText}`)
  })
})
