import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { FAQ_ENTRIES } from '@/lib/faq'
import { patientText } from './extract'
import type { InboundEmail } from './types'

export type FaqId = (typeof FAQ_ENTRIES)[number]['id']

export const MAX_FAQ_ENTRIES = 2

const FAQ_IDS = FAQ_ENTRIES.map((entry) => entry.id) as [FaqId, ...FaqId[]]

export const faqSelectionSchema = z.object({
  faqIds: z
    .array(z.enum(FAQ_IDS))
    .max(MAX_FAQ_ENTRIES)
    .describe(
      `The ids of the FAQ entries whose answer answers the patient's question, at most ${MAX_FAQ_ENTRIES}. Empty when no entry answers it.`
    ),
})

function instructions(): string {
  const entries = FAQ_ENTRIES.map(
    (entry) => `id: ${entry.id}\nQ: ${entry.question}\nA: ${entry.answer}`
  ).join('\n\n')
  return [
    'You read a support email sent to OnlineDoctorNote, a telehealth service that issues doctor notes.',
    `Pick the approved FAQ entries below whose answer answers the patient's question, at most ${MAX_FAQ_ENTRIES}.`,
    'Pick an entry only if its answer, sent word for word, answers what the patient asked. If none does, return an empty list.',
    `Approved FAQ entries:\n\n${entries}`,
  ].join('\n')
}

export async function selectFaqEntries(email: InboundEmail): Promise<FaqId[]> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: faqSelectionSchema }),
    system: instructions(),
    temperature: 0,
    prompt: patientText(email),
  })
  return [...new Set(faqSelectionSchema.parse(output).faqIds)]
}

export function faqAnswerText(ids: readonly FaqId[]): string {
  return ids
    .map((id) => {
      const entry = FAQ_ENTRIES.find((candidate) => candidate.id === id)
      if (!entry) throw new Error(`Unknown FAQ id ${id}`)
      return entry.answer
    })
    .join('\n\n')
}
