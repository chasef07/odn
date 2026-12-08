import { describe, expect, it } from 'vitest'
import { validateReplyDetails } from '../extract-reply'

describe('validateReplyDetails', () => {
  it('keeps a valid first day and a follow-up', () => {
    expect(validateReplyDetails({ firstDay: ' 2026-11-23 ', followUp: 'refund' })).toEqual({
      firstDay: '2026-11-23',
      followUp: 'refund',
    })
  })

  it('drops a first day that is not a date and reads none as no follow-up', () => {
    expect(validateReplyDetails({ firstDay: 'last Monday', followUp: 'none' })).toEqual({
      firstDay: null,
      followUp: null,
    })
  })
})
