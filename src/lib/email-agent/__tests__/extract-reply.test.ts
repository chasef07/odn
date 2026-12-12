import { describe, expect, it } from 'vitest'
import { validateReplyDetails } from '../extract-reply'

describe('validateReplyDetails', () => {
  it('keeps a follow-up', () => {
    expect(validateReplyDetails({ followUp: 'refund' })).toEqual({ followUp: 'refund' })
  })

  it('reads none as no follow-up', () => {
    expect(validateReplyDetails({ followUp: 'none' })).toEqual({ followUp: null })
  })
})
