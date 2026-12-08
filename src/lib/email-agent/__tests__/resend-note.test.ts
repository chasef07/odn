import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Submission } from '@/db/types'

const mocks = vi.hoisted(() => ({
  findSubmissionById: vi.fn(),
  recordApprovalEmailSent: vi.fn(),
  findActiveNoteVerification: vi.fn(),
  getVerificationUrl: vi.fn((slug: string) => `https://verify.test/${slug}`),
  generateQrCodeDataUrl: vi.fn(async () => 'data:image/png;base64,QR'),
  generateDoctorNotePDF: vi.fn(async () => Buffer.from('pdf')),
  generatePDFFilename: vi.fn(() => 'doctors-note-test.pdf'),
  sendApprovalEmail: vi.fn(),
}))

vi.mock('@/db/submissions', () => ({
  findSubmissionById: mocks.findSubmissionById,
  recordApprovalEmailSent: mocks.recordApprovalEmailSent,
}))
vi.mock('@/db/email-agent', () => ({
  findActiveNoteVerification: mocks.findActiveNoteVerification,
}))
vi.mock('@/lib/note-verification', () => ({ getVerificationUrl: mocks.getVerificationUrl }))
vi.mock('@/lib/qr-code', () => ({ generateQrCodeDataUrl: mocks.generateQrCodeDataUrl }))
vi.mock('@/lib/pdf/generate-pdf', () => ({
  generateDoctorNotePDF: mocks.generateDoctorNotePDF,
  generatePDFFilename: mocks.generatePDFFilename,
}))

const { resendNote } = await import('../actions/resend-note')

const MAILER = { sendPatientEmail: mocks.sendApprovalEmail }
const ISSUE_DATE = new Date('2026-12-01T00:00:00.000Z')
const INPUT = { submissionId: 'sub_1', verificationId: 'ver_1' }

function submission(overrides: Partial<Submission> = {}): Partial<Submission> {
  return {
    id: 'sub_1',
    status: 'APPROVED',
    email: 'pat.example@example.com',
    patientFirstName: 'Pat',
    patientLastName: 'Example',
    notePurpose: 'work',
    absenceReason: 'illness',
    approvalDiagnosis: null,
    approvalWithRestrictions: false,
    ...overrides,
  }
}

const ACTIVE = {
  id: 'ver_1',
  medicalRecordNumber: 'TESTMRN1',
  verificationSlug: 'v_test',
  issueDate: ISSUE_DATE,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.findSubmissionById.mockResolvedValue(submission())
  mocks.findActiveNoteVerification.mockResolvedValue(ACTIVE)
  mocks.sendApprovalEmail.mockResolvedValue({ delivered: true })
})

describe('resendNote', () => {
  it('re-renders the note with the active verification and sends it to the email on file', async () => {
    await expect(resendNote(INPUT, MAILER)).resolves.toEqual(INPUT)
    expect(mocks.generateDoctorNotePDF).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sub_1' }),
      ISSUE_DATE,
      undefined,
      false,
      {
        medicalRecordNumber: 'TESTMRN1',
        verificationUrl: 'https://verify.test/v_test',
        qrCodeDataUrl: 'data:image/png;base64,QR',
      }
    )
    expect(mocks.sendApprovalEmail).toHaveBeenCalledWith({
      to: 'pat.example@example.com',
      patientName: 'Pat Example',
      notePurpose: 'work',
      absenceReason: 'illness',
      medicalRecordNumber: 'TESTMRN1',
      verificationUrl: 'https://verify.test/v_test',
      pdfBuffer: Buffer.from('pdf'),
      pdfFilename: 'doctors-note-test.pdf',
    })
    expect(mocks.recordApprovalEmailSent).toHaveBeenCalledWith('sub_1', expect.any(Date))
  })

  it('keeps the approval diagnosis and restrictions', async () => {
    mocks.findSubmissionById.mockResolvedValue(
      submission({ approvalDiagnosis: 'Test diagnosis', approvalWithRestrictions: true })
    )
    await resendNote(INPUT, MAILER)
    expect(mocks.generateDoctorNotePDF).toHaveBeenCalledWith(
      expect.anything(),
      ISSUE_DATE,
      'Test diagnosis',
      true,
      expect.anything()
    )
  })

  it.each([
    ['the submission is missing', null, ACTIVE, 'Submission not found'],
    ['the submission is not approved', submission({ status: 'DENIED' }), ACTIVE, 'not APPROVED'],
    [
      'the PDF options are unknown',
      submission({ approvalWithRestrictions: null }),
      ACTIVE,
      'PDF options are unknown',
    ],
    ['there is no active verification', submission(), null, 'no active verification'],
    [
      'the active verification is another one',
      submission(),
      { ...ACTIVE, id: 'ver_2' },
      'active verification changed',
    ],
  ])('refuses and sends nothing when %s', async (_, row, verification, message) => {
    mocks.findSubmissionById.mockResolvedValue(row)
    mocks.findActiveNoteVerification.mockResolvedValue(verification)
    await expect(resendNote(INPUT, MAILER)).rejects.toThrow(message)
    expect(mocks.sendApprovalEmail).not.toHaveBeenCalled()
    expect(mocks.recordApprovalEmailSent).not.toHaveBeenCalled()
  })

  it('does not record a send when the mailer only recorded the email', async () => {
    mocks.sendApprovalEmail.mockResolvedValue({ delivered: false })
    await expect(resendNote(INPUT, MAILER)).resolves.toEqual(INPUT)
    expect(mocks.sendApprovalEmail).toHaveBeenCalled()
    expect(mocks.recordApprovalEmailSent).not.toHaveBeenCalled()
  })

  it('does not record a send when the email fails', async () => {
    mocks.sendApprovalEmail.mockRejectedValue(new Error('Failed to send approval email'))
    await expect(resendNote(INPUT, MAILER)).rejects.toThrow('Failed to send approval email')
    expect(mocks.recordApprovalEmailSent).not.toHaveBeenCalled()
  })
})
