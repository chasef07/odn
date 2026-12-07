export type TemplateDefinition = {
  text: string
  clientApproved: boolean
}

export const TEMPLATES = {
  emergency_placeholder: {
    text: '[PLACEHOLDER: emergency safety reply, wording pending client approval] If you or someone else is in danger, call 911 now. If you are thinking about harming yourself, call or text 988 to reach the Suicide and Crisis Lifeline.',
    clientApproved: false,
  },
  note_resent: {
    text: "We've resent your doctor's note to the email address on file. Please check your inbox and your spam or junk folder. It is the same note we issued before, so the copy you may already have is still valid.",
    clientApproved: false,
  },
  awaiting_review: {
    text: 'Your request is awaiting physician review. You will receive your note by email as soon as the doctor has reviewed it.{offlineLine}',
    clientApproved: false,
  },
  maybe_repeat: {
    text: 'The doctor reviewed your request and needs a little more from you before issuing your note. Here is the question we sent:\n\n{question}\n\nPlease reply to this email with your answer.',
    clientApproved: false,
  },
  ask_reference: {
    text: "We couldn't find a request for this email address. Please reply with the reference number from your confirmation email (it looks like #1A2B3C4D), or the email address you used when you submitted your request.",
    clientApproved: false,
  },
  ask_which_submission: {
    text: 'We found more than one request for this email address:\n\n{submissions}\n\nPlease reply with the reference number of the request you are asking about.',
    clientApproved: false,
  },
} as const satisfies Record<string, TemplateDefinition>

export type TemplateId = keyof typeof TEMPLATES

export type Reply = { templateId: TemplateId; slots: Record<string, string>; text: string }

export function renderTemplate(templateId: TemplateId, slots: Record<string, string> = {}): Reply {
  const text = TEMPLATES[templateId].text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = slots[name]
    if (value === undefined) throw new Error(`Template ${templateId} needs the slot ${name}`)
    return value
  })
  return { templateId, slots, text }
}
