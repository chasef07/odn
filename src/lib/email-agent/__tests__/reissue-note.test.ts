import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Submission } from '@/db/types'
import { parseDateOnly, type DateOnly } from '@/lib/dates'

const mocks = vi.hoisted(() => ({
  findSubmissionById: vi.fn(),
  recordApprovalEmailSent: vi.fn(),
  commitNoteCorrection: vi.fn(),
  createNoteVerification: vi.fn(),
  getVerificationUrl: vi.fn((slug: string) => `https://verify.test/${slug}`),
  revokeNoteVerificationById: vi.fn(),
  findFirstIssueDate: vi.fn(),
  revokeOtherNoteVerificationsForSubmission: vi.fn(),
  generateQrCodeDataUrl: vi.fn(async () => 'data:image/png;base64,QR'),
  generateDoctorNotePDF: vi.fn(async () => Buffer.from('pdf')),
  generatePDFFilename: vi.fn(() => 'doctors-note-test.pdf'),
  sendPatientEmail: vi.fn(),
  sendAmazonFormEmail: vi.fn(),
  generateAmazonFormPDF: vi.fn(async () => Buffer.from('form')),
}))

vi.mock('@/db/submissions', () => ({
  findSubmissionById: mocks.findSubmissionById,
  recordApprovalEmailSent: mocks.recordApprovalEmailSent,
  commitNoteCorrection: mocks.commitNoteCorrection,
}))
vi.mock('@/db/note-verifications', () => ({
  revokeNoteVerificationById: mocks.revokeNoteVerificationById,
  findFirstIssueDate: mocks.findFirstIssueDate,
  revokeOtherNoteVerificationsForSubmission: mocks.revokeOtherNoteVerificationsForSubmission,
}))
vi.mock('@/lib/note-verification', () => ({
  createNoteVerification: mocks.createNoteVerification,
  getVerificationUrl: mocks.getVerificationUrl,
  parseIssueDateInput: vi.fn(() => ISSUE_DATE),
}))
vi.mock('@/lib/qr-code', () => ({ generateQrCodeDataUrl: mocks.generateQrCodeDataUrl }))
vi.mock('@/lib/email', () => ({ sendAmazonFormEmail: mocks.sendAmazonFormEmail }))
vi.mock('@/lib/pdf/amazon-form', () => ({
  generateAmazonFormPDF: mocks.generateAmazonFormPDF,
  generateAmazonFormFilename: () => 'amazon-form.pdf',
}))
vi.mock('@/lib/pdf/generate-pdf', () => ({
  generateDoctorNotePDF: mocks.generateDoctorNotePDF,
  generatePDFFilename: mocks.generatePDFFilename,
}))

const { reissueNote, isSpellingFix, editDistance } = await import('../actions/reissue-note')
const { MinorNeedsGuardianError, NoteReissueManualReviewError } = await import('@/lib/note-reissue')

const ISSUE_DATE = new Date('2026-12-08T00:00:00.000Z')
const UPDATED_AT = new Date('2026-12-01T00:00:00.000Z')
const deps = { sendPatientEmail: mocks.sendPatientEmail }

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`bad day ${value}`)
  return parsed
}

function submission(overrides: Partial<Submission> = {}): Partial<Submission> {
  return {
    id: 'sub_1',
    status: 'APPROVED',
    recipient: 'myself',
    email: 'pat.example@example.com',
    patientFirstName: 'Jon',
    patientLastName: 'Exampel',
    patientDateOfBirth: new Date('1990-05-15T00:00:00.000Z'),
    guardianFirstName: null,
    guardianLastName: null,
    guardianDateOfBirth: null,
    notePurpose: 'work',
    otherNotePurpose: null,
    absenceReason: 'illness',
    approvalDiagnosis: null,
    approvalWithRestrictions: false,
    updatedAt: UPDATED_AT,
    ...overrides,
  }
}

function committed() {
  return mocks.commitNoteCorrection.mock.calls[0][0]
}

function nothingWritten() {
  expect(mocks.createNoteVerification).not.toHaveBeenCalled()
  expect(mocks.commitNoteCorrection).not.toHaveBeenCalled()
  expect(mocks.revokeOtherNoteVerificationsForSubmission).not.toHaveBeenCalled()
  expect(mocks.sendPatientEmail).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-08T15:00:00.000Z'))
  mocks.findSubmissionById.mockResolvedValue(submission())
  mocks.createNoteVerification.mockResolvedValue({
    id: 'ver_new',
    verificationSlug: 'v_new',
    medicalRecordNumber: 'TESTMRN2',
  })
  mocks.commitNoteCorrection.mockResolvedValue('updated')
  mocks.sendPatientEmail.mockResolvedValue({ delivered: true })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('reissueNote', () => {
  it('reissues but records no approval email when the mailer did not deliver it', async () => {
    mocks.sendPatientEmail.mockResolvedValue({ delivered: false })
    await reissueNote(
      { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'school' } },
      deps
    )
    expect(mocks.sendPatientEmail).toHaveBeenCalled()
    expect(mocks.recordApprovalEmailSent).not.toHaveBeenCalled()
  })

  it('reissues a corrected DOB: new verification, old ones revoked, note emailed', async () => {
    const result = await reissueNote(
      {
        submissionId: 'sub_1',
        kind: 'DOB',
        value: { dateOfBirth: day('1991-05-15'), guardian: null },
      },
      deps
    )

    expect(result).toEqual({ submissionId: 'sub_1', verificationId: 'ver_new' })
    expect(committed()).toEqual({
      submissionId: 'sub_1',
      submissionUpdatedAt: UPDATED_AT,
      committedAt: expect.any(Date),
      updateData: {
        patientDateOfBirth: new Date('1991-05-15T00:00:00.000Z'),
        denialReason: null,
        denialNote: null,
        reviewedAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    })
    expect(mocks.revokeOtherNoteVerificationsForSubmission).toHaveBeenCalledWith(
      'sub_1',
      'ver_new',
      expect.any(Date)
    )
    expect(mocks.sendPatientEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'pat.example@example.com',
        medicalRecordNumber: 'TESTMRN2',
        verificationUrl: 'https://verify.test/v_new',
      })
    )
    expect(mocks.recordApprovalEmailSent).toHaveBeenCalledWith('sub_1', expect.any(Date))
    expect(mocks.commitNoteCorrection.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sendPatientEmail.mock.invocationCallOrder[0]
    )
  })

  it('reissues with a new purpose', async () => {
    await reissueNote(
      { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'travel' } },
      deps
    )

    expect(committed().updateData).toMatchObject({ notePurpose: 'travel', otherNotePurpose: null })
    expect(mocks.generateDoctorNotePDF).toHaveBeenCalledWith(
      expect.objectContaining({ notePurpose: 'travel' }),
      ISSUE_DATE,
      undefined,
      false,
      expect.objectContaining({ medicalRecordNumber: 'TESTMRN2' })
    )
  })

  it('reissues with the dates the doctor approved', async () => {
    await reissueNote(
      {
        submissionId: 'sub_1',
        kind: 'DATES',
        value: { firstDayOff: day('2026-12-01'), lastDayOff: day('2026-12-04') },
      },
      deps
    )

    const dates = {
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-04T00:00:00.000Z'),
    }
    expect(committed().updateData).toMatchObject(dates)
    expect(mocks.generateDoctorNotePDF).toHaveBeenCalledWith(
      expect.objectContaining(dates),
      ISSUE_DATE,
      undefined,
      false,
      expect.objectContaining({ medicalRecordNumber: 'TESTMRN2' })
    )
  })

  it('reissues a spelling fix of the name', async () => {
    await reissueNote(
      {
        submissionId: 'sub_1',
        kind: 'NAME_SPELLING',
        value: { firstName: 'John', lastName: 'Example' },
      },
      deps
    )

    expect(committed().updateData).toMatchObject({
      patientFirstName: 'John',
      patientLastName: 'Example',
    })
    expect(mocks.sendPatientEmail).toHaveBeenCalledWith(
      expect.objectContaining({ patientName: 'John Example' })
    )
  })

  it('refuses a name change that is not a spelling fix', async () => {
    await expect(
      reissueNote(
        {
          submissionId: 'sub_1',
          kind: 'NAME_SPELLING',
          value: { firstName: 'Alex', lastName: 'Exampel' },
        },
        deps
      )
    ).rejects.toThrow('name change not a spelling fix')
    nothingWritten()
  })

  it('refuses non-APPROVED submissions without writing anything', async () => {
    for (const status of ['PENDING_REVIEW', 'MAYBE', 'DENIED', 'MANUAL'] as const) {
      mocks.findSubmissionById.mockResolvedValue(submission({ status } as Partial<Submission>))
      await expect(
        reissueNote(
          { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'school' } },
          deps
        )
      ).rejects.toThrow(`Submission is ${status}, not APPROVED`)
      nothingWritten()
    }
  })

  it('refuses a corrected DOB that makes the patient a minor without a guardian', async () => {
    await expect(
      reissueNote(
        {
          submissionId: 'sub_1',
          kind: 'DOB',
          value: { dateOfBirth: day('2010-05-15'), guardian: null },
        },
        deps
      )
    ).rejects.toBeInstanceOf(MinorNeedsGuardianError)
    nothingWritten()
  })

  it('reissues a minor in the parent/guardian format once the guardian is given', async () => {
    await reissueNote(
      {
        submissionId: 'sub_1',
        kind: 'DOB',
        value: {
          dateOfBirth: day('2010-05-15'),
          guardian: { firstName: 'Sam', lastName: 'Example', dateOfBirth: day('1980-02-02') },
        },
      },
      deps
    )

    expect(committed().updateData).toMatchObject({
      patientDateOfBirth: new Date('2010-05-15T00:00:00.000Z'),
      recipient: 'someone_else',
      guardianFirstName: 'Sam',
      guardianLastName: 'Example',
      guardianDateOfBirth: new Date('1980-02-02T00:00:00.000Z'),
    })
    expect(mocks.generateDoctorNotePDF).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: 'someone_else',
        guardianFirstName: 'Sam',
        guardianLastName: 'Example',
      }),
      ISSUE_DATE,
      undefined,
      false,
      expect.anything()
    )
  })

  it('refuses a guardian who is under 18', async () => {
    await expect(
      reissueNote(
        {
          submissionId: 'sub_1',
          kind: 'DOB',
          value: {
            dateOfBirth: day('2010-05-15'),
            guardian: { firstName: 'Sam', lastName: 'Example', dateOfBirth: day('2009-01-01') },
          },
        },
        deps
      )
    ).rejects.toBeInstanceOf(NoteReissueManualReviewError)
    nothingWritten()
  })

  it('refuses a purpose change on a minor note that has no guardian format', async () => {
    mocks.findSubmissionById.mockResolvedValue(
      submission({ patientDateOfBirth: new Date('2012-01-01T00:00:00.000Z') })
    )
    await expect(
      reissueNote(
        { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'school' } },
        deps
      )
    ).rejects.toBeInstanceOf(MinorNeedsGuardianError)
    nothingWritten()
  })

  it('revokes the new verification and sends nothing when the submission changed', async () => {
    mocks.commitNoteCorrection.mockResolvedValue('submission_changed')

    await expect(
      reissueNote(
        { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'school' } },
        deps
      )
    ).rejects.toThrow('Submission changed')

    expect(mocks.revokeNoteVerificationById).toHaveBeenCalledWith('ver_new', expect.any(Date))
    expect(mocks.revokeOtherNoteVerificationsForSubmission).not.toHaveBeenCalled()
    expect(mocks.sendPatientEmail).not.toHaveBeenCalled()
  })

  it('reports a failed email after the note was reissued', async () => {
    mocks.sendPatientEmail.mockRejectedValue(new Error('provider down'))

    await expect(
      reissueNote(
        { submissionId: 'sub_1', kind: 'PURPOSE', value: { notePurpose: 'school' } },
        deps
      )
    ).rejects.toThrow('Updated note was generated but approval email failed: provider down')
    expect(mocks.recordApprovalEmailSent).not.toHaveBeenCalled()
  })

  const newDates = {
    submissionId: 'sub_1',
    kind: 'DATES' as const,
    value: { firstDayOff: day('2026-12-07'), lastDayOff: day('2026-12-09') },
  }

  it('sends an Amazon form that matches the new dates, with the saved answer', async () => {
    mocks.findSubmissionById.mockResolvedValue(
      submission({ amazonFormRequested: true, amazonFormCondition: 'acute illness' })
    )

    mocks.findFirstIssueDate.mockResolvedValue(new Date('2026-12-01T00:00:00.000Z'))

    await reissueNote(newDates, deps)

    expect(mocks.generateAmazonFormPDF).toHaveBeenCalledWith(
      expect.objectContaining({
        condition: 'acute illness',
        visitDate: new Date('2026-12-01T00:00:00.000Z'),
        submission: expect.objectContaining({ lastDayOff: new Date('2026-12-09T00:00:00.000Z') }),
      })
    )
    expect(mocks.sendAmazonFormEmail).toHaveBeenCalledWith({
      to: 'pat.example@example.com',
      pdfBuffer: Buffer.from('form'),
      pdfFilename: 'amazon-form.pdf',
    })
  })

  it('leaves the note to Jason when the Amazon form has no saved answer', async () => {
    mocks.findSubmissionById.mockResolvedValue(
      submission({ amazonFormRequested: true, amazonFormCondition: null })
    )

    await expect(reissueNote(newDates, deps)).rejects.toThrow(NoteReissueManualReviewError)
    nothingWritten()
  })
})

describe('isSpellingFix', () => {
  it('accepts close spelling fixes and rejects different names, unchanged names, or blanks', () => {
    const accepted = [
      ['Jon', 'Exampel', 'John', 'Example'],
      ['sara', 'smith', 'Sarah', 'Smith'],
      ['Mohammed', 'Example', 'Muhammad', 'Example'],
      ['Mary Ann', 'Example', 'Mary-Ann', 'Example'],
    ] as const
    for (const [firstName, lastName, nextFirst, nextLast] of accepted) {
      expect(
        isSpellingFix({ firstName, lastName }, { firstName: nextFirst, lastName: nextLast })
      ).toBe(true)
    }

    const rejected = [
      ['Jon', 'Example', 'Ian', 'Example'],
      ['Jon', 'Example', 'Jon', 'Sample'],
      ['Jon', 'Example', 'Alexander', 'Example'],
      ['Jon', 'Example', 'Jon', 'Example'],
      ['Jon', 'Example', '', 'Example'],
    ] as const
    for (const [firstName, lastName, nextFirst, nextLast] of rejected) {
      expect(
        isSpellingFix({ firstName, lastName }, { firstName: nextFirst, lastName: nextLast })
      ).toBe(false)
    }
  })

  it('counts edits', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3)
    expect(editDistance('', 'abc')).toBe(3)
    expect(editDistance('same', 'same')).toBe(0)
    expect(editDistance('exampel', 'example')).toBe(1)
  })
})
