export const INTENT_TAGS = [
  'note_status',
  'issue_or_eval_date',
  'date_over_7_days',
  'change_dob',
  'change_purpose',
  'name_correction',
  'accommodations',
  'duplicate_submission',
  'denied_followup',
  'general_question',
  'maybe_reply',
  'dates_wrong',
  'extension',
  'diagnosis_change',
  'refund',
  'employer_declined',
  'form',
  'under_18',
  'employer_verification',
  'technical_issue',
  'wrong_email',
  'not_patient',
  'other',
] as const

export type IntentTag = (typeof INTENT_TAGS)[number]

export const LAST_SYSTEM_EMAILS = ['maybe', 'approval', 'denial', 'payment', 'update'] as const

export type LastSystemEmail = (typeof LAST_SYSTEM_EMAILS)[number] | null

export type ClassifyInput = {
  messages: { from: 'patient' | 'us'; text: string; sentAt: string }[]
  lastSystemEmail: LastSystemEmail
}

export type IntentVerdict = {
  tag: IntentTag
  probabilities: Record<IntentTag, number>
  model: string
}

export type SafetyVerdict = { emergency: number; model: string }

export type Classifier = {
  classifyIntent: (input: ClassifyInput) => Promise<IntentVerdict>
  checkSafety: (input: ClassifyInput) => Promise<SafetyVerdict>
}
