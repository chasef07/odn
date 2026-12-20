import { describe, it, expect } from 'vitest'
import { getRecipientName, getAbsenceFromText } from '../email-helpers'

describe('email-helpers', () => {
  it('maps notePurpose to recipient label with fallback', () => {
    expect(getRecipientName('work')).toBe('employer')
    expect(getRecipientName('school')).toBe('school')
    expect(getRecipientName('both')).toBe('employer or school')
    expect(getRecipientName('other')).toBe('employer or school')
    expect(getRecipientName('unknown')).toBe('employer or school')
  })

  it('maps notePurpose to absence phrase with empty fallback', () => {
    expect(getAbsenceFromText('work')).toBe('from work')
    expect(getAbsenceFromText('school')).toBe('from school')
    expect(getAbsenceFromText('both')).toBe('from work and school')
    expect(getAbsenceFromText('other')).toBe('')
    expect(getAbsenceFromText('unknown')).toBe('')
  })
})
