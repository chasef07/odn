import type { NextRequest } from 'next/server'
import { findNoteVerificationByMedicalRecordNumber } from '@/db/note-verifications'
import { dateOnlyFromUtcDate, formatDateOnly } from '@/lib/dates'
import { isNoteVerificationValid, normalizeMedicalRecordNumber } from '@/lib/note-verification'
import { refuseUnlessVoiceAgent, respondToVoiceAgent } from '@/lib/voice-agent'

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
  const refusal = refuseUnlessVoiceAgent(request)
  if (refusal) return refusal

  const code = await readCode(request)
  if (code === null) {
    return respondToVoiceAgent({ error: 'Body must be JSON with a string "code"' }, 400)
  }

  const medicalRecordNumber = normalizeMedicalRecordNumber(code)
  const verification = medicalRecordNumber
    ? await findNoteVerificationByMedicalRecordNumber(medicalRecordNumber)
    : null

  if (!verification || !isNoteVerificationValid(verification)) {
    return respondToVoiceAgent({ verified: false })
  }

  return respondToVoiceAgent({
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
