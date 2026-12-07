import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { parseDateOnly, type DateOnly } from '@/lib/dates'
import type { InboundEmail } from './types'

export type NoteStatusExtraction = {
  reference: string | null
  firstName: string | null
  lastName: string | null
  dateOfBirth: DateOnly | null
}

const noteStatusSchema = z.object({
  reference: z
    .string()
    .nullable()
    .describe(
      'The 8-character submission reference, such as 914645E0 from "#914645E0", exactly as written. Null if the email has none.'
    ),
  firstName: z.string().nullable().describe("The patient's first name if the email gives it."),
  lastName: z.string().nullable().describe("The patient's last name if the email gives it."),
  dateOfBirth: z
    .string()
    .nullable()
    .describe("The patient's date of birth as YYYY-MM-DD if the email gives it."),
})

const INSTRUCTIONS = [
  'You read one support email sent to OnlineDoctorNote, a telehealth service that issues doctor notes.',
  'Fill in only what the email itself states. Leave a field null when the email does not contain it. Never guess.',
  'reference: patients often put their 8-character request reference only in the subject line, with or without a "#", such as "Order A3B4C5D6 status" or "Missing note #E3F4A5B6". Check the subject as well as the body.',
  'dateOfBirth: always write it as YYYY-MM-DD, converting from however the email writes it, such as 03/03/2013 (month/day/year) or October 10, 1990.',
].join(' ')

const REFERENCE_PATTERN = /^[0-9A-F]{8}$/

export async function extractNoteStatus(email: InboundEmail): Promise<NoteStatusExtraction> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: noteStatusSchema }),
    system: INSTRUCTIONS,
    temperature: 0,
    prompt: `Subject: ${email.subject}\n\n${email.bodyText}`,
  })
  return validateExtraction(output, email)
}

export function validateExtraction(
  raw: z.infer<typeof noteStatusSchema>,
  email: InboundEmail
): NoteStatusExtraction {
  return {
    reference: validReference(raw.reference, email),
    firstName: nonEmpty(raw.firstName),
    lastName: nonEmpty(raw.lastName),
    dateOfBirth: raw.dateOfBirth === null ? null : parseDateOnly(raw.dateOfBirth.trim()),
  }
}

function validReference(value: string | null, email: InboundEmail): string | null {
  if (value === null) return null
  const reference = value.trim().replace(/^#/, '').toUpperCase()
  if (!REFERENCE_PATTERN.test(reference)) return null
  const written = `${email.subject}\n${email.bodyText}`.toUpperCase()
  return written.includes(reference) ? reference : null
}

function nonEmpty(value: string | null): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}
