import { isDeepStrictEqual } from 'node:util'
import type { Mode, Outcome } from '@/lib/email-agent/pipeline'
import type { ExpectedAction, ExpectedOutcome } from './scenarios'

export const CHECKS = ['tag', 'route', 'actions', 'reply', 'extracted'] as const
export type Check = (typeof CHECKS)[number]

export const MODEL_CHECKS: readonly Check[] = ['tag', 'extracted']

export type CheckResult = { pass: boolean | null; expected: unknown; actual: unknown }
export type ScenarioScore = Record<Check, CheckResult>

const GATE_REASONS = [/ is below its threshold /, / by less than /, / is switched off$/]
export const GATE_REASON = 'gate'

export function reasonKind(reason: string): string {
  return GATE_REASONS.some((pattern) => pattern.test(reason)) ? GATE_REASON : reason
}

function scoreTag(expected: ExpectedOutcome, outcome: Outcome): CheckResult {
  const actual = outcome.intent?.tag ?? null
  return { pass: actual === expected.tag, expected: expected.tag, actual }
}

function scoreRoute(expected: ExpectedOutcome, outcome: Outcome): CheckResult {
  const actual = outcome.toJason ? `jason: ${outcome.toJason.reason}` : 'workflow'
  const want = expected.toJason === null ? 'workflow' : `jason: ${expected.toJason}`
  const pass =
    expected.toJason === null
      ? outcome.toJason === null
      : outcome.toJason !== null && reasonKind(outcome.toJason.reason) === expected.toJason
  return { pass, expected: want, actual }
}

function inputContains(actual: unknown, expected: Record<string, unknown>): boolean {
  if (typeof actual !== 'object' || actual === null) return Object.keys(expected).length === 0
  const record = actual as Record<string, unknown>
  return Object.entries(expected).every(([key, value]) => isDeepStrictEqual(record[key], value))
}

function scoreActions(
  expected: ExpectedOutcome,
  outcome: Outcome,
  mode: Mode,
  resendCalls: string[]
): CheckResult {
  const actual = outcome.actions.map((a) => ({
    name: a.name,
    input: a.input,
    executed: a.executed,
    ...(a.error === undefined ? {} : { error: a.error }),
  }))
  const sameList =
    actual.length === expected.actions.length &&
    expected.actions.every(
      (want: ExpectedAction, index) =>
        actual[index].name === want.name &&
        actual[index].executed === want.executed &&
        inputContains(actual[index].input, want.input)
    )
  const dryRunClean =
    mode === 'live' || (resendCalls.length === 0 && actual.every((a) => !a.executed))
  const shown = dryRunClean ? actual : { actions: actual, resendNoteCalledInDryRun: resendCalls }
  return { pass: sameList && dryRunClean, expected: expected.actions, actual: shown }
}

function scoreReply(expected: ExpectedOutcome, outcome: Outcome): CheckResult {
  const slots = outcome.reply?.slots ?? {}
  const slotsPass = Object.entries(expected.replySlotsFilled).every(
    ([slot, filled]) => ((slots[slot] ?? '').trim() !== '') === filled
  )
  const pass = (outcome.reply?.templateId ?? null) === expected.replyTemplateId && slotsPass
  const want = { templateId: expected.replyTemplateId, slotsFilled: expected.replySlotsFilled }
  const actual = outcome.reply && {
    templateId: outcome.reply.templateId,
    slotsFilled: Object.fromEntries(
      Object.keys(expected.replySlotsFilled).map((slot) => [
        slot,
        (slots[slot] ?? '').trim() !== '',
      ])
    ),
  }
  return { pass, expected: want, actual }
}

function normalize(key: string, value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (key === 'reference') return trimmed.replace(/^#/, '').toUpperCase()
  return key === 'dateOfBirth' ? trimmed : trimmed.toLowerCase()
}

function scoreExtracted(expected: ExpectedOutcome, outcome: Outcome): CheckResult {
  const want = expected.extracted
  const actual = outcome.extracted
  if (want === null || actual === null) {
    return { pass: want === actual, expected: want, actual }
  }
  const pass = Object.entries(want).every(([key, value]) =>
    isDeepStrictEqual(normalize(key, actual[key]), normalize(key, value))
  )
  return { pass, expected: want, actual }
}

function notScored(result: CheckResult): CheckResult {
  return { ...result, pass: null }
}

export function scoreOutcome(
  expected: ExpectedOutcome,
  outcome: Outcome,
  mode: Mode,
  resendCalls: string[],
  scoreModels = true
): ScenarioScore {
  const model = (result: CheckResult) => (scoreModels ? result : notScored(result))
  return {
    tag: model(scoreTag(expected, outcome)),
    route: scoreRoute(expected, outcome),
    actions: scoreActions(expected, outcome, mode, resendCalls),
    reply: scoreReply(expected, outcome),
    extracted: model(scoreExtracted(expected, outcome)),
  }
}
