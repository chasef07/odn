import { describe, expect, it } from 'vitest'
import { NO_DETAILS, threadText, validateRequestDetails } from '../extract-request'
import type { InboundEmail } from '../types'

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: 'sam.sample@example.com',
  subject: 'Diagnosis',
  bodyText: 'Yes,   I still want it\non my note.',
  receivedAt: '2026-12-07T15:00:00.000Z',
  lastSystemEmail: null,
  history: [
    { from: 'patient', text: 'Please add strep throat.', sentAt: '2026-12-06T15:00:00.000Z' },
    { from: 'us', text: 'I authorize it (our wording).', sentAt: '2026-12-06T16:00:00.000Z' },
  ],
}

const raw = {
  ...NO_DETAILS,
  dayToChange: 'none' as const,
  dateChange: 'none' as const,
  refundRequest: 'none' as const,
  newestAsksRefund: false,
  refundForAnotherOrder: false,
  refundReason: 'none' as const,
  employerNextStep: 'none' as const,
}

describe('validateRequestDetails', () => {
  it('keeps an authorization quote only when a patient message contains it', () => {
    const kept = validateRequestDetails(
      { ...raw, authorizationQuote: 'yes, i still want it on my note' },
      EMAIL
    )
    expect(kept.authorizationQuote).toBe('yes, i still want it on my note')
    const ours = validateRequestDetails({ ...raw, authorizationQuote: 'I authorize it' }, EMAIL)
    expect(ours.authorizationQuote).toBeNull()
  })

  it('parses dates and drops ones that are not calendar days', () => {
    const details = validateRequestDetails(
      { ...raw, firstDay: ' 2026-12-06 ', lastDay: '2026-02-30' },
      EMAIL
    )
    expect(details.firstDay).toBe('2026-12-06')
    expect(details.lastDay).toBeNull()
  })

  it('turns a none choice into null and keeps a real one', () => {
    const none = validateRequestDetails(raw, EMAIL)
    expect([none.dayToChange, none.refundReason, none.employerNextStep]).toEqual([null, null, null])
    const chosen = validateRequestDetails(
      {
        ...raw,
        dayToChange: 'last',
        refundReason: 'duplicate_charge',
        employerNextStep: 'refund',
      },
      EMAIL
    )
    expect([chosen.dayToChange, chosen.refundReason, chosen.employerNextStep]).toEqual([
      'last',
      'duplicate_charge',
      'refund',
    ])
  })

  it('turns blank text into null', () => {
    expect(validateRequestDetails({ ...raw, diagnosis: '  ' }, EMAIL).diagnosis).toBeNull()
  })

  it.each(['none', 'No', 'NULL', ' n/a '])('turns the placeholder %j into null', (placeholder) => {
    expect(validateRequestDetails({ ...raw, diagnosis: placeholder }, EMAIL).diagnosis).toBeNull()
  })

  it('keeps text that only starts like a placeholder', () => {
    expect(validateRequestDetails({ ...raw, diagnosis: 'Nausea' }, EMAIL).diagnosis).toBe('Nausea')
  })
})

describe('threadText', () => {
  it('labels both sides in order and ends with the newest patient message', () => {
    expect(threadText(EMAIL)).toBe(
      [
        'PATIENT:\nPlease add strep throat.',
        'US:\nI authorize it (our wording).',
        'PATIENT:\nSubject: Diagnosis\n\nYes,   I still want it\non my note.',
      ].join('\n\n---\n\n')
    )
  })
})
