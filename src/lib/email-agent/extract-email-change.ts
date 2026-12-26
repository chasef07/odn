import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { patientText } from './extract'
import type { InboundEmail } from './types'

export type EmailChange = {
  correctEmail: string | null
  wrongEmail: string | null
}

const emailChangeSchema = z.object({
  correctEmail: z
    .string()
    .nullable()
    .describe(
      "The patient's own email address that they say is right or want their note sent to. When they say the address they are writing from is the right one, that address. Their own address at work or school counts. Never another person's or a company's address. Null if they give none."
    ),
  wrongEmail: z
    .string()
    .nullable()
    .describe(
      'The mistyped or old email address they say is on their order. Null if they do not write it.'
    ),
})

const INSTRUCTIONS = [
  'You read the patient side of a support email thread sent to OnlineDoctorNote, a telehealth service that emails doctor notes. Earlier messages come first and the newest message is last.',
  'The patient may have ordered with a wrong email address. Copy addresses exactly as written. Never guess, complete or correct one.',
].join(' ')

export const EMAIL_ADDRESS = /[^\s<>()[\]:;,"']+@[^\s<>()[\]:;,"']+\.[a-z]{2,}/gi

export async function extractEmailChange(email: InboundEmail): Promise<EmailChange> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: emailChangeSchema }),
    system: INSTRUCTIONS,
    temperature: 0,
    prompt: `The patient writes from: ${email.from}\n\n---\n\n${patientText(email)}`,
  })
  return validateEmailChange(output, email)
}

export function validateEmailChange(
  raw: z.infer<typeof emailChangeSchema>,
  email: InboundEmail
): EmailChange {
  const written = addressesIn(`${email.from}\n${patientText(email)}`)
  const known = (value: string | null) => {
    const address = value?.trim().toLowerCase() ?? ''
    return written.includes(address) ? address : null
  }
  return { correctEmail: known(raw.correctEmail), wrongEmail: known(raw.wrongEmail) }
}

export function addressesIn(text: string): string[] {
  return (text.match(EMAIL_ADDRESS) ?? []).map((found) => found.toLowerCase())
}
