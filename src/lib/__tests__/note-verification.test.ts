import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  generateMedicalRecordNumber,
  generateVerificationSlug,
  getConfiguredPhysician,
  getPatientInitials,
  getReturnGuidance,
  isNoteVerificationValid,
  normalizeMedicalRecordNumber,
  parseIssueDateInput,
} from '@/lib/note-verification'
import { checkVerificationLookupLimit, getRateLimitKey } from '@/lib/verification-rate-limit'

describe('note verification helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('generates record numbers/slugs, normalizes MRNs, and formats initials, guidance, and default NPI', () => {
    expect(generateMedicalRecordNumber()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
    expect(generateVerificationSlug()).toMatch(/^v_[A-Za-z0-9_-]{24}$/)
    expect(normalizeMedicalRecordNumber(' a7b3 c9d2 ')).toBe('A7B3C9D2')
    expect(normalizeMedicalRecordNumber('a7b3-c9d2')).toBe('A7B3C9D2')
    expect(normalizeMedicalRecordNumber('ph-2026-a7b3c9d2')).toBe('A7B3C9D2')
    expect(getPatientInitials('Jane', 'Doe')).toBe('J.D.')
    expect(getReturnGuidance(new Date(Date.UTC(2026, 3, 4)))).toBe('May return after April 4, 2026')
    vi.stubEnv('DOCTOR_NPI', '')
    expect(getConfiguredPhysician().npi).toBe('1558307702')
  })

  it('parses issue dates in ET and rejects invalid or pre-1900 dates', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-17T02:30:00Z'))
    expect(parseIssueDateInput('2026-10-12').toISOString()).toBe('2026-10-12T00:00:00.000Z')
    expect(parseIssueDateInput().toISOString()).toBe('2026-10-16T00:00:00.000Z')
    expect(parseIssueDateInput('').toISOString()).toBe('2026-10-16T00:00:00.000Z')
    expect(parseIssueDateInput('1900-01-01').toISOString()).toBe('1900-01-01T00:00:00.000Z')
    vi.useRealTimers()

    for (const bad of ['2027-02-29', '10/12/2026', '0050-01-01', '1899-12-31']) {
      expect(() => parseIssueDateInput(bad)).toThrow(`Invalid evaluation date: ${bad}`)
    }
  })
})

describe('verification lookup rate limit', () => {
  it('ignores missing IPs and blocks repeated manual lookup attempts within the window', () => {
    expect(getRateLimitKey(null)).toBeNull()
    expect(getRateLimitKey('   ')).toBeNull()

    const now = Date.UTC(2026, 4, 22)
    const key = `test-${now}`
    for (let i = 0; i < 12; i++) {
      expect(checkVerificationLookupLimit(key, now)).toBe(true)
    }
    expect(checkVerificationLookupLimit(key, now)).toBe(false)
    expect(checkVerificationLookupLimit(key, now + 10 * 60 * 1000 + 1)).toBe(true)
  })
})

describe('isNoteVerificationValid', () => {
  const valid = {
    status: 'ACTIVE' as const,
    revokedAt: null,
    submission: { status: 'APPROVED' as const, refundedAt: null },
  }

  it('accepts active unrevoked approved notes and rejects revoked, non-approved, or refunded notes', () => {
    expect(isNoteVerificationValid(valid)).toBe(true)
    for (const invalid of [
      { ...valid, status: 'REVOKED' as const },
      { ...valid, revokedAt: new Date('2026-04-07T15:30:00.000Z') },
      { ...valid, submission: { ...valid.submission, status: 'DENIED' as const } },
      {
        ...valid,
        submission: { ...valid.submission, refundedAt: new Date('2026-04-08T00:00:00.000Z') },
      },
    ]) {
      expect(isNoteVerificationValid(invalid)).toBe(false)
    }
  })
})
