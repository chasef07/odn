import { describe, expect, it } from 'vitest'
import { patientText, validateExtraction } from '../extract'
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

const EMPTY = { reference: null, firstName: null, lastName: null, dateOfBirth: null }

describe('validateExtraction', () => {
  it('keeps fields the email contains', () => {
    expect(
      validateExtraction(
        {
          reference: '#914645e0',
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
        { reference: null, firstName: '  ', lastName: '', dateOfBirth: '1990-02-30' },
        EMAIL
      )
    ).toEqual(EMPTY)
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
