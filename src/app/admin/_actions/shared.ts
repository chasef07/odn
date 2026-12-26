import { revalidatePath } from 'next/cache'
import type Stripe from 'stripe'
import { stripe } from '@/lib/stripe'
import { logger } from '@/lib/logger'
import { sendApprovalEmail, sendDenialEmail, sendMaybeEmail } from '@/lib/email'
import { approvalSentSms, denialSentSms, maybeUpdateSms } from '@/lib/sms-templates'
import { sendTransactionalSmsForSubmission } from '@/lib/telnyx'
import { generateDoctorNotePDF, generatePDFFilename } from '@/lib/pdf/generate-pdf'
import { generateQrCodeDataUrl } from '@/lib/qr-code'
import {
  createNoteVerification,
  getVerificationUrl,
  parseIssueDateInput,
} from '@/lib/note-verification'
import { formatDollars } from '@/lib/email-agent/decisions'
import {
  settleSupportCasesForSubmission,
  type SubmissionSettlementOutcome,
} from '@/lib/email-agent/settle-submission-cases'
import {
  getMaybeReasonConfig,
  isMaybeApprovedDays,
  maybeReasonRequiresApprovedDays,
  type MaybeApprovedDays,
} from '@/lib/maybe-reasons'
import {
  findSubmissionById,
  recordApprovalEmailSent,
  recordDenialEmailSent,
  recordMaybeEmailSent,
} from '@/db/submissions'
import {
  revokeNoteVerificationById,
  revokeNoteVerificationForSubmission,
  revokeOtherNoteVerificationsForSubmission,
} from '@/db/note-verifications'
import {
  permit,
  refundState,
  RELEASE_TARGETS,
  transition,
  type Approval,
  type Denial,
  type Permit,
  type Refusal,
} from '@/db/submission-lifecycle'
import {
  isDenialReasonChoice,
  SubmissionStatus,
  type DenialChoice,
  type DenialReason,
  type Submission,
} from '@/db/types'
import { type MaybeSubmissionInput } from './maybe'

export type ActionResult = { success: boolean; error?: string; warning?: string }

export type Verb = 'approve' | 're-approve' | 'deny' | 'change'

const REFUND_MESSAGES = {
  none: 'No refund is pending for this submission',
  reserved: 'A refund is in progress for this submission',
  refunded: 'Refund already processed for this submission',
}

export function refusalMessage(verb: Verb, refusal: Refusal): string {
  switch (refusal.reason) {
    case 'missing':
      return 'Submission not found'
    case 'status':
      return `Cannot ${verb} submission with status: ${refusal.status}`
    case 'refund':
      return REFUND_MESSAGES[refusal.refund]
    case 'stale':
      return 'Submission was already updated. Please refresh and try again.'
  }
}

export function refused(verb: Verb, refusal: Refusal): ActionResult {
  return { success: false, error: refusalMessage(verb, refusal) }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
}

export function revalidate(paths: readonly string[]): void {
  for (const path of paths) revalidatePath(path)
}

export const QUEUE_PATHS = ['/admin', '/admin/review', '/admin/maybe']

export type ParsedDenial = { ok: true; denial: DenialChoice } | { ok: false; error: string }

export function parseDenial(input: { reason?: unknown; note?: unknown } | undefined): ParsedDenial {
  if (!input?.reason) return { ok: false, error: 'Denial reason is required' }
  const { reason } = input
  if (!isDenialReasonChoice(reason)) return { ok: false, error: 'Invalid denial reason' }
  const note = input.note ?? null
  if (note !== null && typeof note !== 'string') {
    return { ok: false, error: 'Invalid denial note' }
  }
  const trimmed = note?.trim() || null
  if (trimmed !== null && reason !== 'Other') {
    return { ok: false, error: 'Only an Other denial takes a note' }
  }
  return { ok: true, denial: { reason, note: trimmed } }
}

export type RefundOrigin = 'admin-denial-automation' | 'admin-status-change'

const IDEMPOTENCY_SUFFIX: Record<RefundOrigin, string> = {
  'admin-denial-automation': '',
  'admin-status-change': '_change',
}

export async function denyAndRefund(
  allowed: Permit<'deny' | 'overrideDeny'>,
  denial: Denial,
  processedBy: RefundOrigin,
  notify = true
): Promise<ActionResult> {
  const prior = allowed.row
  const reserved = await transition(allowed, denial)
  if (!reserved.ok) return refused('deny', reserved.refusal)

  let refund: Stripe.Refund
  try {
    refund = await stripe.refunds.create(
      {
        payment_intent: prior.stripePaymentIntentId,
        reason: 'requested_by_customer',
        metadata: { submissionId: prior.id, processedBy },
      },
      {
        idempotencyKey: `refund_${prior.id}_${denial.adminId}${IDEMPOTENCY_SUFFIX[processedBy]}`,
      }
    )
  } catch (stripeError) {
    logger.error('Stripe refund failed:', stripeError)
    const failure = `Failed to process refund: ${errorMessage(stripeError).replace(/\.$/, '')}`
    if (!refundCertainlyFailed(stripeError)) {
      return {
        success: false,
        error: `${failure}. The refund outcome is unknown, so the submission stays denied with its refund pending.`,
      }
    }
    const released = await transition(
      { transition: 'releaseRefund', row: reserved.value },
      { at: new Date(), prior }
    ).catch((releaseError: unknown) => {
      logger.error('Refund reservation could not be released:', releaseError)
      return null
    })
    if (!released?.ok) {
      if (released) logger.error('Refund reservation found a moved row:', released.refusal)
      return { success: false, error: `${failure}. The refund reservation could not be released.` }
    }
    return { success: false, error: failure }
  }

  return finishRefundedDenial(reserved.value, refund, denial.reason, denial.at, notify)
}

export async function refundForCustomer(
  submissionId: string,
  adminId: string,
  at: Date,
  reason: DenialChoice | undefined
): Promise<ActionResult> {
  const parsed = parseDenial(reason)
  if (!parsed.ok) return { success: false, error: parsed.error }
  const allowed = await permit(submissionId, 'overrideDeny')
  if (!allowed.ok) return refused('deny', allowed.refusal)
  return denyAndRefund(
    allowed.value,
    { adminId, at, ...parsed.denial },
    'admin-status-change',
    false
  )
}

export async function finishRefundedDenial(
  reserved: Submission,
  refund: Pick<Stripe.Refund, 'id' | 'amount'>,
  reason: DenialReason,
  at: Date,
  notify = true
): Promise<ActionResult> {
  const recorded = await transition(
    { transition: 'recordRefund', row: reserved },
    { at, stripeRefundId: refund.id }
  ).catch((recordError: unknown) => {
    logger.error(`Stripe refund ${refund.id} could not be recorded:`, recordError)
    return null
  })
  if (recorded?.ok) {
    await revokeNoteVerificationForSubmission(reserved.id, at)
    return notify ? notifyDenial(recorded.value, reason, refund.amount) : { success: true }
  }

  const current = await findSubmissionById(reserved.id).catch((readError: unknown) => {
    logger.error(`Stripe refund ${refund.id} could not be checked:`, readError)
    return null
  })
  if (current?.stripeRefundId !== refund.id) {
    if (recorded) logger.error(`Stripe refund ${refund.id} found a moved row:`, recorded.refusal)
    return { success: false, error: `Refund ${refund.id} was issued but could not be recorded.` }
  }
  const ownWriteWithLostReply = recorded === null && current.refundedAt?.getTime() === at.getTime()
  if (!ownWriteWithLostReply) {
    return { success: true, warning: `Refund ${refund.id} was already recorded by another run` }
  }
  await revokeNoteVerificationForSubmission(reserved.id, at)
  return notify ? notifyDenial(current, reason, refund.amount) : { success: true }
}

const REFUND_SETTLED = new Set(['pending', 'requires_action', 'succeeded'])

async function stripeRefundsOf(
  row: Submission
): Promise<{ settled: Stripe.Refund | undefined; listed: string }> {
  const { data } = await stripe.refunds.list({
    payment_intent: row.stripePaymentIntentId,
    limit: 100,
  })
  return {
    settled: data.find(({ status }) => status !== null && REFUND_SETTLED.has(status)),
    listed: data
      .map(({ id, status, amount }) => `${id} ${status} ${formatDollars(amount)}`)
      .join(', '),
  }
}

export async function finishPendingRefund(row: Submission, at: Date): Promise<ActionResult> {
  if (refundState(row.stripeRefundId) !== 'reserved' || row.denialReason === null) {
    return { success: false, error: REFUND_MESSAGES.none }
  }
  let refund: Stripe.Refund
  try {
    const { settled, listed } = await stripeRefundsOf(row)
    const coversPayment =
      settled && row.paymentAmount !== null && settled.amount >= row.paymentAmount
    if (listed && !coversPayment) {
      return {
        success: false,
        error: `Stripe does not show a full refund for this payment (${listed}). Nothing was sent. Check the payment in Stripe.`,
      }
    }
    refund =
      settled ??
      (await stripe.refunds.create({
        payment_intent: row.stripePaymentIntentId,
        reason: 'requested_by_customer',
        metadata: { submissionId: row.id, processedBy: 'admin-refund-retry' },
      }))
  } catch (stripeError) {
    logger.error('Stripe refund could not be finished:', stripeError)
    if (refundCertainlyFailed(stripeError)) {
      return {
        success: false,
        error: `Stripe refused the refund: ${errorMessage(stripeError).replace(/\.$/, '')}. The patient was not emailed. Check the payment in Stripe.`,
      }
    }
    return {
      success: false,
      error: `Stripe still did not confirm the refund: ${errorMessage(stripeError).replace(/\.$/, '')}. The patient was not emailed. Try again in a few minutes, or check the payment in Stripe.`,
    }
  }
  return finishRefundedDenial(row, refund, row.denialReason, at, false)
}

export type RefundSettlement =
  | { settled: 'recorded'; refundId: string; notice: ActionResult }
  | { settled: 'released'; status: SubmissionStatus }

export async function settleRefundReservation(
  id: string,
  releaseTo: string | undefined
): Promise<RefundSettlement> {
  const row = await findSubmissionById(id)
  if (!row) throw new Error(`submission ${id} not found`)
  if (refundState(row.stripeRefundId) !== 'reserved') {
    throw new Error(`submission ${id} holds no refund reservation (${row.stripeRefundId})`)
  }

  const { settled: refund, listed } = await stripeRefundsOf(row)
  const at = new Date()

  if (refund) {
    if (row.denialReason === null) {
      throw new Error(`submission ${id} is reserved without a denial reason`)
    }
    const notice = await finishRefundedDenial(row, refund, row.denialReason, at)
    if (!notice.success) throw new Error(notice.error)
    return { settled: 'recorded', refundId: refund.id, notice }
  }

  if (listed) {
    throw new Error(
      `Stripe lists no settled refund for ${row.stripePaymentIntentId}, only ${listed}; resolve them in Stripe before releasing the reservation`
    )
  }

  if (!releaseTo) {
    throw new Error(
      `Stripe holds no refund for ${row.stripePaymentIntentId}; rerun with --release-to <${RELEASE_TARGETS.join('|')}> to release the reservation`
    )
  }
  const status = RELEASE_TARGETS.find((candidate) => candidate === releaseTo)
  if (!status) {
    throw new Error(
      `${releaseTo} is not a status a refund reservation can be released to; use one of ${RELEASE_TARGETS.join(', ')}`
    )
  }
  const released = await transition(
    { transition: 'releaseRefund', row },
    {
      at,
      prior: {
        ...row,
        status,
        stripeRefundId: null,
        denialReason: null,
        denialNote: null,
        reviewedByAdminId: null,
        reviewedAt: null,
      },
    }
  )
  if (!released.ok) throw new Error(`release refused: ${released.refusal.reason}`)
  return { settled: 'released', status }
}

function refundCertainlyFailed(error: unknown): boolean {
  if (!(error instanceof Error) || !('type' in error)) return false
  if (error.type === 'StripeCardError') return true
  const alreadyRefunded = 'code' in error && error.code === 'charge_already_refunded'
  return error.type === 'StripeInvalidRequestError' && !alreadyRefunded
}

export async function notifyDenial(
  submission: Submission,
  reason: DenialReason,
  refundCents: number
): Promise<ActionResult> {
  try {
    await sendDenialEmail({
      to: submission.email,
      patientName: `${submission.patientFirstName} ${submission.patientLastName}`,
      denialReason: reason,
      refundAmount: refundCents / 100,
    })
    await recordDenialEmailSent(submission.id, new Date())
    await sendTransactionalSmsForSubmission({
      submission,
      type: 'DENIAL_SENT',
      body: denialSentSms(),
    })
    return { success: true }
  } catch (emailError) {
    logger.error('Failed to send denial email:', emailError)
    return { success: true, warning: 'Submission denied, but email notification failed to send' }
  }
}

export async function moveSubmissionToMaybe({
  transition: name,
  submissionId,
  doctorId,
  input,
  revalidatePaths,
}: {
  transition: 'maybe' | 'overrideMaybe'
  submissionId: string
  doctorId: string
  input: MaybeSubmissionInput | undefined
  revalidatePaths: string[]
}): Promise<ActionResult> {
  if (!input?.reason) {
    return { success: false, error: 'Maybe reason is required' }
  }

  const reasonConfig = getMaybeReasonConfig(input.reason)
  if (!reasonConfig) {
    return { success: false, error: 'Invalid maybe reason' }
  }

  let maybeApprovedDays: MaybeApprovedDays | null = null
  if (maybeReasonRequiresApprovedDays(reasonConfig.value)) {
    if (typeof input.approvedDays !== 'number' || !isMaybeApprovedDays(input.approvedDays)) {
      return { success: false, error: 'Select how many days can be approved' }
    }
    maybeApprovedDays = input.approvedDays
  }

  const allowed = await permit(submissionId, name)
  if (!allowed.ok) return refused('change', allowed.refusal)
  const submission = allowed.value.row
  const shouldSendEmail =
    submission.status === SubmissionStatus.PENDING_REVIEW && reasonConfig.sendsEmail

  const moved = await transition(allowed.value, {
    adminId: doctorId,
    at: new Date(),
    reason: reasonConfig.value,
    internalNote: input.internalNote?.trim() || null,
    approvedDays: maybeApprovedDays,
  })
  if (!moved.ok) return refused('change', moved.refusal)

  let emailWarning: string | undefined
  if (shouldSendEmail) {
    try {
      await sendMaybeEmail({
        to: submission.email,
        patientName: `${submission.patientFirstName} ${submission.patientLastName}`,
        reason: reasonConfig.value,
        approvedDays: maybeApprovedDays,
      })

      await recordMaybeEmailSent(submissionId, new Date())

      await sendTransactionalSmsForSubmission({
        submission: moved.value,
        type: 'MAYBE_UPDATE',
        body: maybeUpdateSms(),
      })
    } catch (emailError) {
      logger.error('Failed to send maybe email:', emailError)
      emailWarning = 'Submission moved to Maybe, but email notification failed to send'
    }
  }

  revalidate(revalidatePaths)

  return { success: true, warning: emailWarning }
}

export async function issueSubmissionApproval(
  allowed: Permit<'approve' | 'reapprove'>,
  approval: Approval,
  evaluationDate: string | undefined
): Promise<ActionResult> {
  const submission = allowed.row
  const reapproving = allowed.transition === 'reapprove'
  const issueDate = parseIssueDateInput(evaluationDate)
  const noteVerification = await createNoteVerification(submission, issueDate)
  const verificationUrl = getVerificationUrl(noteVerification.verificationSlug)

  let pdfBuffer: Buffer
  let pdfFilename: string
  try {
    const qrCodeDataUrl = await generateQrCodeDataUrl(verificationUrl)
    pdfBuffer = await generateDoctorNotePDF(
      submission,
      issueDate,
      approval.diagnosis ?? undefined,
      approval.withRestrictions,
      {
        medicalRecordNumber: noteVerification.medicalRecordNumber,
        verificationUrl,
        qrCodeDataUrl,
      }
    )
    pdfFilename = generatePDFFilename(submission.id)
  } catch (pdfError) {
    await revokeNoteVerificationById(noteVerification.id)
    logger.error('PDF generation failed:', pdfError)
    return {
      success: false,
      error: `Failed to generate PDF: ${errorMessage(pdfError)}`,
    }
  }

  const approved = await transition(allowed, approval)
  if (!approved.ok) {
    await revokeNoteVerificationById(noteVerification.id, approval.at)
    return refused(reapproving ? 're-approve' : 'approve', approved.refusal)
  }
  await revokeOtherNoteVerificationsForSubmission(submission.id, noteVerification.id, approval.at)

  const current = approved.value
  try {
    await sendApprovalEmail({
      to: current.email,
      patientName: `${current.patientFirstName} ${current.patientLastName}`,
      notePurpose: current.notePurpose,
      absenceReason: current.absenceReason,
      medicalRecordNumber: noteVerification.medicalRecordNumber,
      verificationUrl,
      pdfBuffer,
      pdfFilename,
    })

    await recordApprovalEmailSent(submission.id, new Date())

    await sendTransactionalSmsForSubmission({
      submission: current,
      type: 'APPROVAL_SENT',
      body: approvalSentSms(),
    })

    return { success: true }
  } catch (emailError) {
    logger.error('Failed to send approval email:', emailError)
    return {
      success: true,
      warning: `${reapproving ? 'Re-approval processed' : 'Submission approved'}, but email notification failed to send`,
    }
  }
}

export async function approveOrReapproveOrder({
  submissionId,
  doctorId,
  evaluationDate,
  diagnosis,
  withRestrictions = false,
  at,
}: {
  submissionId: string
  doctorId: string
  evaluationDate?: string
  diagnosis?: string
  withRestrictions?: boolean
  at: Date
}): Promise<ActionResult> {
  const allowed = await permit(submissionId, 'approveManual', 'approve', 'reapprove')
  if (!allowed.ok) return refused('approve', allowed.refusal)
  if (allowed.value.transition === 'approveManual') {
    const approved = await transition(allowed.value, { adminId: doctorId, at })
    if (!approved.ok) return refused('approve', approved.refusal)
    return { success: true }
  }
  return issueSubmissionApproval(
    allowed.value,
    { adminId: doctorId, at, diagnosis: diagnosis || null, withRestrictions },
    evaluationDate
  )
}

export async function denyPendingOrder({
  submissionId,
  doctorId,
  input,
  at,
}: {
  submissionId: string
  doctorId: string
  input: DenialChoice
  at: Date
}): Promise<ActionResult> {
  const parsed = parseDenial(input)
  if (!parsed.ok) return { success: false, error: parsed.error }
  const allowed = await permit(submissionId, 'denyManual', 'denyRefunded', 'deny')
  if (!allowed.ok) return refused('deny', allowed.refusal)
  const denial = { adminId: doctorId, at, ...parsed.denial }

  if (allowed.value.transition !== 'deny') {
    const denied = await transition(allowed.value, denial)
    if (!denied.ok) return refused('deny', denied.refusal)
    await revokeNoteVerificationForSubmission(submissionId, denial.at)
    return allowed.value.transition === 'denyRefunded'
      ? await notifyDenial(denied.value, denial.reason, denied.value.paymentAmount ?? 0)
      : { success: true }
  }

  return denyAndRefund(allowed.value, denial, 'admin-denial-automation')
}

export async function settleOrderSupportCases(
  submissionId: string,
  outcome: SubmissionSettlementOutcome,
  by: string,
  at: Date
): Promise<void> {
  try {
    const closedCaseIds = await settleSupportCasesForSubmission({
      submissionId,
      outcome,
      by,
      at,
    })
    if (closedCaseIds.length > 0) {
      revalidate([
        '/admin/changes',
        '/admin/inbox',
        ...closedCaseIds.map((caseId) => `/admin/cases/${caseId}`),
      ])
    }
  } catch (error) {
    logger.error(`Failed to auto-close support cases for submission ${submissionId}:`, error)
  }
}
