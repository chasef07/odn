import { timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { findNoteVerificationByMedicalRecordNumber } from '@/db/note-verifications'
import { dateOnlyFromUtcDate, formatDateOnly } from '@/lib/dates'
import { env } from '@/lib/env'
import { isNoteVerificationValid, normalizeMedicalRecordNumber } from '@/lib/note-verification'

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' }

function respond(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

function isAuthorized(authorization: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(authorization ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function readCode(request: NextRequest): Promise<string | null> {
  try {
    const body: unknown = await request.json()
    if (typeof body !== 'object' || body === null || !('code' in body)) return null
    return typeof body.code === 'string' ? body.code : null
  } catch {
    return null
  }
}

function spokenDate(date: Date): string {
  return formatDateOnly(dateOnlyFromUtcDate(date), 'long', 'en')
}

export async function POST(request: NextRequest) {
  const secret = env.VOICE_AGENT_SECRET
  if (!secret) {
    console.error('Voice note verification called but VOICE_AGENT_SECRET is not set')
    return respond({ error: 'Not configured' }, 503)
  }

  if (!isAuthorized(request.headers.get('authorization'), secret)) {
    return respond({ error: 'Unauthorized' }, 401)
  }

  const code = await readCode(request)
  if (code === null) {
    return respond({ error: 'Body must be JSON with a string "code"' }, 400)
  }

  const medicalRecordNumber = normalizeMedicalRecordNumber(code)
  const verification = medicalRecordNumber
    ? await findNoteVerificationByMedicalRecordNumber(medicalRecordNumber)
    : null

  if (!verification || !isNoteVerificationValid(verification)) {
    return respond({ verified: false })
  }

  return respond({
    verified: true,
    medicalRecordNumber: verification.medicalRecordNumber,
    patientInitials: verification.patientInitials,
    issueDate: spokenDate(verification.issueDate),
    firstDayOff: spokenDate(verification.firstDayOff),
    lastDayOff: spokenDate(verification.lastDayOff),
    returnGuidance: verification.returnGuidance,
    physician: `${verification.physicianName}, ${verification.physicianCredentials}`,
    stateLicense:
      verification.licenseState && verification.licenseNumber
        ? `${verification.licenseState} Medical License #${verification.licenseNumber}`
        : null,
    npi: verification.physicianNpi,
  })
}
