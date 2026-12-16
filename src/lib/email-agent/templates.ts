export const DRAFT = 'DRAFT: client to confirm'

export type TemplateDefinition = {
  body: string
  status: typeof DRAFT
}

export const LANGUAGES = ['en', 'es'] as const
export type Language = (typeof LANGUAGES)[number]

export const GREETINGS: Record<Language, string> = { en: 'Hi there,', es: 'Hola,' }
export const SIGN_OFFS: Record<Language, string> = {
  en: 'Thank you,\nThe OnlineDoctorNote Team',
  es: 'Gracias,\nEl equipo de OnlineDoctorNote',
}

export const TEMPLATES = {
  emergency: {
    body: "We're concerned about what you shared. If you or someone else is in danger, please call 911 right away. If you're having thoughts of harming yourself or are in a mental-health crisis, call or text 988 to reach the Suicide and Crisis Lifeline, any time of day.\n\nA member of our team will follow up with you as soon as possible.",
    status: DRAFT,
  },
  note_resent: {
    body: "We've resent your doctor's note to the email address on your request ({email}). Please check your inbox, and your spam or junk folder just in case.\n\nThis is the same note we issued before, so any copy you already shared is still valid.",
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
  reference_not_found: {
    body: "We couldn't find a request with the reference {reference} for this email address. Could you check the reference, or reply from the email address you used when you ordered? You'll find your reference in your payment confirmation email.",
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
  ask_extension_reason: {
    body: 'We can ask the doctor about extending your note. Could you tell us why you need more time off?',
    status: DRAFT,
  },
  ask_symptoms_continue: {
    body: 'Are your symptoms still continuing? Please reply yes or no, with a short description of how you feel now.',
    status: DRAFT,
  },
  ask_extension_day: {
    body: 'Which day on your note should change: the first day, the last day, or both?',
    status: DRAFT,
  },
  ask_extension_dates: {
    body: 'What exact date should your note now {which}? Please reply with the full date, for example December 12, 2026.',
    status: DRAFT,
  },
  ask_correct_dates: {
    body: 'What should the first and last day on your note be? Please reply with both full dates, for example December 8 to December 10, 2026.\n\nPlease note: if the doctor issues a new note, your original note is voided and can no longer be verified.',
    status: DRAFT,
  },
  diagnosis_privacy: {
    body: "To protect your privacy under HIPAA, we recommend that a doctor's note does not include a diagnosis. Your employer or school does not need it for the note to be valid.\n\nIf you would still like the diagnosis included, please reply confirming that you want it on your note and that you authorize us to include it.",
    status: DRAFT,
  },
  ask_diagnosis: {
    body: 'Which diagnosis or condition would you like included on your note?',
    status: DRAFT,
  },
  diagnosis_not_added: {
    body: "Understood. We'll leave your note as it is, without a diagnosis.",
    status: DRAFT,
  },
  ask_refund_reason: {
    body: "Could you tell us why you're asking for a refund? For example: you no longer need the note, your request was denied and you'd like something changed, your request was denied and you'd like your money back, you were charged twice, or something else.\n\nPlease note: if a refund is made, your note is voided and can no longer be used or verified.",
    status: DRAFT,
  },
  employer_feedback: {
    body: "We're sorry the note wasn't accepted. Did they give you any feedback on why? If you tell us what they said, we'll see whether the note can be corrected.",
    status: DRAFT,
  },
  ask_employer_change: {
    body: 'Thanks for letting us know. What would you like changed on your note?',
    status: DRAFT,
  },
  ask_form_pdf: {
    body: 'Please reply to this email with the form attached as a PDF, and the doctor will review it.',
    status: DRAFT,
  },
  queued_extension: {
    body: "Thank you. We've passed your extension request to the doctor for review. We'll email you once the doctor has reviewed it.\n\nPlease note: if the doctor issues a new note, your original note is voided and can no longer be verified.",
    status: DRAFT,
  },
  queued_dates: {
    body: "Thank you. We've passed your date change to the doctor for review. We'll email you once the doctor has reviewed it.\n\nPlease note: if the doctor issues a new note, your original note is voided and can no longer be verified.",
    status: DRAFT,
  },
  queued_diagnosis: {
    body: "Thank you. We've recorded your authorization and passed your request to the doctor for review. We'll email you once the doctor has reviewed it.",
    status: DRAFT,
  },
  queued_refund: {
    body: "Thank you. We've passed your request to our team for review. We'll email you once it has been reviewed.\n\nPlease note: if a refund is made, your note is voided and can no longer be used or verified.",
    status: DRAFT,
  },
  queued_maybe_reply: {
    body: "Thank you for your answer. We've added it to your request, and the doctor will continue reviewing it. We'll email you once the doctor has reviewed it.",
    status: DRAFT,
  },
  queued_form: {
    body: "Thank you, we've received your form and passed it to the doctor for review. We'll email you once the doctor has reviewed it.",
    status: DRAFT,
  },
  still_reviewing: {
    body: "The doctor is still reviewing your request. We'll email you as soon as the review is complete.",
    status: DRAFT,
  },
  queued_while_reviewing: {
    body: "The doctor is still reviewing your request. We've passed your message to them, and we'll email you as soon as the review is complete.",
    status: DRAFT,
  },
  queued_review: {
    body: "Thank you. We've passed your message to our team for review. We'll email you once it has been reviewed.",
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
  kb_answer: {
    body: '{answer}',
    status: DRAFT,
  },
  clarify: {
    body: '{question}',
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
  request_pending: {
    body: "We already have this request, and it's still with our team for review. We'll email you as soon as it has been reviewed.",
    status: DRAFT,
  },
  request_approved: {
    body: "We already have this request, and our team has reviewed and approved it. We'll email you with the next steps.",
    status: DRAFT,
  },
  request_declined: {
    body: "We already have this request, and our team has reviewed it. Unfortunately they weren't able to approve it. If you no longer need the note, please let us know.",
    status: DRAFT,
  },
} as const satisfies Record<string, TemplateDefinition>

export type TemplateId = keyof typeof TEMPLATES

export type Reply = { templateId: TemplateId; slots: Record<string, string>; text: string }

export function renderTemplate(
  templateId: TemplateId,
  slots: Record<string, string> = {},
  language: Language = 'en'
): Reply {
  const body = TEMPLATES[templateId].body.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = slots[name]
    if (value === undefined) throw new Error(`Template ${templateId} needs the slot ${name}`)
    return value
  })
  return {
    templateId,
    slots,
    text: `${GREETINGS[language]}\n\n${body}\n\n${SIGN_OFFS[language]}`,
  }
}
