import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockFindNoteVerificationByMedicalRecordNumber } = vi.hoisted(() => ({
  mockFindNoteVerificationByMedicalRecordNumber: vi.fn(),
}))

vi.mock('@/db/note-verifications', () => ({
  findNoteVerificationByMedicalRecordNumber: mockFindNoteVerificationByMedicalRecordNumber,
}))

import { POST } from '../route'

const SECRET = 'test-voice-agent-secret'

function verifyRequest(body: unknown, authorization: string | null = `Bearer ${SECRET}`) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (authorization) headers.set('authorization', authorization)
  return new NextRequest('http://localhost/api/voice/verify-note', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function activeVerification(overrides: Record<string, unknown> = {}) {
  return {
    verificationSlug: 'v_slug',
    medicalRecordNumber: 'FAT5YHAB',
    status: 'ACTIVE',
    revokedAt: null,
    issueDate: new Date('2026-04-06T00:00:00.000Z'),
    patientInitials: 'J.D.',
    firstDayOff: new Date('2026-04-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-04-04T00:00:00.000Z'),
    returnGuidance: 'May return after April 4, 2026',
    physicianName: 'Dr. Test',
    physicianCredentials: 'MD',
    physicianNpi: '1234567890',
    licenseState: 'California',
    licenseNumber: 'A12345',
    submission: { status: 'APPROVED', refundedAt: null },
    ...overrides,
  }
}

describe('POST /api/voice/verify-note', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.VOICE_AGENT_SECRET = SECRET
  })

  it.each([
    ['no authorization header', null],
    ['the wrong secret', 'Bearer not-the-secret'],
  ])('rejects a request with %s without looking anything up', async (_label, authorization) => {
    const response = await POST(verifyRequest({ code: 'FAT5YHAB' }, authorization))

    expect(response.status).toBe(401)
    expect(mockFindNoteVerificationByMedicalRecordNumber).not.toHaveBeenCalled()
  })

  it('refuses every request when no voice agent secret is configured', async () => {
    delete process.env.VOICE_AGENT_SECRET

    const response = await POST(verifyRequest({ code: 'FAT5YHAB' }, 'Bearer undefined'))

    expect(response.status).toBe(503)
    expect(mockFindNoteVerificationByMedicalRecordNumber).not.toHaveBeenCalled()
  })

  it.each([
    ['a body that is not JSON', 'not json'],
    ['a missing code', {}],
    ['a code that is not a string', { code: 12345678 }],
  ])('rejects %s as a bad request', async (_label, body) => {
    const response = await POST(verifyRequest(body))

    expect(response.status).toBe(400)
    expect(mockFindNoteVerificationByMedicalRecordNumber).not.toHaveBeenCalled()
  })

  it('normalizes the spoken code and returns the consented details ready to read aloud', async () => {
    mockFindNoteVerificationByMedicalRecordNumber.mockResolvedValue(activeVerification())

    const response = await POST(verifyRequest({ code: ' fat5-yhab ' }))

    expect(mockFindNoteVerificationByMedicalRecordNumber).toHaveBeenCalledWith('FAT5YHAB')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0')
    await expect(response.json()).resolves.toEqual({
      verified: true,
      medicalRecordNumber: 'FAT5YHAB',
      patientInitials: 'J.D.',
      issueDate: 'April 6, 2026',
      firstDayOff: 'April 1, 2026',
      lastDayOff: 'April 4, 2026',
      returnGuidance: 'May return after April 4, 2026',
      physician: 'Dr. Test, MD',
      stateLicense: 'California Medical License #A12345',
      npi: '1234567890',
    })
  })

  it('returns null license and NPI when the note has none', async () => {
    mockFindNoteVerificationByMedicalRecordNumber.mockResolvedValue(
      activeVerification({ licenseState: null, licenseNumber: null, physicianNpi: null })
    )

    const body = await (await POST(verifyRequest({ code: 'FAT5YHAB' }))).json()

    expect(body).toMatchObject({ verified: true, stateLicense: null, npi: null })
  })

  it.each([
    ['an unknown code', null],
    ['a revoked verification', activeVerification({ status: 'REVOKED' })],
    ['a verification with a revocation time', activeVerification({ revokedAt: new Date() })],
    [
      'a submission that is not approved',
      activeVerification({ submission: { status: 'DENIED', refundedAt: null } }),
    ],
    [
      'a refunded submission',
      activeVerification({ submission: { status: 'APPROVED', refundedAt: new Date() } }),
    ],
  ])('answers %s with the same unverified result and no details', async (_label, found) => {
    mockFindNoteVerificationByMedicalRecordNumber.mockResolvedValue(found)

    const response = await POST(verifyRequest({ code: 'FAT5YHAB' }))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ verified: false })
  })
})
