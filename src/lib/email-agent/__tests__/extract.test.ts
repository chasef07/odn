import { describe, expect, it } from 'vitest'
import { validateExtraction } from '../extract'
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
