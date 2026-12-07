import { parseInstant } from '../../../src/lib/dates'
import { INTENT_TAGS, type IntentTag, type IntentVerdict } from '../contract'
import type { ModelDeps, SubmissionQuery, SubmissionRecord, WorkflowDeps } from './contract'
import type { Scenario } from './scenarios'

export const FAKE_PROBABILITY = 0.95
export const FAKE_EMERGENCY_YES = 0.9
export const FAKE_EMERGENCY_NO = 0.01

export type ModelCalls = { checkSafety: number; classifyIntent: number; extract: number }

export type World = {
  deps: Omit<WorkflowDeps, keyof ModelDeps>
  resendCalls: string[]
}

function same(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function matches(record: SubmissionRecord, query: SubmissionQuery): boolean {
  return (
    (query.reference === undefined || same(record.reference, query.reference)) &&
    (query.email === undefined || same(record.email, query.email)) &&
    (query.firstName === undefined || same(record.firstName, query.firstName)) &&
    (query.lastName === undefined || same(record.lastName, query.lastName)) &&
    (query.dateOfBirth === undefined || record.dateOfBirth === query.dateOfBirth)
  )
}

export function buildWorld(scenario: Scenario): World {
  const now = parseInstant(scenario.world.now)
  if (!now) throw new Error(`${scenario.id}: world.now is not an instant`)
  const records: SubmissionRecord[] = scenario.world.submissions.map((s) => ({
    id: s.id,
    reference: s.id.slice(0, 8).toUpperCase(),
    status: s.status,
    email: s.email,
    firstName: s.firstName,
    lastName: s.lastName,
    dateOfBirth: s.dateOfBirth,
  }))
  const resendCalls: string[] = []
  return {
    resendCalls,
    deps: {
      now: () => now,
      findSubmissions: async (query) => records.filter((r) => matches(r, query)),
      getActiveVerification: async (submissionId) => {
        const submission = scenario.world.submissions.find((s) => s.id === submissionId)
        return submission?.activeVerification ? { id: `verification-${submissionId}` } : null
      },
      resendNote: async (submissionId) => {
        resendCalls.push(submissionId)
        if (scenario.world.resendFails) throw new Error('synthetic resend failure')
        return { messageId: `fake-message-${submissionId}` }
      },
    },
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
    extract: async () =>
      expected.extracted ?? { reference: null, firstName: null, lastName: null, dateOfBirth: null },
  }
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
  }
}
