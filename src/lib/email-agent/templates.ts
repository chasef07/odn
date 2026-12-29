export const DRAFT = 'DRAFT: client to confirm'

export type TemplateDefinition = {
  body: string
  status: typeof DRAFT
}

export const LANGUAGES = ['en', 'es'] as const
export type Language = (typeof LANGUAGES)[number]

export const GREETINGS: Record<Language, string> = { en: 'Hello,', es: 'Hola,' }

const CONTACT = 'hello@onlinedoctornote.com\n917-300-8543'
const CONFIDENTIAL =
  'CONFIDENTIAL. This message (and any attachments) is intended solely for the use of the intended recipient(s) and may contain information that is privileged, confidential, or proprietary. If you are not an intended recipient, please notify the sender, and then please delete and destroy all copies and attachments, and be advised that any review or dissemination of, or the taking of any action in reliance on, the information contained in or attached to this message is prohibited.'

export const SIGN_OFFS: Record<Language, string> = {
  en: `Thank you,\nThe OnlineDoctorNote.com Team\n${CONTACT}\n\n${CONFIDENTIAL}`,
  es: `Gracias,\nEl equipo de OnlineDoctorNote.com\n${CONTACT}\n\n${CONFIDENTIAL}`,
}

const TEAM_HAS_YOUR_MESSAGE =
  "Thank you. We've passed your message to our team for review. We'll email you once it has been reviewed."

export const TEMPLATES = {
  emergency: {
    body: "We're concerned about what you shared. If you or someone else is in danger, please go to the closest Emergency Room or call 911 right away. If you're having thoughts of harming yourself, here is an excellent resource: Dial 988 from your phone or visit https://988lifeline.org.\n\nA member of our team will follow up with you as soon as possible.",
    status: DRAFT,
  },
  note_resent: {
    body: "We've resent your doctor's note to the email address on your request ({email}). Please check your inbox, and your spam or junk folder just in case.\n\nThis is the same note we issued before, so any copy you already shared is still valid.",
    status: DRAFT,
  },
  queued_refund_resent: {
    body: "We've resent your doctor's note to the email address on your request ({email}). Please check your inbox, and your spam or junk folder just in case.\n\nYour refund request is also being reviewed. Please note: if a refund is made, your note is voided and can no longer be used or verified.",
    status: DRAFT,
  },
  awaiting_review: {
    body: "Your doctor's note request is in the queue for physician review. As soon as the doctor has reviewed it, we'll email you with an update.",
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
    body: 'Please confirm if you are still experiencing symptoms.',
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
    body: 'It is best practice to not include any details of a medical condition as it is protected health information under HIPAA guidelines.\nWe can add it with your authorization, but do recommend waiting for your employer or school to request it. Please let us know how you would like to proceed.',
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
    body: 'We are sorry to hear that. Please let us know the reason a refund is needed. If we issue your refund this will void the note as well and we will not be able to verify it with your employer or school.',
    status: DRAFT,
  },
  employer_feedback: {
    body: 'We are sorry to hear that. Did they provide feedback explaining why? Or do they need additional information? We can certainly issue a refund, but we also want to assist you in getting your note approved, if possible.',
    status: DRAFT,
  },
  school_feedback: {
    body: 'We are sorry to hear that. Did they provide feedback explaining why? Or do they need additional information? We can certainly issue a refund, but we also want to assist you in getting your note approved, if possible.',
    status: DRAFT,
  },
  refund_confirm_void: {
    body: 'We are sorry to hear that. Please note that if we issue your refund this will void the note as well and we will not be able to verify it with your employer or school. Please confirm if you would still like to proceed.',
    status: DRAFT,
  },
  queued_refund_duplicate: {
    body: 'Thank you for bringing this to our attention, we will confirm your refund shortly.\n\nPlease note: if a refund is made, your note is voided and can no longer be used or verified.',
    status: DRAFT,
  },
  ask_employer_change: {
    body: 'Thank you for letting us know. Please confirm exactly what you need changed and the doctor will review your request.',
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
    body: 'Thank you for letting us know, your refund request is being reviewed.\n\nPlease note: if a refund is made, your note is voided and can no longer be used or verified.',
    status: DRAFT,
  },
  refund_already_started: {
    body: "Our records show a refund for this request has already been started. It goes back to your original payment method and can take several business days to show on your statement. If you still don't see it after that, reply here and we'll look into it.",
    status: DRAFT,
  },
  queued_maybe_reply: {
    body: 'Thank you for your email. The doctor will get back to you as soon as possible.',
    status: DRAFT,
  },
  queued_maybe_over_limit: {
    body: 'Thank you for your email, we have passed it to the doctor. Please note that for this request the doctor offered to approve up to {limit} in a row, and your dates cover {asked}. If fewer days would work for you, reply with the first and last day you need.',
    status: DRAFT,
  },
  queued_form: {
    body: 'The doctor will review your form and get back to you shortly.',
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
    body: TEAM_HAS_YOUR_MESSAGE,
    status: DRAFT,
  },
  passed_to_team: {
    body: TEAM_HAS_YOUR_MESSAGE,
    status: DRAFT,
  },
  cannot_modify: {
    body: 'Unfortunately, the doctor cannot modify the date of evaluation or the issue date because the note is based on when the request was made and when the medical chart was created.\n\nPatients often delay seeking medical attention until symptoms worsen, so issuing a note afterward is not unusual, especially with 24/7 Telehealth options. Just so you know, we have not had issues with employers and schools based on the date of evaluation or issue date. We also will gladly verify the note with your employer or school if they contact us.\n\nWe hope this information is helpful.',
    status: DRAFT,
  },
  already_covered: {
    body: 'Your note already covers {firstDay} through {lastDay}, and says you may return after {lastDay}. If something else on your note needs to change, please reply and tell us exactly what it should say.',
    status: DRAFT,
  },
  cannot_excuse: {
    body: 'Unfortunately, we cannot excuse dates further than 7 days in the past. We apologize for any inconvenience.',
    status: DRAFT,
  },
  not_able_to_include: {
    body: 'We are not able to include accommodations or restrictions as requested. Please let us know if you would still like a note.',
    status: DRAFT,
  },
  note_kept: {
    body: "Thank you for letting us know. We'll keep your note as it is, without accommodations or restrictions.",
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
    body: 'Thank you for bringing this to our attention. Please let us know your correct date of birth and we will send an updated note shortly.',
    status: DRAFT,
  },
  ask_guardian: {
    body: 'We will need a parent or guardian to authorize the note as you are under 18. Please have them email us their full name and date of birth as well.',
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
    body: 'Thank you for bringing this to our attention. We are sending an updated note now.\n\nThe new note has a new verification code. The old note can no longer be verified, so please share only the new one.',
    status: DRAFT,
  },
  request_pending: {
    body: "We already have this request, and it's still with our team for review. We'll email you as soon as it has been reviewed. You don't need to send us anything else.",
    status: DRAFT,
  },
  request_approved: {
    body: "We already have this request, and our team has reviewed and approved it. We'll email you with the next steps.",
    status: DRAFT,
  },
  info_received: {
    body: 'Thank you for your email. The doctor will get back to you as soon as possible.',
    status: DRAFT,
  },
  decision_needs_info: {
    body: 'We need a bit more information to help with your request.\n\n{question}\n\nPlease reply to this email with your answer.',
    status: DRAFT,
  },
  decision_note_updated: {
    body: "We're sending your updated note now.",
    status: DRAFT,
  },
  decision_dates_declined: {
    body: 'Unfortunately, we are not able to change the dates on your note at this time. We apologize for any inconvenience.',
    status: DRAFT,
  },
  decision_refund_issued: {
    body: 'We have issued a refund of {amount} to your original payment method. Your note is now voided and can no longer be verified.',
    status: DRAFT,
  },
  decision_refund_declined: {
    body: 'Unfortunately, we are not able to issue a refund for this request. Your note stays valid. We apologize for any inconvenience.',
    status: DRAFT,
  },
  decision_refund_issued_no_note: {
    body: 'We have issued a refund of {amount} to your original payment method.',
    status: DRAFT,
  },
  decision_refund_declined_no_note: {
    body: 'Unfortunately, we are not able to issue a refund for this request. We apologize for any inconvenience.',
    status: DRAFT,
  },
  decision_question_declined: {
    body: 'Unfortunately, we are not able to help with this request. We apologize for any inconvenience.',
    status: DRAFT,
  },
  decision_doctor_answer: {
    body: '{answer}',
    status: DRAFT,
  },
  request_declined: {
    body: 'Unfortunately we are not able to assist you with your request. We apologize for any inconvenience. If you no longer need the note, please let us know. We can issue you a refund and void the note.',
    status: DRAFT,
  },
} as const satisfies Record<string, TemplateDefinition>

export type TemplateId = keyof typeof TEMPLATES

export type Reply = { templateId: TemplateId; slots: Record<string, string>; text: string }

type AfterHoursNotice = 'answered' | 'queued'

const AFTER_HOURS_NOTICES: Record<Language, Record<AfterHoursNotice, string>> = {
  en: {
    answered:
      "Thank you for your email. You have reached us outside of our regular business hours, but we're happy to help right away.",
    queued:
      'Thank you for your email. You have reached us outside of our regular business hours. Your message has been received and will be addressed as soon as our team is available.\n\nWe appreciate your patience and understanding.',
  },
  es: {
    answered:
      'Gracias por su correo. Nos ha escrito fuera de nuestro horario de atención habitual, pero con gusto le ayudamos de inmediato.',
    queued:
      'Gracias por su correo. Nos ha escrito fuera de nuestro horario de atención habitual. Hemos recibido su mensaje y lo atenderemos en cuanto nuestro equipo esté disponible.\n\nAgradecemos su paciencia y comprensión.',
  },
}

export function withAfterHoursNotice(reply: Reply, notice: AfterHoursNotice): Reply {
  const language = LANGUAGES.find((candidate) =>
    reply.text.startsWith(`${GREETINGS[candidate]}\n\n`)
  )
  if (!language)
    throw new Error(`Reply ${reply.templateId} has no greeting to put the notice under`)
  const greeting = `${GREETINGS[language]}\n\n`
  const text = `${greeting}${AFTER_HOURS_NOTICES[language][notice]}\n\n${reply.text.slice(greeting.length)}`
  return { ...reply, text }
}

export function withoutAfterHoursNotice(text: string): string {
  for (const language of LANGUAGES) {
    const greeting = `${GREETINGS[language]}\n\n`
    for (const notice of Object.values(AFTER_HOURS_NOTICES[language])) {
      if (text.startsWith(`${greeting}${notice}\n\n`)) {
        return greeting + text.slice(greeting.length + notice.length + 2)
      }
    }
  }
  return text
}

export function wrapEmailBody(body: string, language: Language = 'en'): string {
  return `${GREETINGS[language]}\n\n${body}\n\n${SIGN_OFFS[language]}`
}

export function withSignOff(text: string): string {
  const signed = Object.values(SIGN_OFFS).some((signOff) => text.includes(signOff))
  return signed ? text : `${text}\n\n${SIGN_OFFS.en}`
}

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
    text: wrapEmailBody(body, language),
  }
}
