import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { FAQ_ENTRIES, type FaqEntry } from '@/lib/faq'
import { patientText } from './extract'
import type { InboundEmail } from './types'

export type FaqDraft = { answer: string; faqIds: string[] }

export type FaqGrounding = { ok: true; entries: FaqEntry[] } | { ok: false; problem: string }

const PRICE = /\$\s*\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s*(?:dollars?|usd)\b|\bfree\b/gi
const NUMBER = /\b\d+(?:[.:/-]\d+)*(?:\s*(?:am|pm))?\b/gi
const DATE_WORDS =
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tonight|tomorrow|yesterday|weekend)\b/gi
const NUMBER_WORDS: Record<string, string> = {
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
  thirty: '30',
  hundred: '100',
}
const NUMBER_WORD = new RegExp(`\\b(?:${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi')
const PROMISES = [
  /\bguarantee\w*/i,
  /\brefund\w*/i,
  /\bmoney[\s-]back\b/i,
  /\bpromise\w*/i,
  /\bensure\w*/i,
  /\bassure\w*/i,
  /\bdefinitely\b/i,
  /\bcertainly\b/i,
  /\balways\b/i,
  /\bapprove\w*/i,
  /\baccept\w*/i,
]

export function checkFaqGrounding(draft: FaqDraft): FaqGrounding {
  if (draft.faqIds.length === 0) return { ok: false, problem: 'no faq cited' }
  const entries: FaqEntry[] = []
  for (const id of draft.faqIds) {
    const entry = FAQ_ENTRIES.find((candidate) => candidate.id === id)
    if (!entry) return { ok: false, problem: `unknown faq id ${id}` }
    entries.push(entry)
  }

  const cited = entries.map((entry) => `${entry.question}\n${entry.answer}`).join('\n')
  const citedPrices = new Set(matches(cited, PRICE).map(normalizePrice))
  const price = matches(draft.answer, PRICE).find((p) => !citedPrices.has(normalizePrice(p)))
  if (price !== undefined) return { ok: false, problem: `price "${price}" is not in the cited faq` }

  const answerWithoutPrices = draft.answer.replace(PRICE, ' ')
  const citedNumbers = new Set(matches(cited, NUMBER).map(normalizeToken))
  const citedWords = new Set(matches(cited, DATE_WORDS).map(normalizeToken))
  const date =
    matches(answerWithoutPrices, NUMBER).find((n) => !citedNumbers.has(normalizeToken(n))) ??
    matches(draft.answer, NUMBER_WORD).find(
      (w) => !citedNumbers.has(NUMBER_WORDS[w.toLowerCase()])
    ) ??
    matches(draft.answer, DATE_WORDS).find((w) => !citedWords.has(normalizeToken(w)))
  if (date !== undefined) return { ok: false, problem: `date "${date}" is not in the cited faq` }

  const promise = PROMISES.find((pattern) => pattern.test(draft.answer) && !pattern.test(cited))
  if (promise !== undefined) {
    const word = promise.exec(draft.answer)?.[0] ?? promise.source
    return { ok: false, problem: `promise "${word}" is not in the cited faq` }
  }

  return { ok: true, entries }
}

function matches(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[0])
}

function normalizePrice(price: string): string {
  if (/free/i.test(price)) return 'free'
  return Number(price.replace(/[^\d.]/g, '')).toFixed(2)
}

function normalizeToken(token: string): string {
  return token.toLowerCase().replace(/\s+/g, '')
}

const faqAnswerSchema = z.object({
  faqIds: z
    .array(z.string())
    .describe(
      'The ids of the FAQ entries the answer uses. Empty when no entry answers the question.'
    ),
  answer: z
    .string()
    .describe(
      'The answer to the patient, without a greeting or sign-off. Empty when no entry answers the question.'
    ),
})

function instructions(): string {
  const entries = FAQ_ENTRIES.map(
    (entry) => `id: ${entry.id}\nQ: ${entry.question}\nA: ${entry.answer}`
  ).join('\n\n')
  return [
    'You answer a support email sent to OnlineDoctorNote, a telehealth service that issues doctor notes.',
    'Answer only from the approved FAQ entries below. Use their facts and wording, and put the id of every entry you used in faqIds.',
    'Never state a price, number, date, time or promise that the entries you cite do not contain.',
    'If no entry answers the question, return an empty faqIds list and an empty answer.',
    'Write one or two short, friendly paragraphs. Do not add a greeting or a sign-off.',
    `Approved FAQ entries:\n\n${entries}`,
  ].join('\n')
}

export async function writeFaqAnswer(email: InboundEmail): Promise<FaqDraft> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: faqAnswerSchema }),
    system: instructions(),
    temperature: 0,
    prompt: patientText(email),
  })
  return { answer: output.answer.trim(), faqIds: output.faqIds }
}
