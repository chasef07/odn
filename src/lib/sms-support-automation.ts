import { deliverApprovalEmail } from '@/lib/email'
import type { JsonValue } from '@/db/types'
import { findSupportJobStatus, findSupportJobWithTicket } from '@/db/sms-support'
import { transition } from '@/db/sms-support-lifecycle'
import { commitSupportAutomationSubmissionUpdate } from '@/db/submissions'
import { parseDateOnly } from '@/lib/dates'
import {
  NoteReissueCancelledError,
  reissueApprovedNote,
  type NoteCorrection,
} from '@/lib/note-reissue'
import { automationSuccessSms } from '@/lib/sms-support-templates'
import { sendSupportSms } from '@/lib/sms-support-sms'
import {
  SMS_SUPPORT_AUTOMATION_KIND,
  SMS_SUPPORT_CATEGORY,
  SMS_SUPPORT_JOB_STATUS,
  type SmsSupportAutomationKind,
  type SmsSupportCategory,
} from '@/lib/sms-support-types'

export type SupportAutomationPayload = {
  kind: SmsSupportAutomationKind
  category: SmsSupportCategory
  updates: {
    patientDateOfBirth?: string
    notePurpose?: string
    otherNotePurpose?: string | null
  }
}

type RegenerateInput = {
  jobId: string
  ticketId: string
  submissionId: string
  phoneE164: string
  updates: SupportAutomationPayload['updates']
}

export async function runSupportTicketAutomation(jobId: string): Promise<void> {
  const job = await findSupportJobWithTicket(jobId)

  if (!job) throw new Error('Support job not found')

  const claimed = await transition('claimAutomation', job.ticketId, { at: new Date() })
  if (!claimed.ok) {
    throw new NoteReissueCancelledError('Ticket left automation state before job ran')
  }
  if (!job.ticket.submissionId) throw new Error('Support ticket has no linked submission')

  const payload = parseAutomationPayload(job.payload)
  if (!payload) throw new Error('Support job has an invalid automation payload')

  await assertSupportJobStillRunning(jobId)

  await regenerateApprovedSubmission({
    jobId,
    ticketId: job.ticketId,
    submissionId: job.ticket.submissionId,
    phoneE164: job.ticket.phoneE164,
    updates: payload.updates,
  })

  const closed = await transition('automationSucceeded', job.ticketId, {
    at: new Date(),
    adminSummary: `Automated ${payload.category} update completed and emailed.`,
  })
  if (!closed.ok) {
    console.warn('Support ticket was not closed after automation:', {
      ticketId: job.ticketId,
      refusal: closed.refusal,
    })
  }
}

async function regenerateApprovedSubmission({
  jobId,
  ticketId,
  submissionId,
  phoneE164,
  updates,
}: RegenerateInput): Promise<void> {
  await reissueApprovedNote(submissionId, correctionFromUpdates(updates), {
    assertStillWanted: () => assertSupportJobStillRunning(jobId),
    commit: (commit) => commitSupportAutomationSubmissionUpdate({ ticketId, jobId, ...commit }),
    sendNote: deliverApprovalEmail,
  })

  const smsResult = await sendSupportSms({
    ticketId,
    submissionId,
    toPhone: phoneE164,
    type: 'SUPPORT_AUTOMATION_UPDATE',
    body: automationSuccessSms(),
  })

  if (!smsResult.success) {
    console.warn('Support automation SMS confirmation failed:', {
      ticketId,
      submissionId,
      error: smsResult.error,
    })
  }
}

async function assertSupportJobStillRunning(jobId: string): Promise<void> {
  const job = await findSupportJobStatus(jobId)

  if (job?.status !== SMS_SUPPORT_JOB_STATUS.RUNNING) {
    throw new NoteReissueCancelledError('Support automation job was cancelled by admin')
  }
}

function correctionFromUpdates(updates: SupportAutomationPayload['updates']): NoteCorrection {
  const correction: NoteCorrection = {}

  if (updates.patientDateOfBirth) {
    const day = parseDateOnly(updates.patientDateOfBirth)
    if (!day) throw new Error('Invalid patient birthday')
    correction.patientDateOfBirth = day
  }

  if (updates.notePurpose) {
    correction.notePurpose = updates.notePurpose
    correction.otherNotePurpose = updates.otherNotePurpose || null
  }

  return correction
}

export function parseAutomationPayload(payload: JsonValue): SupportAutomationPayload | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const value = payload as Record<string, unknown>

  if (!isAutomationKind(value.kind) || !isAutomationCategory(value.category)) return null
  if (!value.updates || typeof value.updates !== 'object' || Array.isArray(value.updates)) {
    return null
  }

  const updates = value.updates as SupportAutomationPayload['updates']
  return {
    kind: value.kind,
    category: value.category,
    updates,
  }
}

export function automationPayloadForCollectedData({
  category,
  patientDateOfBirth,
  notePurpose,
  otherNotePurpose,
}: {
  category: SmsSupportCategory
  patientDateOfBirth?: string
  notePurpose?: string
  otherNotePurpose?: string | null
}): SupportAutomationPayload {
  if (category === SMS_SUPPORT_CATEGORY.CHANGE_DOB && patientDateOfBirth) {
    return {
      kind: SMS_SUPPORT_AUTOMATION_KIND.UPDATE_DOB_REISSUE_NOTE,
      category,
      updates: { patientDateOfBirth },
    }
  }

  if (category === SMS_SUPPORT_CATEGORY.CHANGE_PURPOSE && notePurpose) {
    return {
      kind: SMS_SUPPORT_AUTOMATION_KIND.UPDATE_PURPOSE_REISSUE_NOTE,
      category,
      updates: { notePurpose, otherNotePurpose: otherNotePurpose || null },
    }
  }

  throw new Error('Missing support automation fields')
}

export function automationSummary(payload: SupportAutomationPayload): string {
  if (payload.kind === SMS_SUPPORT_AUTOMATION_KIND.UPDATE_DOB_REISSUE_NOTE) {
    return `Change birthday to ${payload.updates.patientDateOfBirth}`
  }
  if (payload.kind === SMS_SUPPORT_AUTOMATION_KIND.UPDATE_PURPOSE_REISSUE_NOTE) {
    return `Change note purpose to ${payload.updates.notePurpose}`
  }
  return 'Support automation update'
}

function isAutomationKind(value: unknown): value is SmsSupportAutomationKind {
  return Object.values(SMS_SUPPORT_AUTOMATION_KIND).includes(value as SmsSupportAutomationKind)
}

function isAutomationCategory(value: unknown): value is SmsSupportCategory {
  return Object.values(SMS_SUPPORT_CATEGORY).includes(value as SmsSupportCategory)
}
