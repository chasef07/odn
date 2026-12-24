import { z } from 'zod'
import { parseInstant } from '@/lib/dates'

const PRINTABLE_ID = /^[\x21-\x7e]{1,255}$/
const E164_PHONE = /^\+[1-9]\d{1,14}$/

const EARLIEST_YEAR = 2000
const LATEST_YEAR = 9998

function isStorableInstant(at: Date | null): at is Date {
  if (!at) return false
  const year = at.getUTCFullYear()
  return year >= EARLIEST_YEAR && year <= LATEST_YEAR
}

const instant = z.iso
  .datetime({ offset: true, abort: true })
  .transform((value): Date | null => parseInstant(value))
  .refine(isStorableInstant, { abort: true })

const storableText = z
  .string()
  .transform((text) => text.toWellFormed().replaceAll('\u0000', '').trim())

export const transcriptSchema = z
  .array(z.object({ speaker: z.enum(['agent', 'caller']), text: storableText, at: instant }))
  .transform((turns) => turns.filter((turn) => turn.text !== ''))

export type Transcript = z.infer<typeof transcriptSchema>

export const finishedCallSchema = z
  .object({
    sessionId: z.string().regex(PRINTABLE_ID),
    callerPhone: z.string().regex(E164_PHONE).nullable(),
    startedAt: instant,
    endedAt: instant,
    transcript: transcriptSchema,
  })
  .refine((call) => call.endedAt >= call.startedAt, { path: ['endedAt'] })

export type FinishedCall = z.infer<typeof finishedCallSchema>
