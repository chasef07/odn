export const APPROVAL_EMAILS = [
  { value: 'STANDARD', label: 'Standard', message: null },
  {
    value: 'ER',
    label: 'ER',
    message:
      'The doctor has reviewed your chart and issued your note. Due to your symptoms, he strongly encourages you to seek an in-person evaluation as soon as possible today. Please visit a local urgent care facility or the nearest emergency room.',
  },
  {
    value: 'WARNING',
    label: 'Warning',
    message:
      'The doctor has reviewed your intake form and chart and is concerned about the frequency of your medical issues and work absences. He has issued your note to allow you time to see your doctor for an in-person evaluation.\n\nIn accordance with our telehealth guidelines, we will be unable to extend your current note or issue a new one for at least 60 days. We appreciate your understanding.',
  },
] as const

export type ApprovalEmailChoice = (typeof APPROVAL_EMAILS)[number]['value']

export const STANDARD_APPROVAL_EMAIL: ApprovalEmailChoice = 'STANDARD'

export function isApprovalEmailChoice(value: unknown): value is ApprovalEmailChoice {
  return APPROVAL_EMAILS.some((email) => email.value === value)
}

export function approvalEmailMessage(choice: ApprovalEmailChoice): string | null {
  return APPROVAL_EMAILS.find((email) => email.value === choice)?.message ?? null
}
