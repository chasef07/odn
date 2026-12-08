export const DRAFT = 'DRAFT: client to confirm'

export type TemplateDefinition = {
  body: string
  status: typeof DRAFT
}

export const GREETING = 'Hi there,'
export const SIGN_OFF = 'Thank you,\nThe OnlineDoctorNote Team'

export const TEMPLATES = {
  emergency: {
    body: "We're concerned about what you shared. If you or someone else is in danger, please call 911 right away. If you're having thoughts of harming yourself or are in a mental-health crisis, call or text 988 to reach the Suicide and Crisis Lifeline, any time of day.\n\nA member of our team will follow up with you as soon as possible.",
    status: DRAFT,
  },
  note_resent: {
    body: "We've resent your doctor's note to the email address on your request. Please check your inbox, and your spam or junk folder just in case.\n\nThis is the same note we issued before, so any copy you already shared is still valid.",
    status: DRAFT,
  },
  awaiting_review: {
    body: "Your doctor's note request is in the queue for physician review. As soon as the doctor has reviewed it, we'll email you with an update.{offlineLine}",
    status: DRAFT,
  },
  maybe_repeat: {
    body: "The doctor is reviewing your request and needs a bit more information before your note can be issued. Here's what we asked:\n\n{question}\n\nJust reply to this email with your answer and we'll add it to your chart.",
    status: DRAFT,
  },
  ask_reference: {
    body: "We couldn't match this email to a request. Could you reply from the email address you used when you ordered, or include your reference number? You'll find it in your payment confirmation email, and it looks like #1A2B3C4D.",
    status: DRAFT,
  },
  ask_which_submission: {
    body: "We found more than one request under this email address:\n\n{submissions}\n\nCould you reply with the reference number of the one you're asking about?",
    status: DRAFT,
  },
  cannot_modify: {
    body: "The issue date and the evaluation date on your note record when the doctor reviewed your request and issued the note, so we're not able to modify them. The days your note covers are listed on the note itself.",
    status: DRAFT,
  },
  cannot_excuse: {
    body: "Our doctors can only excuse absences within the 7 days before a request is submitted. Your request was submitted on {submittedOn}, so we're not able to excuse {firstDay}.",
    status: DRAFT,
  },
  not_able_to_include: {
    body: "We're not able to include accommodations, restrictions or limits on duties, such as light duty, no lifting or working from home, on our notes.\n\nWould you still like to keep your note as it is? Just reply to this email to let us know.",
    status: DRAFT,
  },
  denied_restate: {
    body: "Thank you for following up. We're sorry, but the doctor was not able to issue a note for this request. {reason}\n\nWe understand this isn't the answer you were hoping for, and we appreciate your understanding.",
    status: DRAFT,
  },
  duplicate_check: {
    body: 'We received more than one request from you:\n\n{submissions}\n\nWere both of these intentional? Just reply to this email to let us know.',
    status: DRAFT,
  },
  faq_answer: {
    body: '{answer}',
    status: DRAFT,
  },
  ask_new_dob: {
    body: 'We can correct the date of birth on your note. Could you reply with the correct date of birth, written as MM/DD/YYYY?',
    status: DRAFT,
  },
  ask_guardian: {
    body: "Thank you. The corrected date of birth shows the patient is under 18, so the note needs to list a parent or guardian. Could you reply with the parent or guardian's full name and date of birth (MM/DD/YYYY)?",
    status: DRAFT,
  },
  ask_new_purpose: {
    body: 'We can change what your note is for. Should it be for work, school, both work and school, or travel?',
    status: DRAFT,
  },
  ask_corrected_name: {
    body: "We can fix the spelling of the name on your note. Could you reply with the patient's first and last name exactly as they should appear?",
    status: DRAFT,
  },
  note_reissued: {
    body: "We've updated your doctor's note and emailed the new version to the address on your request. Please check your inbox, and your spam or junk folder just in case.\n\nThe new note has a new verification code. The old note can no longer be verified, so please share only the new one.",
    status: DRAFT,
  },
} as const satisfies Record<string, TemplateDefinition>

export type TemplateId = keyof typeof TEMPLATES

export type Reply = { templateId: TemplateId; slots: Record<string, string>; text: string }

export function renderTemplate(templateId: TemplateId, slots: Record<string, string> = {}): Reply {
  const body = TEMPLATES[templateId].body.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = slots[name]
    if (value === undefined) throw new Error(`Template ${templateId} needs the slot ${name}`)
    return value
  })
  return { templateId, slots, text: `${GREETING}\n\n${body}\n\n${SIGN_OFF}` }
}
