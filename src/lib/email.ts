import { Resend } from 'resend'
import { env } from '@/lib/env'
import { publicEnv } from '@/lib/public-env'
import { render } from '@react-email/render'
import DenialEmail from '@/emails/DenialEmail'
import ApprovalEmail from '@/emails/ApprovalEmail'
import AmazonFormEmail from '@/emails/AmazonFormEmail'
import PaymentConfirmationEmail from '@/emails/PaymentConfirmationEmail'
import FollowUpEmail from '@/emails/FollowUpEmail'
import BounceAlertEmail from '@/emails/BounceAlertEmail'
import MaybeEmail, { MaybeReminderEmail } from '@/emails/MaybeEmail'
import type { ApprovalEmailChoice } from '@/lib/approval-emails'
import {
  MORE_INFO_NEEDED_REASON,
  type MaybeApprovedDays,
  type MaybeReason,
} from '@/lib/maybe-reasons'

export const TEAM_INBOX = 'hello@onlinedoctornote.com'

let resendClient: Resend | null = null

function getResendClient(): Resend {
  resendClient ??= new Resend(env.RESEND_API_KEY)
  return resendClient
}

export const resend = {
  get emails(): Resend['emails'] {
    return getResendClient().emails
  },
  get webhooks(): Resend['webhooks'] {
    return getResendClient().webhooks
  },
}

function throwIfResendFailed(result: unknown): void {
  if (typeof result !== 'object' || result === null || !('error' in result)) return

  const error = (result as { error?: { message?: string } | null }).error
  if (error) {
    throw new Error(error.message || 'Resend rejected the email')
  }
}

const RATE_LIMIT_ATTEMPTS = 4
const DEFAULT_RATE_LIMIT_WAIT_MS = 1000
const MAX_RATE_LIMIT_WAIT_MS = 5000

function rateLimitWaitMs(result: Awaited<ReturnType<Resend['emails']['send']>>): number | null {
  if (result.error?.name !== 'rate_limit_exceeded') return null

  const seconds = Number(result.headers?.['retry-after'])
  return Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, MAX_RATE_LIMIT_WAIT_MS)
    : DEFAULT_RATE_LIMIT_WAIT_MS
}

type SendEmailOptions = Parameters<Resend['emails']['send']>[0]
type SendEmailRequestOptions = Parameters<Resend['emails']['send']>[1]

async function sendEmail(
  label: string,
  buildOptions: () => Promise<SendEmailOptions> | SendEmailOptions,
  requestOptions?: SendEmailRequestOptions
) {
  try {
    const options = await buildOptions()
    const send = () =>
      requestOptions ? resend.emails.send(options, requestOptions) : resend.emails.send(options)

    let result = await send()
    for (let attempt = 1; attempt < RATE_LIMIT_ATTEMPTS; attempt++) {
      const waitMs = rateLimitWaitMs(result)
      if (waitMs === null) break
      console.warn(`Resend rate limit on ${label}, attempt ${attempt}; retrying in ${waitMs} ms`)
      await new Promise((resolve) => setTimeout(resolve, waitMs))
      result = await send()
    }
    throwIfResendFailed(result)

    return result
  } catch (error) {
    console.error(`Failed to send ${label}:`, error)
    throw new Error(
      `Failed to send ${label}: ${error instanceof Error ? error.message : 'Unknown error'}`
    )
  }
}

export async function sendDenialEmail({
  to,
  patientName,
  denialReason,
  refundAmount,
}: {
  to: string
  patientName: string
  denialReason: string
  refundAmount: number
}) {
  return sendEmail('denial email', async () => ({
    from: env.RESEND_FROM_EMAIL,
    replyTo: TEAM_INBOX,
    to,
    subject: "Your Doctor's Note Request - Update",
    html: await render(DenialEmail({ patientName, denialReason, refundAmount })),
  }))
}

export type ApprovalEmailInput = {
  to: string
  patientName: string
  notePurpose: string
  absenceReason: string
  medicalRecordNumber?: string
  verificationUrl?: string
  pdfBuffer: Buffer
  pdfFilename: string
  emailChoice?: ApprovalEmailChoice
}

export const APPROVAL_EMAIL_SUBJECT = "Your Doctor's Note is Approved!"

function approvalEmailBody(input: ApprovalEmailInput) {
  return ApprovalEmail({
    patientName: input.patientName,
    notePurpose: input.notePurpose,
    absenceReason: input.absenceReason,
    medicalRecordNumber: input.medicalRecordNumber,
    verificationUrl: input.verificationUrl,
    emailChoice: input.emailChoice,
  })
}

export async function renderApprovalEmailText(input: ApprovalEmailInput): Promise<string> {
  return render(approvalEmailBody(input), { plainText: true })
}

export type PatientMailer = (input: ApprovalEmailInput) => Promise<{ delivered: boolean }>

export const deliverApprovalEmail: PatientMailer = async (input) => {
  await sendApprovalEmail(input)
  return { delivered: true }
}

export async function sendApprovalEmail(input: ApprovalEmailInput) {
  return sendEmail('approval email', async () => ({
    from: env.RESEND_FROM_EMAIL,
    replyTo: TEAM_INBOX,
    to: input.to,
    subject: APPROVAL_EMAIL_SUBJECT,
    html: await render(approvalEmailBody(input)),
    attachments: [{ filename: input.pdfFilename, content: input.pdfBuffer }],
  }))
}

export async function sendAmazonFormEmail({
  to,
  pdfBuffer,
  pdfFilename,
}: {
  to: string
  pdfBuffer: Buffer
  pdfFilename: string
}) {
  return sendEmail('Amazon form email', async () => ({
    from: env.RESEND_FROM_EMAIL,
    replyTo: TEAM_INBOX,
    to,
    subject: 'Your Amazon Health Care Provider Form',
    html: await render(AmazonFormEmail()),
    attachments: [{ filename: pdfFilename, content: pdfBuffer }],
  }))
}

export async function sendAfterVisitSummaryEmail({
  patientName,
  pdfBuffer,
  pdfFilename,
}: {
  patientName: string
  pdfBuffer: Buffer
  pdfFilename: string
}) {
  return sendEmail('after-visit summary email', () => ({
    from: env.RESEND_FROM_EMAIL,
    to: TEAM_INBOX,
    subject: `After-visit summary: ${patientName}`,
    text: `The after-visit summary for ${patientName} is attached.`,
    attachments: [{ filename: pdfFilename, content: pdfBuffer }],
  }))
}

export async function sendPaymentConfirmationEmail({
  to,
  patientName,
  submissionId,
}: {
  to: string
  patientName: string
  submissionId: string
}) {
  return sendEmail(
    'payment confirmation email',
    async () => ({
      from: env.RESEND_FROM_EMAIL,
      replyTo: TEAM_INBOX,
      to,
      subject: "Payment Confirmed - Your Doctor's Note Request Received",
      html: await render(PaymentConfirmationEmail({ patientName, submissionId })),
    }),
    { idempotencyKey: `submission/${submissionId}/payment-confirmation` }
  )
}

export function maybeThreadReference(submissionId: string): string {
  return `<maybe-${submissionId}@onlinedoctornote.com>`
}

export function maybeEmailSubject(reason: string | null): string {
  return reason === MORE_INFO_NEEDED_REASON
    ? "More information needed for your doctor's note request"
    : "Update on your doctor's note request"
}

export function maybeReplySubject(reason: string | null): string {
  return `Re: ${maybeEmailSubject(reason)}`
}

export async function sendInMaybeThread({
  to,
  reason,
  submissionId,
  body,
  idempotencyKey,
}: {
  to: string
  reason: string | null
  submissionId: string
  body: { html: string } | { text: string }
  idempotencyKey?: string
}) {
  const thread = maybeThreadReference(submissionId)
  return sendEmail(
    'email in the Maybe thread',
    () => ({
      from: env.RESEND_FROM_EMAIL,
      replyTo: TEAM_INBOX,
      to,
      subject: maybeReplySubject(reason),
      headers: { 'In-Reply-To': thread, References: thread },
      ...body,
    }),
    idempotencyKey ? { idempotencyKey } : undefined
  )
}

export async function sendMaybeReminderEmail({
  patientName,
  text,
  ...mail
}: {
  to: string
  patientName: string
  reason: string | null
  submissionId: string
  text: string
}) {
  const html = await render(MaybeReminderEmail({ patientName, text }))
  return sendInMaybeThread({ ...mail, body: { html } })
}

export async function sendMaybeEmail({
  to,
  patientName,
  submissionId,
  reason,
  approvedDays,
}: {
  to: string
  patientName: string
  submissionId: string
  reason: MaybeReason
  approvedDays?: MaybeApprovedDays | null
}) {
  return sendEmail('maybe email', async () => ({
    from: env.RESEND_FROM_EMAIL,
    replyTo: TEAM_INBOX,
    to,
    subject: maybeEmailSubject(reason),
    headers: { References: maybeThreadReference(submissionId) },
    html: await render(MaybeEmail({ patientName, reason, approvedDays })),
  }))
}

export async function sendFollowUpEmail({
  to,
  patientName,
  notePurpose,
  submissionId,
}: {
  to: string
  patientName: string
  notePurpose: string
  submissionId: string
}) {
  return sendEmail(
    'follow-up email',
    async () => ({
      from: env.RESEND_FROM_EMAIL,
      replyTo: TEAM_INBOX,
      to,
      subject: 'A thank-you discount from OnlineDoctorNote',
      html: await render(FollowUpEmail({ patientName, notePurpose })),
    }),
    { idempotencyKey: `submission/${submissionId}/note-follow-up` }
  )
}

export async function sendBounceAlertEmail({
  bouncedEmail,
  bounceReason,
  emailType,
  submission,
}: {
  bouncedEmail: string
  bounceReason: string
  emailType: 'approval' | 'denial' | 'payment_confirmation' | 'follow_up' | 'unknown'
  submission: {
    id: string
    patientFirstName: string
    patientLastName: string
    phone: string
    status: string
  } | null
}) {
  return sendEmail('bounce alert email', async () => {
    const emailHtml = await render(
      BounceAlertEmail({
        bouncedEmail,
        bounceReason,
        emailType,
        patientFirstName: submission?.patientFirstName,
        patientLastName: submission?.patientLastName,
        patientPhone: submission?.phone,
        submissionId: submission?.id,
        submissionStatus: submission?.status,
      })
    )
    const patientName = submission
      ? `${submission.patientFirstName} ${submission.patientLastName}`
      : bouncedEmail

    return {
      from: env.RESEND_FROM_EMAIL,
      to: TEAM_INBOX,
      subject: `🚨 Email Bounce Alert: ${patientName}`,
      html: emailHtml,
    }
  })
}

export async function sendSmsSupportTicketAlertEmail({
  ticketId,
  phoneE164,
  category,
  summary,
  submissionId,
}: {
  ticketId: string
  phoneE164: string
  category: string | null
  summary: string
  submissionId?: string | null
}) {
  return sendEmail('SMS support ticket alert email', () => {
    const siteUrl = publicEnv.NEXT_PUBLIC_SITE_URL
    const supportUrl = `${siteUrl}/admin/support/${ticketId}`
    const submissionUrl = submissionId ? `${siteUrl}/admin/search/${submissionId}` : null

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #111827;">
        <h2>SMS support ticket needs review</h2>
        <p><strong>Ticket:</strong> ${escapeHtml(ticketId)}</p>
        <p><strong>Category:</strong> ${escapeHtml(category || 'Uncategorized')}</p>
        <p><strong>Phone:</strong> ${escapeHtml(phoneE164)}</p>
        <p><strong>Summary:</strong> ${escapeHtml(summary)}</p>
        <p><a href="${supportUrl}">Open support ticket</a></p>
        ${submissionUrl ? `<p><a href="${submissionUrl}">Open submission</a></p>` : ''}
      </div>
    `

    return {
      from: env.RESEND_FROM_EMAIL,
      to: TEAM_INBOX,
      subject: `SMS Support Ticket: ${category || 'Needs Review'}`,
      html: emailHtml,
    }
  })
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
