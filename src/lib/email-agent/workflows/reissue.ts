import { SubmissionStatus, type Submission } from '@/db/types'
import { dateOnlyFromUtcDate, todayUTC, type DateOnly } from '@/lib/dates'
import { hasGuardianFormat, isMinorOn } from '@/lib/note-reissue'
import { DATE_LIMITS } from '@/lib/validation-constants'
import { isSpellingFix, type ReissueNoteInput } from '../actions/reissue-note'
import type { CorrectionExtraction } from '../extract-correction'
import type { NoteStatusExtraction } from '../extract'
import { renderTemplate, type TemplateId } from '../templates'
import type { ActionRecord, InboundEmail, Mode, WorkflowDeps, WorkflowResult } from '../types'
import { replyOnly, toJason, verifySender } from './note-status'

export const REISSUE_TAGS = ['change_dob', 'change_purpose', 'name_correction'] as const
export type ReissueTag = (typeof REISSUE_TAGS)[number]

export function isReissueTag(tag: string): tag is ReissueTag {
  return (REISSUE_TAGS as readonly string[]).includes(tag)
}

export type CorrectionSubmission = Pick<
  Submission,
  | 'id'
  | 'notePurpose'
  | 'patientFirstName'
  | 'patientLastName'
  | 'patientDateOfBirth'
  | 'recipient'
  | 'guardianFirstName'
  | 'guardianLastName'
>

type Plan = { ready: true; input: ReissueNoteInput } | { ready: false; result: WorkflowResult }

export async function runReissue(
  tag: ReissueTag,
  email: InboundEmail,
  extracted: NoteStatusExtraction,
  correction: CorrectionExtraction,
  deps: WorkflowDeps,
  mode: Mode,
  review = false
): Promise<WorkflowResult> {
  const verification = await verifySender(email, extracted, deps)
  if (!verification.verified) return verification.result

  const { id, status } = verification.submission
  if (status !== SubmissionStatus.APPROVED) return toJason(`submission ${status}`)

  const submission = await deps.getSubmission(id)
  if (!submission) return toJason('submission not found')

  const plan = planReissue(tag, submission, correction, todayUTC(deps.now()))
  if (plan.ready && review) return ownerReview(tag, plan.input)
  const result = plan.ready ? await reissue(plan.input, deps, mode) : plan.result
  if (!result.toJason) return result
  return {
    ...result,
    queue: {
      kind: 'REVIEW',
      submissionId: id,
      proposed: plan.ready ? plan.input.value : proposedFrom(correction),
      summary: SUMMARIES[tag],
      reason: result.toJason.reason,
    },
  }
}

const SUMMARIES: Record<ReissueTag, string> = {
  change_dob: 'Patient asked to correct the date of birth on their note',
  change_purpose: 'Patient asked to change the purpose of their note',
  name_correction: 'Patient asked to correct the name on their note',
}

export const OWNER_REVIEW_REASON = 'change needs owner approval'

function ownerReview(tag: ReissueTag, input: ReissueNoteInput): WorkflowResult {
  return {
    actions: [],
    reply: renderTemplate('queued_review'),
    toJason: null,
    queue: {
      kind: 'REVIEW',
      submissionId: input.submissionId,
      proposed: input.value,
      summary: SUMMARIES[tag],
      reason: OWNER_REVIEW_REASON,
    },
  }
}

function proposedFrom(correction: CorrectionExtraction): Record<string, unknown> {
  return Object.fromEntries(Object.entries(correction).filter(([, value]) => value !== null))
}

export function planReissue(
  tag: ReissueTag,
  submission: CorrectionSubmission,
  correction: CorrectionExtraction,
  today: DateOnly
): Plan {
  switch (tag) {
    case 'change_dob':
      return planDob(submission, correction, today)
    case 'change_purpose':
      return planPurpose(submission, correction)
    case 'name_correction':
      return planName(submission, correction)
  }
}

function planDob(
  submission: CorrectionSubmission,
  correction: CorrectionExtraction,
  today: DateOnly
): Plan {
  const dateOfBirth = correction.newDateOfBirth
  if (dateOfBirth === null || dateOfBirth < DATE_LIMITS.EARLIEST_DAY || dateOfBirth > today) {
    return ask('ask_new_dob')
  }
  const current = dateOnlyFromUtcDate(submission.patientDateOfBirth)
  if (dateOfBirth === current) return stop('dob already on file')

  const minorNow = isMinorOn(current, today)
  const minorNext = isMinorOn(dateOfBirth, today)
  if (minorNow && !minorNext) return stop('dob change makes the patient an adult')

  const input = (guardian: Extract<ReissueNoteInput, { kind: 'DOB' }>['value']['guardian']) => ({
    ready: true as const,
    input: {
      submissionId: submission.id,
      kind: 'DOB' as const,
      value: { dateOfBirth, guardian },
    },
  })
  if (!minorNext || hasGuardianFormat(submission)) return input(null)

  const { guardianFirstName, guardianLastName, guardianDateOfBirth } = correction
  if (guardianFirstName === null || guardianLastName === null || guardianDateOfBirth === null) {
    return ask('ask_guardian')
  }
  if (isMinorOn(guardianDateOfBirth, today)) return stop('guardian under 18')
  return input({
    firstName: guardianFirstName,
    lastName: guardianLastName,
    dateOfBirth: guardianDateOfBirth,
  })
}

function planPurpose(submission: CorrectionSubmission, correction: CorrectionExtraction): Plan {
  const notePurpose = correction.newPurpose
  if (notePurpose === null) return ask('ask_new_purpose')
  if (notePurpose === 'other') return stop('purpose not work, school or travel')
  if (notePurpose === submission.notePurpose) return stop('purpose already on file')
  return {
    ready: true,
    input: { submissionId: submission.id, kind: 'PURPOSE', value: { notePurpose } },
  }
}

function planName(submission: CorrectionSubmission, correction: CorrectionExtraction): Plan {
  if (correction.correctedFirstName === null && correction.correctedLastName === null) {
    return ask('ask_corrected_name')
  }
  const current = { firstName: submission.patientFirstName, lastName: submission.patientLastName }
  const corrected = {
    firstName: correction.correctedFirstName ?? current.firstName,
    lastName: correction.correctedLastName ?? current.lastName,
  }
  if (!isSpellingFix(current, corrected)) return stop('name change not a spelling fix')
  return {
    ready: true,
    input: { submissionId: submission.id, kind: 'NAME_SPELLING', value: corrected },
  }
}

async function reissue(
  input: ReissueNoteInput,
  deps: WorkflowDeps,
  mode: Mode
): Promise<WorkflowResult> {
  if (mode === 'dry-run') {
    return {
      actions: [{ name: 'reissueNote', input, executed: false }],
      reply: renderTemplate('note_reissued'),
      toJason: null,
    }
  }

  try {
    const result = await deps.reissueNote(input, { sendPatientEmail: deps.sendPatientEmail })
    return {
      actions: [{ name: 'reissueNote', input, executed: true, result }],
      reply: renderTemplate('note_reissued'),
      toJason: null,
    }
  } catch (error) {
    const action: ActionRecord = {
      name: 'reissueNote',
      input,
      executed: true,
      error: error instanceof Error ? error.message : String(error),
    }
    return { actions: [action], reply: null, toJason: { reason: 'reissue failed' } }
  }
}

function ask(templateId: TemplateId): Plan {
  return { ready: false, result: replyOnly(templateId) }
}

function stop(reason: string): Plan {
  return { ready: false, result: toJason(reason) }
}
