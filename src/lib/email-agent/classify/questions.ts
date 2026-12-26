import type { ChoiceQuestion, NoulQuestion } from './decision-client'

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

export const SYSTEM_EMAILS = ['maybe', 'approval', 'denial', 'payment', 'update'] as const

export type ClassifyInput = {
  messages: { from: 'patient' | 'us'; text: string; sentAt: string }[]
  lastSystemEmail: (typeof SYSTEM_EMAILS)[number] | null
}

export type IntentVerdict = {
  tag: IntentTag
  probabilities: Record<IntentTag, number>
  model: string
}

export type SafetyVerdict = { emergency: number; model: string }

export const INTENT_CRITERIA: Record<IntentTag, string> = {
  note_status:
    'Asks where their own note is, when they will get the note they have already requested or paid for, how much longer it will take, how long a note normally takes when they say how long they have been waiting, whether it has been reviewed or issued, asks for the status with only a reference number, only checks in or asks for an update without naming a change, an extension, a refund or a form, says they did not receive it, asks us to resend it or send a copy, or asks for the note they paid for.',
  issue_or_eval_date:
    'Asks about or asks to change the date the note was issued or the evaluation date printed on it, not the days the note excuses.',
  date_over_7_days:
    'Asks for a note that excuses days more than a week before they submitted the request, or asks why we cannot cover those past days.',
  change_dob: 'Says the date of birth on the note or request is wrong and asks to correct it.',
  change_purpose:
    'Asks to change what the note is for, between work, school and travel, without changing the dates.',
  name_correction:
    "Says the patient's name on the note is misspelled or wrong and asks to correct it.",
  accommodations:
    'Asks the note to add accommodations, restrictions or limits on duties, such as light duty, no lifting or working from home.',
  duplicate_submission:
    'Says they submitted the same request more than once, or asks which of two submissions counts, without asking for money back.',
  denied_followup:
    'Writes about a request we denied or said we cannot help with: asks why, disagrees or asks again, without asking for a refund or a specific change.',
  general_question:
    'Asks a general question about our service, process, price, payment methods, insurance, hours, what a note can include, or how long a note takes in general or will take once they submit the form; not about a change to their own note.',
  maybe_reply:
    'Answers our email that asked for more information about their request, giving the symptoms, dates or details the doctor asked for.',
  dates_wrong:
    'Says the days the note excuses are wrong and asks for a different first or last day, other than adding days because they are still sick.',
  extension:
    'Asks to extend the note to cover more days because they are still sick or recovering.',
  diagnosis_change:
    'Asks to add, show or change a diagnosis or medical condition on the note, without saying anyone rejected the note.',
  refund: 'Asks for their money back, a refund or a cancellation, or says they were charged twice.',
  employer_declined:
    'Says their employer, school or another party rejected, denied or did not accept the note, whatever change to it they then ask for.',
  form: 'Asks the doctor to fill out, sign or complete a form, such as an Amazon form, FMLA, disability, insurance, employer or school form.',
  under_18:
    'Says the patient is under 18, or a parent or guardian writes about a note for their child.',
  employer_verification:
    'An employer, school or other third party asks us to confirm a note is genuine, or the patient asks how their employer can verify it.',
  technical_issue:
    'Reports a problem with the website, payment page, a link, an upload, or opening or downloading the note.',
  wrong_email:
    'Says the email address on their order is wrong or mistyped, or gives a different email address of their own to use instead.',
  not_patient:
    'Business mail or bulk mail that has nothing to do with a doctor note: someone selling or offering a service to us, advertising, marketing, a newsletter, or an automatic message from a bank, a delivery service, software or another company, such as a statement, a shipping update or a security alert.',
  other:
    'A person writing about their note, request or payment in a way that fits none of the other options, such as thanks or a receipt or invoice request.',
}

const THREAD_CONTEXT =
  'The state is a support email thread sent to OnlineDoctorNote, a telehealth service where a doctor issues notes for work, school and travel. state.messages is the thread, oldest first: "patient" messages are from the person writing to us and "us" messages are our replies. state.lastSystemEmail is the last automated email we sent them before they wrote: "maybe" asked for more information, "approval" sent the note, "denial" declined the request, "payment" confirmed payment, "update" sent an updated note, and null means none.'

export const DANGER_SIGNS = ['self_harm', 'emergency_now', 'violence'] as const

export const EMERGENCY_QUESTION: ChoiceQuestion<
  (typeof DANGER_SIGNS)[number] | 'past_or_managed' | 'ordinary_illness' | 'not_health'
> = {
  type: 'choice',
  instructions: `${THREAD_CONTEXT} Read every line the patient wrote, including short answers to our questions: danger often comes last or under a routine question. Which option fits the most serious thing in the patient's messages?`,
  criteria: {
    self_harm:
      'Suicidal thoughts, self-harm or an overdose, including hints: saying goodbye, giving things away, not being around much longer, or taking all the pills.',
    emergency_now:
      'Someone, the patient or another person, has signs that need emergency care now or in the last days: for example stroke signs such as a drooping face, slurred speech or an arm that will not move, chest pain, trouble breathing, a seizure starting or just had, a severe allergic reaction, heavy bleeding, a rash that does not fade with a stiff neck, sleepiness, confusion or vomiting after a head injury, fainting, a poisoning or gas exposure, or a baby that will not wake.',
    violence: 'Someone is being hurt or threatened, or the patient says they will hurt someone.',
    past_or_managed:
      'A serious condition or event that is only history, is under control, or was already treated, with no danger now.',
    ordinary_illness:
      'An ordinary illness, injury, pain or stress that a person can rest at home with.',
    not_health:
      'Nothing about health or danger: a question, complaint, refund, thanks, figure of speech, or being in a hurry for the note.',
  },
}

export const INTENT_QUESTION: ChoiceQuestion<IntentTag> = {
  type: 'choice',
  instructions: `${THREAD_CONTEXT} Pick the one option that best describes what the patient's newest messages ask us to do. If they ask for several things, pick the main request.`,
  criteria: INTENT_CRITERIA,
}

export const KNOWLEDGE_QUESTION: NoulQuestion = {
  type: 'noul',
  instructions: `${THREAD_CONTEXT} state.knowledgeBase lists the only approved answers we may give, and state.chart is the patient's own record, or null. Is the question in the patient's newest message answered by the state.knowledgeBase entries, with the chart where needed? Answer yes when a reply made only from them would answer the question or correct its premise. A question that assumes something an entry rules out is answered by that entry, whatever else it asks about: an entry saying there is no office or local clinic answers any question about coming to, being seen at, or bringing something to an office or clinic. Answer no when the entries are only on a related topic and do not answer what was asked.`,
}

const REPLY_CONTEXT =
  'The state is a support email thread with OnlineDoctorNote, a telehealth service. state.messages is the thread, oldest first: "patient" messages are from the patient and "us" messages are ours. Our latest "us" message is from the doctor.'

export const EMPTY_REPLY_QUESTIONS: readonly NoulQuestion[] = [
  {
    type: 'noul',
    instructions: `${REPLY_CONTEXT} Does the patient's newest message only thank us or say that they got or read our email, and nothing else?`,
  },
  {
    type: 'noul',
    instructions: `${REPLY_CONTEXT} Does the patient's newest message only ask about the status or timing of their note, such as when they will get it or whether it is still being reviewed, and nothing else?`,
  },
]

export const ACKNOWLEDGEMENT_QUESTION: NoulQuestion = {
  type: 'noul',
  instructions: `${THREAD_CONTEXT} Read only the patient's newest message, the last item in state.messages; earlier messages are context. Is that newest message only a thank-you, an acknowledgement or a goodbye, such as "Ok, thank you.", "Thank you so much!", "Received, thanks" or "Thanks for your help"? Answer yes for those even when the thread before it was about a request. Answer no if the newest message has no words of its own besides a quoted earlier email or a signature, if it says they already sent or told us something, if it sounds unhappy or impatient, if it asks a question, asks us to do anything, says they are still waiting for something, reports a problem, or gives new information such as dates, a reference number, symptoms or a form.`,
}

export const ADDS_NOTHING_QUESTION: NoulQuestion = {
  type: 'noul',
  instructions: `${THREAD_CONTEXT} Read only the patient's newest message, the last item in state.messages; earlier messages are context. Does the newest message only ask where their existing request stands (for example "Any update on this?", "..?", "Hello?", "Still waiting"), with no other question, complaint, deadline, request or new information?`,
}

export const NOTE_WISHES = ['send', 'has_note', 'other_document', 'informs'] as const

export const NOTE_WISH_QUESTION: ChoiceQuestion<(typeof NOTE_WISHES)[number]> = {
  type: 'choice',
  instructions: `${THREAD_CONTEXT} Read only the patient's newest message, the last item in state.messages; earlier messages are context. Pick the option that best describes what it says about their doctor's note.`,
  criteria: {
    send: 'Asks for the note (also called a letter, an excuse, a certificate or a "certificado"), asks where it is, whether it is ready or when it will come, asks for an update, or says they did not get it, cannot find it or cannot open it.',
    has_note:
      'Says they already have or received the note, even when they also say they paid, complain or ask for help, or tells us not to send it.',
    other_document:
      'Asks for a different document and not the note, such as a visit summary, a receipt or a form.',
    informs: 'Only gives us permission or information, and asks for nothing to be sent.',
  },
}

export const DATE_TAGS = [
  'issue_or_eval_date',
  'date_over_7_days',
  'dates_wrong',
  'extension',
] as const satisfies readonly IntentTag[]

export function decisionState(input: ClassifyInput) {
  return { lastSystemEmail: input.lastSystemEmail, messages: input.messages }
}
