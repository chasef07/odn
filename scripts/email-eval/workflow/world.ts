import { KNOWLEDGE_BASE } from '@/lib/email-agent/knowledge-base'
import type { CorrectionSubmission } from '@/lib/email-agent/workflows/reissue'
import {
  parseDateOnly,
  parseInstant,
  todayET,
  utcDateFromDateOnly,
  type DateOnly,
  type Instant,
} from '@/lib/dates'
import { INTENT_TAGS, type IntentTag, type IntentVerdict } from '@/lib/email-agent/classify'
import { NO_DETAILS } from '@/lib/email-agent/extract-request'
import type { SubmissionQuery, WorkflowDeps } from '@/lib/email-agent/pipeline'
import type { Scenario } from './scenarios'

export const FAKE_PROBABILITY = 0.95
export const FAKE_EMERGENCY_YES = 0.9
export const FAKE_EMERGENCY_NO = 0.01

export type ModelDeps = Pick<
  WorkflowDeps,
  'checkSafety' | 'classifyIntent' | 'extract' | 'extractRequest' | 'extractCorrection'
>
type EmailAgentSubmission = Awaited<ReturnType<WorkflowDeps['findSubmissions']>>[number]

export type ModelCalls = {
  checkSafety: number
  classifyIntent: number
  extract: number
  extractRequest: number
}

export type World = {
  deps: Omit<WorkflowDeps, keyof ModelDeps>
  resendCalls: string[]
}

type WorldSubmission = Scenario['world']['submissions'][number]

function same(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function matches(s: WorldSubmission, query: SubmissionQuery): boolean {
  switch (query.by) {
    case 'reference':
      return same(s.email, query.email) && s.id.startsWith(query.reference.toLowerCase())
    case 'email':
      return same(s.email, query.email)
    case 'identity':
      return (
        same(s.firstName, query.firstName) &&
        same(s.lastName, query.lastName) &&
        s.dateOfBirth === query.dateOfBirth
      )
  }
}

function instant(value: string, scenario: Scenario): Instant {
  const parsed = parseInstant(value)
  if (!parsed) throw new Error(`${scenario.id}: ${value} is not an instant`)
  return parsed
}

function row(s: WorldSubmission, scenario: Scenario): EmailAgentSubmission {
  return {
    id: s.id,
    email: s.email,
    status: s.status,
    maybeReason: s.maybeReason,
    maybeApprovedDays: null,
    maybeEmailSentAt: s.maybeEmailSentAt === null ? null : instant(s.maybeEmailSentAt, scenario),
    firstDayOff: noteDay(s.firstDayOff, s, scenario),
    lastDayOff: noteDay(s.lastDayOff, s, scenario),
    denialReason: null,
    stripeRefundId: null,
    createdAt: instant(s.createdAt, scenario),
    state: 'CA',
    notePurpose: 'work',
    patientFirstName: s.firstName,
  }
}

function noteDay(value: string | undefined, s: WorldSubmission, scenario: Scenario): Date {
  const parsed =
    value === undefined ? todayET(instant(s.createdAt, scenario)) : parseDateOnly(value)
  if (!parsed) throw new Error(`${scenario.id}: ${value} is not a date`)
  return utcDateFromDateOnly(parsed)
}

function correctionSubmission(s: WorldSubmission, scenario: Scenario): CorrectionSubmission {
  const dateOfBirth = parseDateOnly(s.dateOfBirth)
  if (!dateOfBirth) throw new Error(`${scenario.id}: ${s.dateOfBirth} is not a date`)
  return {
    id: s.id,
    recipient: 'myself',
    patientFirstName: s.firstName,
    patientLastName: s.lastName,
    patientDateOfBirth: utcDateFromDateOnly(dateOfBirth),
    guardianFirstName: null,
    guardianLastName: null,
    notePurpose: 'work',
  }
}

export function buildWorld(scenario: Scenario): World {
  const now = instant(scenario.world.now, scenario)
  const { submissions } = scenario.world
  const resendCalls: string[] = []
  return {
    resendCalls,
    deps: {
      now: () => now,
      extractReplyDetails: async () => {
        throw new Error(`${scenario.id}: the workflow eval models note_status only`)
      },
      extractEmailChange: async () => ({ correctEmail: null, wrongEmail: null }),
      emptyReply: async () => 1,
      acknowledgesOnly: async () => 0,
      addsNothing: async () => 1,
      noteUnwanted: async () => 0,
      knowledgeEntries: async () => KNOWLEDGE_BASE,
      judgeKnowledge: async () => {
        throw new Error(`${scenario.id}: the workflow eval models note_status only`)
      },
      answerFromKnowledge: async () => {
        throw new Error(`${scenario.id}: the workflow eval models note_status only`)
      },
      clarify: async () => ({
        question: 'Could you tell us what you need help with?',
        language: 'en',
      }),
      loadSnapshot: async (email) => ({
        email,
        orders: submissions
          .filter((s) => same(s.email, email))
          .map((s) => ({
            ...row(s, scenario),
            reviewedAt: null,
            approvalEmailSentAt: null,
            denialEmailSentAt: null,
            refundedAt: null,
          })),
        openCases: [],
      }),
      findSubmissions: async (query) =>
        submissions.filter((s) => matches(s, query)).map((s) => row(s, scenario)),
      getActiveVerification: async (submissionId) => {
        const submission = submissions.find((s) => s.id === submissionId)
        if (!submission?.activeVerification) return null
        return {
          id: `verification-${submissionId}`,
          medicalRecordNumber: 'FAKE0001',
          verificationSlug: `fake-${submissionId}`,
          issueDate: now,
        }
      },
      resendNote: async (input) => {
        resendCalls.push(input.submissionId)
        if (scenario.world.resendFails) throw new Error('synthetic resend failure')
        return input
      },
      getSubmission: async (submissionId) => {
        const found = submissions.find((s) => s.id === submissionId)
        return found ? correctionSubmission(found, scenario) : null
      },
      reissueNote: notModelled('reissueNote'),
      sendPatientEmail: notModelled('sendPatientEmail'),
    },
  }
}

function notModelled(name: string) {
  return async (): Promise<never> => {
    throw new Error(`${name} is not modelled in the workflow eval world`)
  }
}

export function fakeVerdict(tag: IntentTag, probability: number): IntentVerdict {
  const rest = (1 - probability) / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? probability : rest])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

export function fakeModels(scenario: Scenario): ModelDeps {
  const { expected, fakeModels: override = {} } = scenario
  const tag = override.tag ?? expected.tag ?? 'other'
  const emergency =
    override.emergency ??
    (expected.toJason === 'emergency' ? FAKE_EMERGENCY_YES : FAKE_EMERGENCY_NO)
  return {
    checkSafety: async () => ({ emergency, model: 'fake-safety' }),
    classifyIntent: async () => fakeVerdict(tag, override.probability ?? FAKE_PROBABILITY),
    extract: async () => {
      const fields = expected.extracted
      if (!fields) return { reference: null, firstName: null, lastName: null, dateOfBirth: null }
      return {
        reference: fields.reference,
        firstName: fields.firstName,
        lastName: fields.lastName,
        dateOfBirth: day(fields.dateOfBirth),
      }
    },
    extractCorrection: async () => {
      const fields = expected.extracted
      return {
        newDateOfBirth: day(fields?.newDateOfBirth),
        newPurpose: fields?.newPurpose ?? null,
        correctedFirstName: fields?.correctedFirstName ?? null,
        correctedLastName: fields?.correctedLastName ?? null,
        guardianFirstName: fields?.guardianFirstName ?? null,
        guardianLastName: fields?.guardianLastName ?? null,
        guardianDateOfBirth: day(fields?.guardianDateOfBirth),
      }
    },
    extractRequest: async () => ({
      ...NO_DETAILS,
      ...override.details,
      firstDay: day(override.details?.firstDay),
      lastDay: day(override.details?.lastDay),
    }),
  }
}

function day(value: string | null | undefined): DateOnly | null {
  return value === null || value === undefined ? null : parseDateOnly(value)
}

export function countCalls(models: ModelDeps, calls: ModelCalls): ModelDeps {
  return {
    checkSafety: (input) => {
      calls.checkSafety += 1
      return models.checkSafety(input)
    },
    classifyIntent: (input) => {
      calls.classifyIntent += 1
      return models.classifyIntent(input)
    },
    extract: (email) => {
      calls.extract += 1
      return models.extract(email)
    },
    extractRequest: (email, only) => {
      calls.extractRequest += 1
      return models.extractRequest(email, only)
    },
    extractCorrection: (email) => {
      calls.extract += 1
      return models.extractCorrection(email)
    },
  }
}
