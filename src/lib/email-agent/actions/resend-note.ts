import { findActiveNoteVerification, type ActiveNoteVerification } from '@/db/email-agent'
import { findFirstIssueDate } from '@/db/note-verifications'
import { findSubmissionById, recordApprovalEmailSent } from '@/db/submissions'
import { SubmissionStatus, type Submission } from '@/db/types'
import { wantsAmazonForm } from '@/lib/amazon-form'
import { instantOf, now } from '@/lib/dates'
import { sendAmazonFormEmail } from '@/lib/email'
import { getVerificationUrl } from '@/lib/note-verification'
import { generateAmazonFormFilename, generateAmazonFormPDF } from '@/lib/pdf/amazon-form'
import { generateDoctorNotePDF, generatePDFFilename } from '@/lib/pdf/generate-pdf'
import { generateQrCodeDataUrl } from '@/lib/qr-code'
import type { ResendNoteInput, ResendNoteResult, SendPatientEmail } from '../types'

export type ActiveNote = {
  submission: Submission
  verification: ActiveNoteVerification
  verificationUrl: string
  pdfBuffer: Buffer
  pdfFilename: string
}

export async function renderActiveNote(submissionId: string): Promise<ActiveNote> {
  const submission = await findSubmissionById(submissionId)
  if (!submission) throw new Error('Submission not found')
  if (submission.status !== SubmissionStatus.APPROVED) {
    throw new Error(`Submission is ${submission.status}, not APPROVED`)
  }
  if (typeof submission.approvalWithRestrictions !== 'boolean') {
    throw new Error('Approval PDF options are unknown, so the note cannot be re-rendered')
  }
  const verification = await findActiveNoteVerification(submissionId)
  if (!verification) throw new Error('The submission has no active verification')

  const verificationUrl = getVerificationUrl(verification.verificationSlug)
  const pdfBuffer = await generateDoctorNotePDF(
    submission,
    verification.issueDate,
    submission.approvalDiagnosis || undefined,
    submission.approvalWithRestrictions,
    {
      medicalRecordNumber: verification.medicalRecordNumber,
      verificationUrl,
      qrCodeDataUrl: await generateQrCodeDataUrl(verificationUrl),
    }
  )
  return {
    submission,
    verification,
    verificationUrl,
    pdfBuffer,
    pdfFilename: generatePDFFilename(submission.id),
  }
}

async function renderSentAmazonForm(submission: Submission): Promise<Buffer | null> {
  if (!wantsAmazonForm(submission) || !submission.amazonFormCondition) return null
  if (!submission.reviewedAt) throw new Error('The approval date is unknown')
  return generateAmazonFormPDF({
    submission,
    condition: submission.amazonFormCondition,
    visitDate: await findFirstIssueDate(submission.id),
    signedAt: instantOf(submission.reviewedAt),
  })
}

export async function resendNote(
  { submissionId, verificationId }: ResendNoteInput,
  { sendPatientEmail }: { sendPatientEmail: SendPatientEmail }
): Promise<ResendNoteResult> {
  const note = await renderActiveNote(submissionId)
  if (note.verification.id !== verificationId) {
    throw new Error('The active verification changed since the workflow read it')
  }
  const { submission } = note
  const amazonFormPdf = await renderSentAmazonForm(submission)

  const sent = await sendPatientEmail({
    to: submission.email,
    patientName: `${submission.patientFirstName} ${submission.patientLastName}`,
    notePurpose: submission.notePurpose,
    absenceReason: submission.absenceReason,
    medicalRecordNumber: note.verification.medicalRecordNumber,
    verificationUrl: note.verificationUrl,
    pdfBuffer: note.pdfBuffer,
    pdfFilename: note.pdfFilename,
  })
  if (sent.delivered) {
    await recordApprovalEmailSent(submissionId, now())
    if (amazonFormPdf) {
      await sendAmazonFormEmail({
        to: submission.email,
        pdfBuffer: amazonFormPdf,
        pdfFilename: generateAmazonFormFilename(submission.id),
      })
    }
  }

  return { submissionId, verificationId }
}
