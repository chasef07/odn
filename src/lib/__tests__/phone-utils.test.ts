import { describe, it, expect } from 'vitest'
import { formatPhoneNumber, toE164UsPhone, toNationalDigits } from '../phone-utils'

describe('formatPhoneNumber', () => {
  it('formats progressively across 0 to 10 digits', () => {
    expect(formatPhoneNumber('')).toBe('')
    expect(formatPhoneNumber('555')).toBe('555')
    expect(formatPhoneNumber('5551')).toBe('(555) 1')
    expect(formatPhoneNumber('555123')).toBe('(555) 123')
    expect(formatPhoneNumber('5551234')).toBe('(555) 123-4')
    expect(formatPhoneNumber('5551234567')).toBe('(555) 123-4567')
  })

  it('strips non-numeric characters and is idempotent', () => {
    expect(formatPhoneNumber('abc-def')).toBe('')
    expect(formatPhoneNumber('555-123.4567 ext. 890')).toBe('(555) 123-4567')
    expect(formatPhoneNumber('(415) 555-0123')).toBe('(415) 555-0123')
  })

  it('drops a leading US country code and truncates excess digits', () => {
    expect(formatPhoneNumber('+1 (555) 123-4567')).toBe('(555) 123-4567')
    expect(formatPhoneNumber('15551234567')).toBe('(555) 123-4567')
    expect(formatPhoneNumber('5551234567890')).toBe('(555) 123-4567')
  })
})

describe('toE164UsPhone', () => {
  it('normalizes 10-digit and +1 US numbers', () => {
    expect(toE164UsPhone('(555) 123-4567')).toBe('+15551234567')
    expect(toE164UsPhone('+1 555 123 4567')).toBe('+15551234567')
  })

  it('rejects invalid numbers', () => {
    expect(toE164UsPhone('555123456')).toBeNull()
    expect(toE164UsPhone('255512345678')).toBeNull()
    expect(toE164UsPhone(null)).toBeNull()
  })
})

describe('toNationalDigits', () => {
  it('keeps the ten national digits of any US form', () => {
    expect(toNationalDigits('(555) 123-4567')).toBe('5551234567')
    expect(toNationalDigits('+1 555 123 4567')).toBe('5551234567')
    expect(toNationalDigits('15551234567')).toBe('5551234567')
  })

  it('only strips a leading 1 from an eleven-digit number', () => {
    expect(toNationalDigits('1555123456')).toBe('1555123456')
    expect(toNationalDigits('255512345678')).toBe('255512345678')
    expect(toNationalDigits('')).toBe('')
  })
})
