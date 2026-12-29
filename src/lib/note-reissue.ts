import {
  findFirstIssueDate,
  revokeNoteVerificationById,
  revokeOtherNoteVerificationsForSubmission,
} from '@/db/note-verifications'
import {
  findSubmissionById,
  recordApprovalEmailSent,
  type NoteReissueCommitResult,
  type NoteReissueUpdate,
} from '@/db/submissions'
import { SubmissionStatus, type Submission } from '@/db/types'
import {
  ageOn,
  dateOnlyFromUtcDate,
  now,
  todayUTC,
  utcDateFromDateOnly,
  type DateOnly,
} from '@/lib/dates'
import { wantsAmazonForm } from '@/lib/amazon-form'
import { sendAmazonFormEmail, type ApprovalEmailInput, type PatientMailer } from '@/lib/email'
import {
  createNoteVerification,
  getVerificationUrl,
  parseIssueDateInput,
} from '@/lib/note-verification'
import { generateAmazonFormFilename, generateAmazonFormPDF } from '@/lib/pdf/amazon-form'
import { generateDoctorNotePDF, generatePDFFilename } from '@/lib/pdf/generate-pdf'
import { generateQrCodeDataUrl } from '@/lib/qr-code'

export const ADULT_AGE = 18
export const GUARDIAN_RECIPIENT = 'someone_else'

export type Guardian = { firstName: string; lastName: string; dateOfBirth: DateOnly }

export type NoteCorrection = {
  patientDateOfBirth?: DateOnly
  patientFirstName?: string
  patientLastName?: string
  notePurpose?: string
  otherNotePurpose?: string | null
  guardian?: Guardian
  firstDayOff?: DateOnly
  lastDayOff?: DateOnly
}

export type NoteEmail = ApprovalEmailInput

export type ReissueCommit = {
  submissionId: string
  submissionUpdatedAt: Date
  committedAt: Date
  updateData: NoteReissueUpdate
}

export type ReissueSteps = {
  commit: (commit: ReissueCommit) => Promise<'cancelled' | NoteReissueCommitResult>
  sendNote: PatientMailer
  check?: (submission: Submission) => void
  assertStillWanted?: () => Promise<void>
}

export type ReissuedNote = {
  submissionId: string
  verificationId: string
  medicalRecordNumber: string
}

export class NoteReissueCancelledError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoteReissueCancelledError'
  }
}

export class NoteReissueManualReviewError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoteReissueManualReviewError'
  }
}

export class NoteEmailFailedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoteEmailFailedError'
  }
}

export class MinorNeedsGuardianError extends NoteReissueManualReviewError {
  constructor() {
    super('The patient is under 18, so the note must be reissued in the parent/guardian format')
    this.name = 'MinorNeedsGuardianError'
  }
}

export function isMinorOn(dateOfBirth: DateOnly, day: DateOnly): boolean {
  return ageOn(dateOfBirth, day) < ADULT_AGE
}

export function hasGuardianFormat(
  submission: Pick<Submission, 'recipient' | 'guardianFirstName' | 'guardianLastName'>
): boolean {
  return (
    submission.recipient === GUARDIAN_RECIPIENT &&
    Boolean(submission.guardianFirstName) &&
    Boolean(submission.guardianLastName)
  )
}

export async function reissueApprovedNote(
  submissionId: string,
  correction: NoteCorrection,
  steps: ReissueSteps
): Promise<ReissuedNote> {
  const submission = await findSubmissionById(submissionId)

  if (!submission) throw new Error('Submission not found')
  if (submission.status !== SubmissionStatus.APPROVED) {
    throw new Error(`Submission is ${submission.status}, not APPROVED`)
  }
  if (typeof submission.approvalWithRestrictions !== 'boolean') {
    throw new NoteReissueManualReviewError(
      'Approval PDF options are unknown; admin must reissue this note manually'
    )
  }
  steps.check?.(submission)

  const at = now()
  const updateData: NoteReissueUpdate = {
    ...correctionColumns(correction),
    denialReason: null,
    denialNote: null,
    reviewedAt: at,
    updatedAt: at,
  }
  const nextSubmission: Submission = {
    ...submission,
    ...updateData,
    status: SubmissionStatus.APPROVED,
  }

  const today = todayUTC(at)
  if (correction.guardian && isMinorOn(correction.guardian.dateOfBirth, today)) {
    throw new NoteReissueManualReviewError('The guardian must be 18 or older')
  }
  if (
    isMinorOn(dateOnlyFromUtcDate(nextSubmission.patientDateOfBirth), today) &&
    !hasGuardianFormat(nextSubmission)
  ) {
    throw new MinorNeedsGuardianError()
  }

  const amazonFormCondition = wantsAmazonForm(nextSubmission)
    ? nextSubmission.amazonFormCondition
    : null
  if (wantsAmazonForm(nextSubmission) && !amazonFormCondition) {
    throw new NoteReissueManualReviewError(
      'The Amazon form has no saved answer; admin must reissue this note manually'
    )
  }

  await steps.assertStillWanted?.()

  const issueDate = parseIssueDateInput()
  const noteVerification = await createNoteVerification(nextSubmission, issueDate)
  const verificationUrl = getVerificationUrl(noteVerification.verificationSlug)

  let pdfBuffer: Buffer
  let pdfFilename: string
  let amazonFormPdf: Buffer | null = null
  try {
    const qrCodeDataUrl = await generateQrCodeDataUrl(verificationUrl)
    pdfBuffer = await generateDoctorNotePDF(
      nextSubmission,
      issueDate,
      submission.approvalDiagnosis || undefined,
      submission.approvalWithRestrictions,
      {
        medicalRecordNumber: noteVerification.medicalRecordNumber,
        verificationUrl,
        qrCodeDataUrl,
      }
    )
    pdfFilename = generatePDFFilename(submission.id)
    if (amazonFormCondition) {
      amazonFormPdf = await generateAmazonFormPDF({
        submission: nextSubmission,
        condition: amazonFormCondition,
        visitDate: await findFirstIssueDate(submissionId),
        signedAt: at,
      })
    }
  } catch (error) {
    await revokeNoteVerificationById(noteVerification.id, at)
    throw new Error(
      `Failed to generate updated PDF: ${error instanceof Error ? error.message : 'Unknown error'}`
    )
  }

  try {
    await steps.assertStillWanted?.()
  } catch (error) {
    await revokeNoteVerificationById(noteVerification.id, at)
    throw error
  }

  const commitResult = await steps.commit({
    submissionId,
    submissionUpdatedAt: submission.updatedAt,
    committedAt: at,
    updateData,
  })

  if (commitResult === 'cancelled') {
    await revokeNoteVerificationById(noteVerification.id, at)
    throw new NoteReissueCancelledError('Note reissue was cancelled before the note was updated')
  }
  if (commitResult === 'submission_changed') {
    await revokeNoteVerificationById(noteVerification.id, at)
    throw new Error('Submission changed while the note was being reissued')
  }

  await revokeOtherNoteVerificationsForSubmission(submissionId, noteVerification.id, at)

  let delivered: boolean
  try {
    const sent = await steps.sendNote({
      to: nextSubmission.email,
      patientName: `${nextSubmission.patientFirstName} ${nextSubmission.patientLastName}`,
      notePurpose: nextSubmission.notePurpose,
      absenceReason: nextSubmission.absenceReason,
      medicalRecordNumber: noteVerification.medicalRecordNumber,
      verificationUrl,
      pdfBuffer,
      pdfFilename,
    })
    delivered = sent.delivered
    if (delivered) await recordApprovalEmailSent(submissionId, now())
  } catch (error) {
    throw new NoteEmailFailedError(
      `Updated note was generated but approval email failed: ${
        error instanceof Error ? error.message : 'Unknown error'
      }`
    )
  }

  if (delivered && amazonFormPdf) {
    try {
      await sendAmazonFormEmail({
        to: nextSubmission.email,
        pdfBuffer: amazonFormPdf,
        pdfFilename: generateAmazonFormFilename(submission.id),
      })
    } catch (error) {
      throw new NoteEmailFailedError(
        `Updated note was sent but the Amazon form email failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`
      )
    }
  }

  return {
    submissionId,
    verificationId: noteVerification.id,
    medicalRecordNumber: noteVerification.medicalRecordNumber,
  }
}

function correctionColumns(correction: NoteCorrection): Partial<NoteReissueUpdate> {
  const data: Partial<NoteReissueUpdate> = {}

  if (correction.patientDateOfBirth) {
    data.patientDateOfBirth = utcDateFromDateOnly(correction.patientDateOfBirth)
  }
  if (correction.patientFirstName) data.patientFirstName = correction.patientFirstName
  if (correction.patientLastName) data.patientLastName = correction.patientLastName
  if (correction.notePurpose) {
    data.notePurpose = correction.notePurpose
    data.otherNotePurpose = correction.otherNotePurpose || null
  }
  if (correction.guardian) {
    data.recipient = GUARDIAN_RECIPIENT
    data.guardianFirstName = correction.guardian.firstName
    data.guardianLastName = correction.guardian.lastName
    data.guardianDateOfBirth = utcDateFromDateOnly(correction.guardian.dateOfBirth)
  }

  if (correction.firstDayOff) data.firstDayOff = utcDateFromDateOnly(correction.firstDayOff)
  if (correction.lastDayOff) data.lastDayOff = utcDateFromDateOnly(correction.lastDayOff)

  return data
}
