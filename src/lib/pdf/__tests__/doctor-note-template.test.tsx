import { describe, it, expect } from 'vitest'
import { pdf } from '@react-pdf/renderer'
import {
  DoctorNoteTemplate,
  DoctorNoteData,
  DoctorInfo,
  getConditionPhrase,
} from '../doctor-note-template'

const mockDoctorInfo: DoctorInfo = {
  name: 'Dr. Test Doctor',
  credentials: 'MD FACEP',
  signatureUrl: '/test-signature.png',
}

const baseSubmissionData: DoctorNoteData = {
  patientFirstName: 'John',
  patientLastName: 'Doe',
  patientDateOfBirth: new Date('1990-01-01'),
  guardianFirstName: null,
  guardianLastName: null,
  recipient: 'myself',
  firstDayOff: new Date('2024-11-08'),
  lastDayOff: new Date('2024-11-10'),
  notePurpose: 'work',
  otherNotePurpose: null,
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  symptoms: ['Fever', 'Cough'],
  otherSymptomText: null,
  additionalInformation: null,
  state: 'Texas',
  submissionId: '550e8400-e29b-41d4-a716-446655440000',
  createdAt: new Date('2024-11-01'),
}

function extractText(node: unknown): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    const element = node as { type: unknown; props: { children?: unknown } }
    if (typeof element.type === 'function') {
      const rendered = (element.type as (props: unknown) => unknown)(element.props)
      return extractText(rendered)
    }
    return extractText(element.props.children)
  }
  return ''
}

function hasLinkWithSrc(node: unknown, src: string): boolean {
  if (node === null || node === undefined || typeof node !== 'object') return false
  if (Array.isArray(node)) return node.some((child) => hasLinkWithSrc(child, src))

  if ('props' in (node as Record<string, unknown>)) {
    const element = node as { type: unknown; props: { children?: unknown; src?: string } }
    if (typeof element.type === 'function') {
      const rendered = (element.type as (props: unknown) => unknown)(element.props)
      return hasLinkWithSrc(rendered, src)
    }
    return (
      (element.type === 'LINK' && element.props.src === src) ||
      hasLinkWithSrc(element.props.children, src)
    )
  }

  return false
}

describe('DoctorNoteTemplate', () => {
  it('renders a PDF with QR verification link, clinic details, license, and NPI', async () => {
    const verificationUrl = 'https://onlinedoctornote.com/verify/v_test'
    const tree = (
      <DoctorNoteTemplate
        submissionData={baseSubmissionData}
        doctorInfo={{ ...mockDoctorInfo, signatureUrl: '', npi: '1234567890' }}
        issueDate={new Date('2024-11-08')}
        verificationInfo={{
          medicalRecordNumber: 'A7B3C9D2',
          verificationUrl,
          qrCodeDataUrl:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
        }}
      />
    )

    const text = extractText(tree)
    expect(text).toContain('Platinum Health Clinic')
    expect(text).toContain('hello@platinumhealthclinic.com')
    expect(hasLinkWithSrc(tree, 'mailto:hello@platinumhealthclinic.com')).toBe(true)
    expect(text).toContain('Document Verification')
    expect(text).toContain('Scan or click on the QR code to verify this note:')
    expect(text).not.toContain(verificationUrl)
    expect(hasLinkWithSrc(tree, verificationUrl)).toBe(true)
    expect(text).toContain('Medical Record #: A7B3C9D2')
    expect(text).toContain('Texas Medical License #V6158')
    expect(text).toContain('National Provider Identifier: 1234567890')

    const pdfText = await pdf(tree).toString()
    expect(pdfText).toContain(`/URI (${verificationUrl})`)
  })

  it('renders PDF blob for guardian and unlicensed-state submissions', async () => {
    const blob = await pdf(
      <DoctorNoteTemplate
        submissionData={{
          ...baseSubmissionData,
          state: 'Alaska',
          recipient: 'someone_else',
          guardianFirstName: 'Jane',
          guardianLastName: 'Smith',
        }}
        doctorInfo={mockDoctorInfo}
        issueDate={new Date('2024-11-08')}
      />
    ).toBlob()

    expect(blob.size).toBeGreaterThan(0)
  })

  it('renders return-to-activity phrasing per note purpose', () => {
    const renderPurpose = (notePurpose: string, otherNotePurpose: string | null = null) =>
      extractText(
        <DoctorNoteTemplate
          submissionData={{ ...baseSubmissionData, notePurpose, otherNotePurpose }}
          doctorInfo={mockDoctorInfo}
          issueDate={new Date('2024-11-08')}
        />
      )

    expect(renderPurpose('work')).toContain('may return to work')
    expect(renderPurpose('school')).toContain('may return to school')
    expect(renderPurpose('both')).toContain('may return to work and school')
    expect(renderPurpose('other', 'volunteer work')).toContain('may return after')
  })

  it('omits the may-return sentence for travel notes across absence branches', () => {
    for (const absenceReason of [
      'Feeling sick',
      'Taking care of someone',
      "Doctor's appointment",
    ]) {
      const text = extractText(
        <DoctorNoteTemplate
          submissionData={{ ...baseSubmissionData, notePurpose: 'travel', absenceReason }}
          doctorInfo={mockDoctorInfo}
          issueDate={new Date('2024-11-08')}
        />
      )
      expect(text).not.toContain('may return')
      expect(text).not.toContain('Furthermore')
      expect(text).toContain('please do not hesitate to contact our office')
    }
  })

  it('renders condition phrasing for illness, injury, caregiver, and appointment branches', () => {
    const renderReason = (absenceReason: string) =>
      extractText(
        <DoctorNoteTemplate
          submissionData={{ ...baseSubmissionData, absenceReason }}
          doctorInfo={mockDoctorInfo}
          issueDate={new Date('2024-11-08')}
        />
      )

    expect(renderReason('Feeling sick')).toContain('due to an illness')
    expect(renderReason('Accident or injury')).toContain('due to an injury')
    expect(renderReason('Taking care of someone')).toContain('with a medical condition')
    const apptText = renderReason("Doctor's appointment")
    expect(apptText).not.toContain('due to an illness')
    expect(apptText).not.toContain('medical condition')
  })

  it('maps absence reasons in getConditionPhrase', () => {
    expect(getConditionPhrase('Feeling sick')).toEqual({
      dueTo: 'due to an illness',
      with: 'with an illness',
    })
    expect(getConditionPhrase('Mental health')).toEqual({
      dueTo: 'due to an illness',
      with: 'with an illness',
    })
    expect(getConditionPhrase('Accident or injury')).toEqual({
      dueTo: 'due to an injury',
      with: 'with an injury',
    })
    expect(getConditionPhrase('Other')).toEqual({
      dueTo: 'due to a medical condition',
      with: 'with a medical condition',
    })
  })
})
