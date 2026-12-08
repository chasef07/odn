import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { parseDateOnly, type DateOnly } from '@/lib/dates'
import { REISSUE_PURPOSES, type ReissuePurpose } from './actions/reissue-note'
import { patientText } from './extract'
import type { InboundEmail } from './types'

export type CorrectionExtraction = {
  newDateOfBirth: DateOnly | null
  newPurpose: ReissuePurpose | 'other' | null
  correctedFirstName: string | null
  correctedLastName: string | null
  guardianFirstName: string | null
  guardianLastName: string | null
  guardianDateOfBirth: DateOnly | null
}

const correctionSchema = z.object({
  newDateOfBirth: z
    .string()
    .nullable()
    .describe(
      "The patient's corrected date of birth as YYYY-MM-DD: the one they say is right, not the wrong one on the note."
    ),
  newPurpose: z
    .enum([...REISSUE_PURPOSES, 'other'])
    .nullable()
    .describe(
      'What the patient wants the note to be for now: work, school, both (work and school), travel, or other for anything else such as court or insurance.'
    ),
  correctedFirstName: z
    .string()
    .nullable()
    .describe("The patient's first name spelled the way they say is correct."),
  correctedLastName: z
    .string()
    .nullable()
    .describe("The patient's last name spelled the way they say is correct."),
  guardianFirstName: z
    .string()
    .nullable()
    .describe("The parent or guardian's first name, only if the patient gives it."),
  guardianLastName: z
    .string()
    .nullable()
    .describe("The parent or guardian's last name, only if the patient gives it."),
  guardianDateOfBirth: z
    .string()
    .nullable()
    .describe("The parent or guardian's date of birth as YYYY-MM-DD, only if given."),
})

export type RawCorrection = z.infer<typeof correctionSchema>

const INSTRUCTIONS = [
  'You read the patient side of a support email thread sent to OnlineDoctorNote, a telehealth service that issues doctor notes. Earlier messages come first and the newest message is last.',
  'The patient wants a detail on their issued note corrected: their date of birth, the purpose of the note, or the spelling of their name. A minor may also give a parent or guardian.',
  'Fill in only what the patient states. When they give a value more than once, use the newest. Leave a field null when no message contains it. Never guess.',
  'Dates: always write YYYY-MM-DD, converting from however the message writes them, such as 03/03/2013 (month/day/year) or October 10, 1990.',
].join(' ')

export async function extractCorrection(email: InboundEmail): Promise<CorrectionExtraction> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: correctionSchema }),
    system: INSTRUCTIONS,
    temperature: 0,
    prompt: patientText(email),
  })
  return validateCorrection(output)
}

export function validateCorrection(raw: RawCorrection): CorrectionExtraction {
  return {
    newDateOfBirth: day(raw.newDateOfBirth),
    newPurpose: raw.newPurpose,
    correctedFirstName: nonEmpty(raw.correctedFirstName),
    correctedLastName: nonEmpty(raw.correctedLastName),
    guardianFirstName: nonEmpty(raw.guardianFirstName),
    guardianLastName: nonEmpty(raw.guardianLastName),
    guardianDateOfBirth: day(raw.guardianDateOfBirth),
  }
}

function day(value: string | null): DateOnly | null {
  return value === null ? null : parseDateOnly(value.trim())
}

function nonEmpty(value: string | null): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}
