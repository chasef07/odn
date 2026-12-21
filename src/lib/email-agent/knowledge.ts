import { generateText, Output } from 'ai'
import { z } from 'zod'
import type { PatientSnapshot } from '@/db/patient-snapshot'
import { structuredOutputModel } from '@/lib/agent/model'
import { dateOnlyFromUtcDate, formatDateOnly, instantOf, todayET } from '@/lib/dates'
import { BANNED_IN_GENERATED, BANNED_PROMISES } from './banned-promises'
import { threadText } from './extract-request'
import { KNOWLEDGE_BASE, knowledgeBaseText, type KnowledgeEntry } from './knowledge-base'
import { LANGUAGES } from './templates'
import type { InboundEmail } from './types'

export const ANSWERED_THRESHOLD = 0.5
const MAX_ANSWER_LENGTH = 1200
const MAX_QUESTION_LENGTH = 300

const NUMBER =
  /\d+|\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|ninety|hundred|weeks?|months?|years?)\b/g

const language = z.enum(LANGUAGES).describe('es when the patient writes in Spanish, otherwise en.')

const answerSchema = z.object({
  answerable: z
    .boolean()
    .describe(
      "true only if knowledge base entries directly answer the patient's question, or correct its premise."
    ),
  entryIds: z
    .array(z.string())
    .describe('The ids of the entries the reply uses. Only entries that answer the question.'),
  language,
  reply: z
    .string()
    .describe('The reply body, without a greeting or sign-off. Empty when answerable is false.'),
})

export type KnowledgeAnswer = z.infer<typeof answerSchema>

const clarifySchema = z.object({
  question: z.string().describe('One short question asking the patient what they need from us.'),
  language,
})

export type ClarifyingQuestion = z.infer<typeof clarifySchema>

const NEVER = [
  'Never promise or suggest a refund, an approval, a change to a note, a diagnosis, medical advice, a date, a price or a timeline that the knowledge base does not state.',
  'Never mention refunds or money back, voiding a note, lockout periods, a day limit other than the 7-day rule, an updated or new note being sent, extensions or exceptions, medical advice such as urgent care, calling or contacting an employer or school, or provider licence numbers or addresses.',
  'Never say whether a request is approved, denied, under review, with the doctor, refunded or sent: our system writes every status message.',
  'Write in the language the patient writes in, English or Spanish.',
].join(' ')

export function answerInstructions(
  chart: string | null,
  entries: readonly KnowledgeEntry[]
): string {
  return [
    'You write the body of a support email reply for OnlineDoctorNote, a telehealth service where a doctor issues notes for work, school and travel.',
    "Answer only the patient's newest question, using ONLY the knowledge base entries that directly answer it and the patient's chart below. Do not add any other fact, and do not bring up topics from entries that do not answer the question.",
    "When an entry speaks of the patient's state, name that state from the patient's chart, for example: licensed in Texas.",
    'List the ids of the entries you used in entryIds. If no entry answers the question, set answerable to false, leave entryIds and reply empty.',
    NEVER,
    'Write plain text in one or two short paragraphs, warm and direct, without a greeting or sign-off.',
    `Knowledge base:\n\n${knowledgeBaseText(entries)}`,
    `Patient's chart: ${chart ?? 'no request on record for this email address.'}`,
  ].join('\n\n')
}

const CLARIFY_INSTRUCTIONS = [
  'You write one short clarifying question for OnlineDoctorNote, a telehealth service where a doctor issues notes for work, school and travel.',
  "We could not tell what the patient's newest message asks us to do. Write ONE short, polite question asking what they need, so we can route it. Use at most two sentences and exactly one question mark.",
  'Do not answer anything, explain any policy or promise anything.',
  NEVER,
].join(' ')

export async function answerFromKnowledge(
  email: InboundEmail,
  chart: string | null,
  entries: readonly KnowledgeEntry[] = KNOWLEDGE_BASE
): Promise<KnowledgeAnswer> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: answerSchema }),
    system: answerInstructions(chart, entries),
    temperature: 0,
    prompt: threadText(email),
  })
  return answerSchema.parse(output)
}

export async function clarifyingQuestion(email: InboundEmail): Promise<ClarifyingQuestion> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: clarifySchema }),
    system: CLARIFY_INSTRUCTIONS,
    temperature: 0,
    prompt: threadText(email),
  })
  const parsed = clarifySchema.parse(output)
  return { ...parsed, question: parsed.question.trim() }
}

export function chosenEntries(
  entryIds: readonly string[],
  entries: readonly KnowledgeEntry[] = KNOWLEDGE_BASE
): KnowledgeEntry[] | null {
  const chosen = entryIds.map((id) => entries.find((entry) => entry.id === id))
  if (chosen.length === 0 || chosen.some((entry) => entry === undefined)) return null
  return chosen.filter((entry) => entry !== undefined)
}

export function refuseAnswer(
  reply: string,
  chart: string | null,
  entries: readonly KnowledgeEntry[] = KNOWLEDGE_BASE
): string | null {
  const text = reply.trim()
  if (text === '') return 'empty reply'
  if (text.length > MAX_ANSWER_LENGTH) return 'reply too long'
  return refuseGenerated(text, `${knowledgeBaseText(entries)}\n${chart ?? ''}`)
}

export function refuseQuestion(question: string, email: InboundEmail): string | null {
  const text = question.trim()
  if (text.length > MAX_QUESTION_LENGTH) return 'question too long'
  if (text.split('?').length !== 2) return 'not exactly one question'
  return refuseGenerated(text, threadText(email))
}

function refuseGenerated(text: string, sources: string): string | null {
  if (BANNED_PROMISES.some((phrase) => phrase.test(text))) return 'banned promise'
  const forbidden = BANNED_IN_GENERATED.find((phrase) => phrase.test(text))
  if (forbidden !== undefined) return `forbidden phrase ${forbidden.source}`
  const numbers = (value: string) => value.toLowerCase().match(NUMBER) ?? []
  const sourced = new Set(numbers(sources))
  const unsourced = numbers(text).find((number) => !sourced.has(number))
  if (unsourced !== undefined) return `number ${unsourced} is not in the sources`
  return null
}

export function chartSummary(snapshot: PatientSnapshot): string | null {
  if (snapshot.orders.length === 0) return null
  return snapshot.orders
    .map((order) => {
      const submitted = formatDateOnly(todayET(instantOf(order.createdAt)))
      const first = formatDateOnly(dateOnlyFromUtcDate(order.firstDayOff))
      const last = formatDateOnly(dateOnlyFromUtcDate(order.lastDayOff))
      return `Request submitted ${submitted}, note for ${order.notePurpose}, patient was in ${order.state} when they made the request, note covers ${first} to ${last}.`
    })
    .join('\n')
}
