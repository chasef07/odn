import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { INTENT_TAGS } from '@/lib/email-agent/classify'
import { SYSTEM_EMAILS } from '@/lib/email-agent/classify/questions'
import { REFUND_REASONS } from '@/lib/email-agent/extract-request'
import { TEMPLATES, type TemplateId } from '@/lib/email-agent/templates'
import { SubmissionStatus } from '@/db/types'

const SYNTHETIC_EMAIL = /^[^@\s<>]+@example\.com$/
const isoInstant = z.iso.datetime()
const isoDate = z.iso.date()
const syntheticAddress = z.string().regex(SYNTHETIC_EMAIL, 'must be an example.com address')

const fields = z.strictObject({
  reference: z.string().nullable(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  dateOfBirth: isoDate.nullable(),
  newDateOfBirth: isoDate.nullable().optional(),
  newPurpose: z.enum(['work', 'school', 'both', 'travel', 'other']).nullable().optional(),
  correctedFirstName: z.string().nullable().optional(),
  correctedLastName: z.string().nullable().optional(),
  guardianFirstName: z.string().nullable().optional(),
  guardianLastName: z.string().nullable().optional(),
  guardianDateOfBirth: isoDate.nullable().optional(),
})

export const scenarioSchema = z.strictObject({
  id: z.string().min(1),
  covers: z.string().min(1),
  mode: z.enum(['dry-run', 'live']),
  email: z.strictObject({
    gmailMessageId: z.string().min(1),
    threadId: z.string().min(1),
    from: z.string().min(1),
    subject: z.string(),
    bodyText: z.string().min(1),
    receivedAt: isoInstant,
    lastSystemEmail: z.enum(SYSTEM_EMAILS).nullable(),
  }),
  world: z.strictObject({
    now: isoInstant,
    resendFails: z.boolean(),
    submissions: z.array(
      z.strictObject({
        id: z.uuid(),
        status: z.enum(SubmissionStatus),
        email: syntheticAddress,
        firstName: z.string().min(1),
        lastName: z.string().min(1),
        dateOfBirth: isoDate,
        activeVerification: z.boolean(),
        createdAt: isoInstant,
        maybeReason: z.string().nullable(),
        maybeEmailSentAt: isoInstant.nullable(),
        firstDayOff: isoDate.optional(),
        lastDayOff: isoDate.optional(),
      })
    ),
  }),
  expected: z.strictObject({
    tag: z.enum(INTENT_TAGS).nullable(),
    toJason: z.string().min(1).nullable(),
    actions: z.array(
      z.strictObject({
        name: z.string().min(1),
        input: z.record(z.string(), z.unknown()),
        executed: z.boolean(),
      })
    ),
    replyTemplateId: z.enum(Object.keys(TEMPLATES) as [TemplateId, ...TemplateId[]]).nullable(),
    replySlotsFilled: z.record(z.string(), z.boolean()),
    extracted: fields.nullable(),
  }),
  fakeModels: z
    .strictObject({
      tag: z.enum(INTENT_TAGS).optional(),
      probability: z.number().min(0).max(1).optional(),
      emergency: z.number().min(0).max(1).optional(),
      details: z
        .strictObject({
          extensionReason: z.string().optional(),
          symptomsContinue: z.boolean().optional(),
          dayToChange: z.enum(['first', 'last', 'both']).optional(),
          firstDay: isoDate.optional(),
          lastDay: isoDate.optional(),
          refundReason: z.enum(REFUND_REASONS).optional(),
          refundDetails: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
})

export type Scenario = z.infer<typeof scenarioSchema>
export type ExpectedOutcome = Scenario['expected']
export type ExpectedAction = ExpectedOutcome['actions'][number]

function senderAddress(from: string): string {
  return (/<([^>]+)>/.exec(from)?.[1] ?? from).trim()
}

function checkSynthetic(scenario: Scenario): string | null {
  if (!SYNTHETIC_EMAIL.test(senderAddress(scenario.email.from).toLowerCase())) {
    return 'email.from must be an example.com address'
  }
  const text = `${scenario.email.subject}\n${scenario.email.bodyText}`
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(text)) return 'text contains an SSN-shaped number'
  const phones = text.match(/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/g) ?? []
  if (phones.some((p) => !/^\d{3}[-. ]555[-. ]01\d{2}$/.test(p))) {
    return 'phone numbers must be 555-01xx'
  }
  if (scenario.expected.toJason === null && scenario.expected.replyTemplateId === null) {
    return 'expected must either reply or go to Jason'
  }
  return null
}

export function parseScenarios(jsonl: string): Scenario[] {
  const scenarios: Scenario[] = []
  const ids = new Set<string>()
  jsonl.split('\n').forEach((line, index) => {
    if (line.trim() === '') return
    const where = `line ${index + 1}`
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      throw new Error(`${where}: not valid JSON`)
    }
    const parsed = scenarioSchema.safeParse(json)
    if (!parsed.success) throw new Error(`${where}: ${z.prettifyError(parsed.error)}`)
    const problem = checkSynthetic(parsed.data)
    if (problem) throw new Error(`${where} (${parsed.data.id}): ${problem}`)
    if (ids.has(parsed.data.id)) throw new Error(`${where}: duplicate id ${parsed.data.id}`)
    ids.add(parsed.data.id)
    scenarios.push(parsed.data)
  })
  if (scenarios.length === 0) throw new Error('no scenarios in the file')
  return scenarios
}

export async function readScenarios(path: string): Promise<Scenario[]> {
  const text = await readFile(path, 'utf8')
  try {
    return parseScenarios(text)
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
