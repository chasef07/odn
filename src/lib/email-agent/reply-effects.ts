import type { CaseTransition } from '@/db/support-case-lifecycle'
import { TEMPLATES, type TemplateId } from './templates'

export type ReplyEffect = 'resolves' | 'asks' | 'queues'

export const REPLY_EFFECT: Record<TemplateId, ReplyEffect> = {
  emergency: 'queues',
  note_resent: 'resolves',
  queued_refund_resent: 'queues',
  awaiting_review: 'resolves',
  maybe_repeat: 'asks',
  reference_not_found: 'asks',
  ask_reference: 'asks',
  ask_which_submission: 'asks',
  ask_extension_reason: 'asks',
  ask_symptoms_continue: 'asks',
  ask_extension_day: 'asks',
  ask_extension_dates: 'asks',
  ask_correct_dates: 'asks',
  diagnosis_privacy: 'asks',
  ask_diagnosis: 'asks',
  diagnosis_not_added: 'resolves',
  ask_refund_reason: 'asks',
  employer_feedback: 'asks',
  school_feedback: 'asks',
  refund_confirm_void: 'asks',
  ask_employer_change: 'asks',
  ask_form_pdf: 'asks',
  queued_extension: 'queues',
  queued_dates: 'queues',
  queued_diagnosis: 'queues',
  queued_refund: 'queues',
  queued_refund_duplicate: 'queues',
  refund_already_started: 'resolves',
  queued_maybe_reply: 'queues',
  queued_maybe_over_limit: 'queues',
  queued_form: 'queues',
  still_reviewing: 'resolves',
  queued_while_reviewing: 'queues',
  queued_review: 'queues',
  passed_to_team: 'queues',
  cannot_modify: 'resolves',
  already_covered: 'resolves',
  cannot_excuse: 'resolves',
  not_able_to_include: 'asks',
  note_kept: 'resolves',
  denied_restate: 'resolves',
  duplicate_check: 'asks',
  kb_answer: 'resolves',
  clarify: 'asks',
  ask_new_dob: 'asks',
  ask_guardian: 'asks',
  ask_new_purpose: 'asks',
  ask_corrected_name: 'asks',
  note_reissued: 'resolves',
  request_pending: 'queues',
  request_approved: 'resolves',
  request_declined: 'resolves',
  info_received: 'queues',
  decision_needs_info: 'asks',
  decision_note_updated: 'resolves',
  decision_dates_declined: 'resolves',
  decision_refund_issued: 'resolves',
  decision_refund_declined: 'resolves',
  decision_refund_issued_no_note: 'resolves',
  decision_refund_declined_no_note: 'resolves',
  decision_question_declined: 'resolves',
  decision_doctor_answer: 'resolves',
}

export const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[]

export function repliesThat(effect: ReplyEffect): TemplateId[] {
  return TEMPLATE_IDS.filter((id) => REPLY_EFFECT[id] === effect)
}

const STEP_FOR_EFFECT: Record<ReplyEffect, CaseTransition> = {
  resolves: 'close',
  asks: 'awaitPatient',
  queues: 'awaitDoctor',
}

export function stepAfterReply(templateId: TemplateId): CaseTransition {
  return STEP_FOR_EFFECT[REPLY_EFFECT[templateId]]
}
