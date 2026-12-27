import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { parseDateOnly, parseInstant, todayET, type DateOnly } from '@/lib/dates'
import type { InboundEmail } from './types'

export const REFUND_REASONS = [
  'no_longer_needed',
  'denied_wants_changes',
  'denied_wants_money_back',
  'duplicate_charge',
  'not_accepted',
  'other',
] as const

export type RefundReason = (typeof REFUND_REASONS)[number]

export const EMPLOYER_NEXT_STEPS = [
  'change_dates',
  'add_diagnosis',
  'other_change',
  'refund',
] as const

export const REFUND_REQUESTS = ['asks', 'insists', 'not_asking'] as const

export const DATE_CHANGES = ['correction', 'more_time'] as const

const DAYS_TO_CHANGE = ['first', 'last', 'both'] as const

export type RequestDetails = {
  extensionReason: string | null
  symptomsContinue: boolean | null
  dayToChange: (typeof DAYS_TO_CHANGE)[number] | null
  dateChange: (typeof DATE_CHANGES)[number] | null
  firstDay: DateOnly | null
  lastDay: DateOnly | null
  aboutIssueDate: boolean | null
  diagnosis: string | null
  diagnosisAuthorized: boolean | null
  authorizationQuote: string | null
  refundRequest: (typeof REFUND_REQUESTS)[number] | null
  newestAsksRefund: boolean | null
  refundForAnotherOrder: boolean | null
  refundReason: RefundReason | null
  refundDetails: string | null
  maybeAnswerSummary: string | null
  employerFeedback: string | null
  employerNextStep: (typeof EMPLOYER_NEXT_STEPS)[number] | null
  requestedChange: string | null
  formType: string | null
  details: string | null
}

export const NO_DETAILS: RequestDetails = {
  extensionReason: null,
  symptomsContinue: null,
  dayToChange: null,
  dateChange: null,
  firstDay: null,
  lastDay: null,
  aboutIssueDate: null,
  diagnosis: null,
  diagnosisAuthorized: null,
  authorizationQuote: null,
  refundRequest: null,
  newestAsksRefund: null,
  refundForAnotherOrder: null,
  refundReason: null,
  refundDetails: null,
  maybeAnswerSummary: null,
  employerFeedback: null,
  employerNextStep: null,
  requestedChange: null,
  formType: null,
  details: null,
}

const text = (description: string) => z.string().nullable().describe(description)

const requestSchema = z.object({
  extensionReason: text('Why the patient wants the note extended, in their words.'),
  symptomsContinue: z
    .boolean()
    .nullable()
    .describe(
      'true if the patient says their symptoms are continuing, describes symptoms they have now, or says they are still sick or not better. false if they say they have recovered.'
    ),
  dayToChange: z
    .enum([...DAYS_TO_CHANGE, 'none'])
    .describe(
      'Which day of the note the patient wants to change. Asking to extend the note for more days, or to cover days after it ends, is last. none if they do not say.'
    ),
  aboutIssueDate: z
    .boolean()
    .nullable()
    .describe(
      'true if the patient asks about, or asks to change, the date the note was issued or the date it says the patient was evaluated, for example the date of service, the visit date, or the day they were seen by the doctor. false if they mean the days the note excuses or covers, for example when they say the dates on the note are wrong. null if they mention no date on the note.'
    ),
  diagnosis: text('The diagnosis or condition the patient wants on the note.'),
  diagnosisAuthorized: z
    .boolean()
    .nullable()
    .describe(
      'After our privacy recommendation, true if the patient replies that they still want the diagnosis on the note and authorize it, false if they no longer want it.'
    ),
  authorizationQuote: text(
    'The exact words, copied from a patient message, in which the patient says they still want the diagnosis included.'
  ),
  maybeAnswerSummary: text(
    'When the patient answers the question the doctor asked them in our earlier message, or gives the symptoms, dates or other details the doctor asked for, a short factual summary of their answer. null when the message gives no answer, for example when it only says they got our email.'
  ),
  employerFeedback: text(
    'What the employer, school or other party said about why they did not accept the note, or what they need instead. null when the patient only says that it was not accepted.'
  ),
  employerNextStep: z
    .enum([...EMPLOYER_NEXT_STEPS, 'none'])
    .describe(
      'After the note was not accepted, what the patient now asks for: change_dates (different days on the note), add_diagnosis (the employer or school wants the condition, illness or diagnosis stated on the note), other_change (any other change to the note), refund (their money back), or none if they have not said.'
    ),
  requestedChange: text(
    'Any change to the note the patient asks for, other than dates, in one sentence.'
  ),
  formType: text('The kind of form the patient wants completed, such as an Amazon form or FMLA.'),
  details: text('Anything else the patient states that the doctor would need, in one sentence.'),
})

const daysSchema = z.object({
  firstDay: text(
    'The first day the patient wants the note to excuse, as YYYY-MM-DD, including a first day their employer or school says the note must cover. The day symptoms began is not a first day off unless they ask to be excused from it. null when they give no first day. The day the doctor saw or evaluated them is not a first day, so it is null when that is the only day they name.'
  ),
  lastDay: text(
    'The last day the patient wants the note to excuse, as YYYY-MM-DD, including a last day their employer or school says the note must cover. If they name a last day in any of their messages, use that day, even when they also give a later return date. Only when they give a return date and never a last day, the last day is the day before the return date. When they want one single day, it is both the first and the last day. The day the doctor saw or evaluated them is not a last day. null when they give no last day.'
  ),
  dateChange: z
    .enum(['none', ...DATE_CHANGES])
    .describe(
      'Why the days on the note should change. correction: the patient says the days on the note are wrong or a mistake, that they or we entered the wrong days, or that the days they were really out are different. more_time: the days on the note were right, and now the patient needs additional days, for example because they are still sick, got worse or have new symptoms. none: they do not ask to change the days, or only ask for other days without saying why.'
    ),
})

const refundSchema = z.object({
  refundRequest: z
    .enum(['none', ...REFUND_REQUESTS])
    .describe(
      'First read the last patient message. If it takes the refund back, or asks to keep the note or not to cancel or void it, the answer is not_asking, whatever earlier messages say. Otherwise go by the newest message that speaks of a refund, a cancellation or money back: asks (they ask for one, even politely, as a question, or together with a complaint), insists (they ask for one and make clear they want only that and no help with the note, such as "just give me my money back" or "I do not want another note", or they ask again after we offered to help with the note), not_asking (they say they are not asking for one or no longer want one, or want one only if we cannot give them the note), none (no patient message speaks of one). Asking to cancel, even just "please cancel", is asks. A dispute or chargeback with their bank is not asks unless they also ask us for the money. A question about a fee or our rules is none. A refund in our messages is not the patient asking.'
    ),
  newestAsksRefund: z
    .boolean()
    .describe(
      'true if the last patient message itself asks us for a refund, a cancellation (even just "please cancel") or money back, picks the refund when we offered a choice, or says we charged them twice, even without asking for money back. false if only an earlier message asked.'
    ),
  refundForAnotherOrder: z
    .boolean()
    .describe(
      'true only if the last patient message says it wants a refund of another, second or older order, of this order too, or of more than one order. false if it speaks of one refund without saying it is another one, or asks when a refund will arrive.'
    ),
  refundReason: z
    .enum(['none', ...REFUND_REASONS])
    .describe(
      'Why the patient wants the refund, from any of their messages: not_accepted (their employer or school did not accept or rejected the note), duplicate_charge (they say we charged them twice, even if they do not ask for a refund; not when they bought two notes, or only say they sent the request twice), denied_wants_changes (we denied the request and they want something changed), denied_wants_money_back (we denied the request and they want their money back), no_longer_needed (they do not need the note any more, or their employer or school says no note is needed), other (any other reason, such as the note took too long, they had to work anyway, or it covers too few days), or none (they ask for a refund and give no reason, or ask for none and were not charged twice).'
    ),
  refundDetails: text(
    'The reason the patient gives for wanting the refund, in one sentence. null when they give no reason. Never only that they want a refund.'
  ),
})

type RawDetails = z.infer<typeof requestSchema> &
  z.infer<typeof daysSchema> &
  z.infer<typeof refundSchema>

const INSTRUCTIONS = [
  'You read a support email thread between a patient and OnlineDoctorNote, a telehealth service that issues doctor notes. Messages marked PATIENT are from the patient; messages marked US are our replies. Earlier messages come first.',
  'Fill in only what the patient states in their own messages. Use our messages only to understand what the patient is answering. Leave a field null when no patient message gives it. Never guess.',
  'Dates: write every date as YYYY-MM-DD. Resolve a named day such as "tomorrow" or "Friday" against today, given below. Never count a date from a number of days, such as "two more days"; leave it null.',
].join(' ')

export async function extractRequestDetails(
  email: InboundEmail,
  only?: 'refund'
): Promise<RequestDetails> {
  const request = {
    model: structuredOutputModel(),
    system: `${INSTRUCTIONS} Today in New York is ${receivedDay(email)}.`,
    temperature: 0,
    prompt: threadText(email),
  }
  const readRefund = () =>
    generateText({ ...request, output: Output.object({ schema: refundSchema }) })
  if (only === 'refund') return { ...NO_DETAILS, ...refundDetailsOf((await readRefund()).output) }
  const [details, days, refund] = await Promise.all([
    generateText({ ...request, output: Output.object({ schema: requestSchema }) }),
    generateText({ ...request, output: Output.object({ schema: daysSchema }) }),
    readRefund(),
  ])
  return validateRequestDetails({ ...details.output, ...days.output, ...refund.output }, email)
}

function refundDetailsOf(raw: z.infer<typeof refundSchema>) {
  return {
    refundRequest: oneOf(REFUND_REQUESTS, raw.refundRequest),
    newestAsksRefund: raw.newestAsksRefund,
    refundForAnotherOrder: raw.refundForAnotherOrder,
    refundReason: oneOf(REFUND_REASONS, raw.refundReason),
    refundDetails: nonEmpty(raw.refundDetails),
  }
}

export function validateRequestDetails(raw: RawDetails, email: InboundEmail): RequestDetails {
  return {
    extensionReason: nonEmpty(raw.extensionReason),
    symptomsContinue: raw.symptomsContinue,
    dayToChange: oneOf(DAYS_TO_CHANGE, raw.dayToChange),
    dateChange: oneOf(DATE_CHANGES, raw.dateChange),
    firstDay: day(raw.firstDay),
    lastDay: day(raw.lastDay),
    aboutIssueDate: raw.aboutIssueDate,
    diagnosis: nonEmpty(raw.diagnosis),
    diagnosisAuthorized: raw.diagnosisAuthorized,
    authorizationQuote: patientWrote(raw.authorizationQuote, email),
    ...refundDetailsOf(raw),
    maybeAnswerSummary: nonEmpty(raw.maybeAnswerSummary),
    employerFeedback: nonEmpty(raw.employerFeedback),
    employerNextStep: oneOf(EMPLOYER_NEXT_STEPS, raw.employerNextStep),
    requestedChange: nonEmpty(raw.requestedChange),
    formType: nonEmpty(raw.formType),
    details: nonEmpty(raw.details),
  }
}

export function threadText(email: InboundEmail): string {
  const earlier = (email.history ?? []).map(
    (message) => `${message.from === 'patient' ? 'PATIENT' : 'US'}:\n${message.text}`
  )
  return [...earlier, `PATIENT:\nSubject: ${email.subject}\n\n${email.bodyText}`].join(
    '\n\n---\n\n'
  )
}

function receivedDay(email: InboundEmail): DateOnly {
  const received = parseInstant(email.receivedAt)
  if (!received) throw new Error(`receivedAt is not a time: ${email.receivedAt}`)
  return todayET(received)
}

function patientWrote(value: string | null, email: InboundEmail): string | null {
  const quote = nonEmpty(value)
  if (quote === null) return null
  const patient = [
    ...(email.history ?? []).filter((m) => m.from === 'patient').map((m) => m.text),
    email.bodyText,
  ]
  return patient.some((message) => squash(message).includes(squash(quote))) ? quote : null
}

export function squash(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

function day(value: string | null): DateOnly | null {
  return value === null ? null : parseDateOnly(value.trim())
}

const NO_VALUE = new Set(['', 'none', 'no', 'null', 'n/a'])

function nonEmpty(value: string | null): string | null {
  const trimmed = value?.trim() ?? ''
  return NO_VALUE.has(trimmed.toLowerCase()) ? null : trimmed
}

function oneOf<T extends string>(allowed: readonly T[], value: string): T | null {
  return allowed.find((option) => option === value) ?? null
}
