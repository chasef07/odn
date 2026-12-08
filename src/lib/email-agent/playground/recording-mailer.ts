import { now, type Instant } from '@/lib/dates'
import { APPROVAL_EMAIL_SUBJECT, renderApprovalEmailText } from '@/lib/email'
import type { SendPatientEmail } from '../types'

export type RecordedEmail = {
  to: string
  subject: string
  body: string
  attachmentName: string
  sentAt: Instant
}

export type RecordingMailer = {
  sendPatientEmail: SendPatientEmail
  sent: RecordedEmail[]
}

export function recordingMailer(): RecordingMailer {
  const sent: RecordedEmail[] = []
  return {
    sent,
    sendPatientEmail: async (email) => {
      const recorded = {
        to: email.to,
        subject: APPROVAL_EMAIL_SUBJECT,
        body: await renderApprovalEmailText(email),
        attachmentName: email.pdfFilename,
        sentAt: now(),
      }
      sent.push(recorded)
      return { delivered: false }
    },
  }
}
