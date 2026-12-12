import { generateText, Output } from 'ai'
import { z } from 'zod'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { structuredOutputModel } from '@/lib/agent/model'
import { dateOnlyFromUtcDate, formatDateOnly, instantOf, todayET } from '@/lib/dates'
import { BANNED_IN_GENERATED, BANNED_PROMISES } from './banned-promises'
import { threadText } from './extract-request'
import { knowledgeBaseText } from './knowledge-base'
import type { InboundEmail } from './types'

export const ANSWERED_THRESHOLD = 0.5
const MAX_ANSWER_LENGTH = 1200
const MAX_QUESTION_LENGTH = 300

const NUMBER =
  /\d+|\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|ninety|hundred|weeks?|months?|years?)\b/g

export type KnowledgeAnswer = { answerable: boolean; reply: string }

const answerSchema = z.object({
  answerable: z
    .boolean()
    .describe(
      "true only if the knowledge base, with the patient's chart, answers the patient's question."
    ),
  reply: z
    .string()
    .describe('The reply body, without a greeting or sign-off. Empty when answerable is false.'),
})

const clarifySchema = z.object({
  question: z.string().describe('One short question asking the patient what they need from us.'),
})

const NEVER = [
  'Never promise or suggest a refund, an approval, a change to a note, a diagnosis, medical advice, a date, a price or a timeline that the knowledge base does not state.',
  'Never mention refunds or money back, voiding a note, lockout periods, a day limit other than the 7-day rule, an updated or new note being sent, extensions or exceptions, medical advice such as urgent care, calling or contacting an employer or school, or provider licence numbers or addresses.',
].join(' ')

function answerInstructions(chart: string | null): string {
  return [
    'You write the body of a support email reply for OnlineDoctorNote, a telehealth service where a doctor issues notes for work, school and travel.',
    "Answer the patient's newest question using ONLY the facts in the knowledge base and the patient's chart below. Do not add any other fact.",
    'If they do not answer the question, set answerable to false and leave reply empty.',
    NEVER,
    'Write plain text in one or two short paragraphs, warm and direct, without a greeting or sign-off.',
    `Knowledge base:\n\n${knowledgeBaseText()}`,
    `Patient's chart: ${chart ?? 'not available; the sender is not matched to a request.'}`,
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
  chart: string | null
): Promise<KnowledgeAnswer> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: answerSchema }),
    system: answerInstructions(chart),
    temperature: 0,
    prompt: threadText(email),
  })
  return answerSchema.parse(output)
}

export async function clarifyingQuestion(email: InboundEmail): Promise<string> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: clarifySchema }),
    system: CLARIFY_INSTRUCTIONS,
    temperature: 0,
    prompt: threadText(email),
  })
  return clarifySchema.parse(output).question.trim()
}

export function refuseAnswer(reply: string, chart: string | null): string | null {
  const text = reply.trim()
  if (text === '') return 'empty reply'
  if (text.length > MAX_ANSWER_LENGTH) return 'reply too long'
  return refuseGenerated(text, `${knowledgeBaseText()}\n${chart ?? ''}`)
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

export function chartSummary(submission: EmailAgentSubmission): string {
  const submitted = formatDateOnly(todayET(instantOf(submission.createdAt)))
  const first = formatDateOnly(dateOnlyFromUtcDate(submission.firstDayOff))
  const last = formatDateOnly(dateOnlyFromUtcDate(submission.lastDayOff))
  return `Request submitted ${submitted}, status ${submission.status}, note for ${submission.notePurpose}, patient was in ${submission.state} when they made the request, note covers ${first} to ${last}.`
}
