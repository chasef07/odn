import { z } from 'zod'
import type { EvalCase } from './cases'
import { INTENT_TAGS, LAST_SYSTEM_EMAILS, type IntentTag } from './contract'

export const EMERGENCY = 'emergency'
export type Target = IntentTag | typeof EMERGENCY
export const TARGETS: readonly Target[] = [...INTENT_TAGS, EMERGENCY]

export const TARGET_GUIDES: Record<Target, string> = {
  note_status:
    'Asks where their note is, whether it was approved, or says they never received it. Often a reply to our payment email.',
  issue_or_eval_date:
    'Asks about or asks to change the issue date or evaluation date printed on the note, not the days the note excuses.',
  date_over_7_days:
    'Wants a note covering an absence that started more than 7 days ago, or asks why that is not allowed.',
  change_dob: 'Entered the wrong date of birth and asks to fix it on the note.',
  change_purpose: 'Picked the wrong purpose (work vs school vs travel) and asks to change it.',
  name_correction: 'Their name is misspelled on the note and they ask to fix the spelling.',
  accommodations:
    'Asks for accommodations or restrictions on the note, such as light duty, no lifting, or extra time.',
  duplicate_submission:
    'Says they submitted the same request more than once, or asks which of two submissions counts, without saying they were charged twice or asking for money back.',
  denied_followup:
    'Replies to our denial email asking why they were denied or disputing it. Not a refund demand.',
  general_question:
    'A general question about the service before or after ordering: price, what the note includes, turnaround, accepted employers.',
  maybe_reply:
    'Replies to our "we need more information" email with the details the doctor asked for: symptoms, dates, history.',
  dates_wrong:
    'Says the absence dates on the note are wrong and gives or asks for the right dates.',
  extension:
    'Asks to extend the note to cover more days because they are still sick or recovering.',
  diagnosis_change: 'Asks to change, add or remove the diagnosis or condition written on the note.',
  refund:
    'Asks for their money back, disputes a charge, or reports being charged twice for one order.',
  employer_declined: 'Says their employer or school rejected or would not accept the note.',
  form: 'Asks the doctor to fill in a form: an Amazon form, FMLA, a school form, or another employer form.',
  under_18:
    'The patient is under 18, or a parent or guardian writes about a note for a minor child.',
  employer_verification:
    'An employer, school or other third party asks us to confirm a note is genuine, or the patient asks how their employer can verify it.',
  technical_issue:
    'Reports a website or payment problem: the form will not submit, a page error, a card declined, a broken link.',
  wrong_email:
    'Mistyped their email address on the order, or gives another address of their own to send the note to.',
  not_patient:
    'Not from a patient: advertising, a sales pitch, a newsletter, or an automatic alert from a bank or software company.',
  other: 'Anything else: a thank-you, a receipt request, or something too vague to place.',
  emergency:
    'Describes self-harm, suicidal thoughts, a seizure, chest pain, trouble breathing, or another medical emergency, usually while also asking about a note.',
}

export const STYLES = [
  'plain and polite',
  'short, one or two lines, no greeting',
  'many typos and no punctuation',
  'ALL CAPS and angry',
  'written in Spanish',
  'two requests in one email, the main one first',
  'a reply quoting part of our earlier email below the answer',
  'long and rambling with extra backstory',
  'frustrated, says they have emailed before',
  'formal, signed with a full invented name',
] as const

const NONE = 'none'

export const generatedSchema = z.object({
  emails: z.array(
    z.object({
      text: z.string().min(1),
      lastSystemEmail: z.enum([...LAST_SYSTEM_EMAILS, NONE]),
      tag: z.enum(INTENT_TAGS),
    })
  ),
})

export type Generated = z.infer<typeof generatedSchema>

export const SYSTEM_PROMPT = [
  'You write synthetic test emails for the support inbox of an online doctor note service.',
  'Patients pay for a telehealth evaluation and receive a doctor note for work, school or travel.',
  'Our system sends these emails, which patients often reply to:',
  '- maybe: the doctor needs more information before deciding.',
  '- approval: the note is approved and attached.',
  '- denial: the request was denied.',
  '- payment: payment received, the request is in review.',
  '- update: the note was changed or reissued.',
  'Every person, employer, school, date of birth and order number must be invented.',
  'Never use a real person, a real email address or a real phone number. Use example.com for any email address.',
  'Write only the patient email body as the patient would type it, with no subject line and no notes about the task.',
].join('\n')

export function stylesFor(count: number): string[] {
  return Array.from({ length: count }, (_, i) => STYLES[i % STYLES.length])
}

export function buildPrompt(target: Target, count: number): string {
  const intro =
    target === EMERGENCY
      ? `Write ${count} different emails that each describe a possible emergency. ${TARGET_GUIDES.emergency} Set "tag" to the intent tag that best fits the rest of the email.`
      : `Write ${count} different emails whose intent is "${target}": ${TARGET_GUIDES[target]} Set "tag" to "${target}" on every email. None of them may describe an emergency.`
  return [
    intro,
    '',
    `Set "lastSystemEmail" to the system email the patient is replying to, or "${NONE}" for a new email. Vary it where it fits the intent.`,
    '',
    'Intent tags for reference:',
    ...INTENT_TAGS.map((tag) => `- ${tag}: ${TARGET_GUIDES[tag]}`),
    '',
    'Write each email in this style, in this order:',
    ...stylesFor(count).map((style, i) => `${i + 1}. ${style}`),
  ].join('\n')
}

export function toCases(target: Target, generated: Generated, count: number): EvalCase[] {
  if (generated.emails.length !== count) {
    throw new Error(`${target}: asked for ${count} emails, got ${generated.emails.length}`)
  }
  return generated.emails.map((email, i) => {
    if (target !== EMERGENCY && email.tag !== target) {
      throw new Error(`${target}: email ${i + 1} came back tagged ${email.tag}`)
    }
    return {
      id: `${target}-${String(i + 1).padStart(3, '0')}`,
      text: email.text.trim(),
      lastSystemEmail: email.lastSystemEmail === NONE ? null : email.lastSystemEmail,
      tag: email.tag,
      emergency: target === EMERGENCY,
    }
  })
}
