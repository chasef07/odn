import { generateText, Output } from 'ai'
import { z } from 'zod'
import { structuredOutputModel } from '@/lib/agent/model'
import { patientText } from './extract'
import type { InboundEmail } from './types'

export const FOLLOW_UPS = ['refund', 'change'] as const

export type FollowUp = (typeof FOLLOW_UPS)[number]

export type ReplyDetails = {
  followUp: FollowUp | null
}

const replyDetailsSchema = z.object({
  followUp: z
    .enum([...FOLLOW_UPS, 'none'])
    .describe(
      'A second request in the newest message, on top of its main question. refund if the patient asks for their money back, a refund or a cancellation. change if they ask us to change the excused days, the name, the date of birth, the purpose or the diagnosis on their note. none otherwise: asking about or asking to change the issue date, the evaluation date, the date of service, or the day the doctor saw them, or asking about work limits, light duty, restrictions, no restrictions or working from home, is the main question and never a change.'
    ),
})

const INSTRUCTIONS = [
  'You read the patient side of a support email thread sent to OnlineDoctorNote, a telehealth service that issues doctor notes. Earlier messages come first and the newest message is last.',
  'Fill in only what the patient states. Never guess.',
].join(' ')

export async function extractReplyDetails(email: InboundEmail): Promise<ReplyDetails> {
  const { output } = await generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: replyDetailsSchema }),
    system: INSTRUCTIONS,
    temperature: 0,
    prompt: patientText(email),
  })
  return validateReplyDetails(output)
}

export function validateReplyDetails(raw: z.infer<typeof replyDetailsSchema>): ReplyDetails {
  return {
    followUp: raw.followUp === 'none' ? null : raw.followUp,
  }
}
