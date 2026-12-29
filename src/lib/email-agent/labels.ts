import { NO_REPLY_REFUND, type ChangeRequestKind, type SupportCaseStatus } from '@/db/types'
import type { SmsSupportStatus } from '@/lib/sms-support-types'
import type { IntentTag } from './classify'
import type { RefundReason } from './extract-request'
import type { TemplateId } from './templates'

export const TAG_LABELS: Record<IntentTag, string> = {
  note_status: 'Where is my note',
  issue_or_eval_date: 'Change the issue or evaluation date',
  date_over_7_days: 'Excuse a date more than 7 days back',
  change_dob: 'Correct date of birth',
  change_purpose: 'Change note purpose (work, school, travel)',
  name_correction: 'Fix name spelling',
  accommodations: 'Accommodations or restrictions',
  duplicate_submission: 'Duplicate request',
  denied_followup: 'Follow-up on a denied note',
  general_question: 'General question',
  maybe_reply: "Answer to the doctor's question",
  dates_wrong: 'Dates on the note are wrong',
  extension: 'Extend the note',
  diagnosis_change: 'Add or change a diagnosis',
  refund: 'Refund',
  employer_declined: 'Employer or school declined the note',
  form: 'Form for the doctor to complete',
  under_18: 'Patient under 18',
  employer_verification: 'Employer verification',
  technical_issue: 'Technical problem',
  wrong_email: 'Correct the email address',
  not_patient: 'Not from a patient',
  other: 'Something else',
}

export const REQUEST_KIND_LABELS: Record<ChangeRequestKind, string> = {
  DATES: 'date change',
  EXTENSION: 'extension',
  DIAGNOSIS: 'diagnosis on the note',
  REFUND: 'refund',
  MAYBE_REPLY: "answer to the doctor's question",
  FORM: 'form to complete',
  REVIEW: 'needs a look',
}

export const TEMPLATE_LABELS: Record<TemplateId, string> = {
  emergency: 'safety message with crisis resources',
  note_resent: 'note resent',
  queued_refund_resent: 'note resent and refund request passed to the doctor',
  awaiting_review: 'note is waiting for the doctor',
  maybe_repeat: "repeated the doctor's question",
  reference_not_found: 'reference number not found',
  ask_reference: 'asked for the reference number',
  ask_which_submission: 'asked which order they mean',
  ask_extension_reason: 'asked why they need an extension',
  ask_symptoms_continue: 'asked if symptoms continue',
  ask_extension_day: 'asked which day should change',
  ask_extension_dates: 'asked for the new date',
  ask_correct_dates: 'asked for the correct dates',
  diagnosis_privacy: 'privacy note about diagnosis',
  ask_diagnosis: 'asked which diagnosis to add',
  diagnosis_not_added: 'confirmed no diagnosis will be added',
  ask_refund_reason: 'asked why they want a refund',
  employer_feedback: 'asked what the employer said',
  school_feedback: 'asked what the school said',
  refund_confirm_void: 'asked them to confirm the refund voids the note',
  queued_refund_duplicate: 'duplicate charge passed to the doctor',
  ask_employer_change: 'asked what needs to change',
  ask_form_pdf: 'asked for the form as a PDF',
  queued_extension: 'extension passed to the doctor',
  queued_dates: 'date change passed to the doctor',
  queued_diagnosis: 'diagnosis request passed to the doctor',
  queued_refund: 'refund request passed to the doctor',
  refund_already_started: 'refund already started',
  queued_maybe_reply: 'answer passed to the doctor',
  queued_maybe_over_limit: 'answer passed to the doctor, told the day limit',
  queued_form: 'form passed to the doctor',
  still_reviewing: 'doctor is still reviewing',
  queued_while_reviewing: 'message passed to the doctor during review',
  queued_review: 'message passed to the team',
  passed_to_team: 'told them the team has their message',
  cannot_modify: 'issue date cannot change',
  already_covered: 'note already covers those days',
  cannot_excuse: 'cannot excuse dates over 7 days back',
  not_able_to_include: 'cannot add accommodations',
  denied_restate: 'explained the denial',
  duplicate_check: 'asked if both requests were intended',
  kb_answer: 'answer from the knowledge base',
  clarify: 'asked a clarifying question',
  ask_new_dob: 'asked for the correct date of birth',
  ask_guardian: 'asked for a parent or guardian',
  ask_new_purpose: 'asked what the note is for',
  ask_corrected_name: 'asked for the correct name',
  note_reissued: 'updated note on its way',
  request_pending: 'request is still with the team',
  request_approved: 'request was approved',
  request_declined: 'request declined, refund offered',
  info_received: 'answer passed to the doctor',
  decision_needs_info: "the doctor's question",
  decision_note_updated: 'updated note on its way',
  decision_dates_declined: 'dates cannot change',
  decision_refund_issued: 'refund issued',
  decision_refund_declined: 'refund declined',
  decision_refund_issued_no_note: 'refund issued',
  decision_refund_declined_no_note: 'refund declined',
  decision_question_declined: 'declined by the doctor',
  decision_doctor_answer: "the doctor's answer",
  note_kept: 'note kept as it is',
}

export function templateLabel(templateId: string | null): string | null {
  if (templateId === null || !Object.hasOwn(TEMPLATE_LABELS, templateId)) return null
  return TEMPLATE_LABELS[templateId as TemplateId]
}

export function tagLabel(tag: string | null): string | null {
  if (tag === null || !Object.hasOwn(TAG_LABELS, tag)) return null
  return TAG_LABELS[tag as IntentTag]
}

export const ACTION_LABELS: Record<string, { done: string; planned: string }> = {
  resendNote: {
    done: 'Resent the note',
    planned: 'This reply says the note was resent, but the agent did not resend it.',
  },
  reissueNote: {
    done: 'Sent an updated note',
    planned:
      'This reply says an updated note is on its way, but the agent did not update it. Make the change on the order first.',
  },
}

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  no_longer_needed: 'no longer needs the note',
  denied_wants_changes: 'request was denied and they want changes',
  denied_wants_money_back: 'request was denied and they want their money back',
  duplicate_charge: 'charged twice',
  not_accepted: 'their employer or school did not accept the note',
  other: 'another reason (see their message)',
}

export function refundReasonLabel(reason: unknown): string {
  if (reason === NO_REPLY_REFUND) return 'No reply to our question after 3 reminders'
  return typeof reason === 'string' && Object.hasOwn(REFUND_REASON_LABELS, reason)
    ? REFUND_REASON_LABELS[reason as RefundReason]
    : 'no reason given'
}

export const CASE_STATUS_LABELS: Record<SupportCaseStatus, string> = {
  OPEN: 'Open',
  WAITING_PATIENT: 'Waiting on patient',
  WAITING_DOCTOR: 'Waiting on the doctor',
  NEEDS_HUMAN: 'Taken over by the team',
  CLOSED: 'Closed',
}

export function caseStatusLabel(status: SupportCaseStatus, doctorDecisions: number): string {
  return status === 'WAITING_DOCTOR' && doctorDecisions === 0
    ? 'Waiting on the team'
    : CASE_STATUS_LABELS[status]
}

export const SMS_STATUS_LABELS: Record<SmsSupportStatus, string> = {
  OPEN: 'Open',
  WAITING_CUSTOMER: 'Waiting on patient',
  RUNNING_AUTOMATION: 'Agent working on it',
  NEEDS_CSR: 'Needs a person',
  CLOSED: 'Closed',
}
