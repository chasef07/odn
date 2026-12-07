import { findActiveNoteVerification } from '@/db/email-agent'
import { findSubmissionById, recordApprovalEmailSent } from '@/db/submissions'
import { SubmissionStatus } from '@/db/types'
import { now } from '@/lib/dates'
import { sendApprovalEmail } from '@/lib/email'
import { getVerificationUrl } from '@/lib/note-verification'
import { generateDoctorNotePDF, generatePDFFilename } from '@/lib/pdf/generate-pdf'
import { generateQrCodeDataUrl } from '@/lib/qr-code'
import type { ResendNoteInput, ResendNoteResult } from '../types'

export async function resendNote({
  submissionId,
  verificationId,
}: ResendNoteInput): Promise<ResendNoteResult> {
  const submission = await findSubmissionById(submissionId)
  if (!submission) throw new Error('Submission not found')
  if (submission.status !== SubmissionStatus.APPROVED) {
    throw new Error(`Submission is ${submission.status}, not APPROVED`)
  }
  if (typeof submission.approvalWithRestrictions !== 'boolean') {
    throw new Error('Approval PDF options are unknown, so the note cannot be re-rendered')
  }
  const verification = await findActiveNoteVerification(submissionId)
  if (!verification || verification.id !== verificationId) {
    throw new Error('The active verification changed since the workflow read it')
  }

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

  await sendApprovalEmail({
    to: submission.email,
    patientName: `${submission.patientFirstName} ${submission.patientLastName}`,
    notePurpose: submission.notePurpose,
    absenceReason: submission.absenceReason,
    medicalRecordNumber: verification.medicalRecordNumber,
    verificationUrl,
    pdfBuffer,
    pdfFilename: generatePDFFilename(submission.id),
  })
  await recordApprovalEmailSent(submissionId, now())

  return { submissionId, verificationId }
}
