import type { Mode } from '../types'
import type { Conversation, ConversationTurn, TurnExpectation } from './conversations'
import { PLAYGROUND_PATIENTS, STRANGER_EMAIL } from './fixtures'
import { seedPlaygroundPatients } from './patients'
import {
  runPlaygroundTurn,
  type ModelDeps,
  type PlaygroundMessage,
  type PlaygroundTurn,
} from './turn'

export type TurnCheck = {
  message: PlaygroundMessage
  expected: TurnExpectation
  actual: TurnExpectation | null
  result: PlaygroundTurn
  mismatches: string[]
}

export type ConversationRun = {
  id: string
  pass: boolean
  caseId: string | null
  turns: TurnCheck[]
}

export function patientFor(
  conversation: Conversation
): Pick<PlaygroundMessage, 'from' | 'lastSystemEmail'> {
  if (conversation.patient === 'stranger') return { from: STRANGER_EMAIL, lastSystemEmail: null }
  const patient = PLAYGROUND_PATIENTS[conversation.patient]
  return { from: patient.email, lastSystemEmail: patient.lastSystemEmail }
}

export async function runConversation(
  conversation: Conversation,
  opts: { adminId: string; mode?: Mode; modelsFor?: (turn: ConversationTurn) => Partial<ModelDeps> }
): Promise<ConversationRun> {
  await seedPlaygroundPatients(opts.adminId)
  const patient = patientFor(conversation)
  const turns: TurnCheck[] = []
  let caseId: string | null = null
  for (const turn of conversation.turns) {
    const message = { ...patient, subject: turn.subject, bodyText: turn.body }
    const result = await runPlaygroundTurn(caseId, message, {
      mode: opts.mode ?? 'live',
      models: opts.modelsFor?.(turn),
    })
    const actual = result.ok ? actualOf(result) : null
    turns.push({
      message,
      expected: turn.expect,
      actual,
      result,
      mismatches: result.ok ? compare(turn.expect, actual!, result) : [result.error],
    })
    if (!result.ok) break
    caseId = result.caseId
  }
  const pass =
    turns.length === conversation.turns.length && turns.every((t) => t.mismatches.length === 0)
  return { id: conversation.id, pass, caseId, turns }
}

function actualOf(result: Extract<PlaygroundTurn, { ok: true }>): TurnExpectation {
  const { outcome } = result
  return {
    tag: outcome.intent?.tag ?? null,
    actions: outcome.actions.map((action) => action.name),
    reply: outcome.reply?.templateId ?? null,
    queue: result.recorded
      ? (result.recorded.request?.kind ?? null)
      : (outcome.queue?.kind ?? null),
    status: result.caseStatus,
  }
}

function compare(
  expected: TurnExpectation,
  actual: TurnExpectation,
  result: Extract<PlaygroundTurn, { ok: true }>
): string[] {
  const mismatches: string[] = []
  const shown = (value: unknown) => JSON.stringify(value)
  for (const key of ['tag', 'reply', 'queue', 'status'] as const) {
    if (expected[key] !== actual[key]) {
      mismatches.push(`${key}: expected ${shown(expected[key])}, got ${shown(actual[key])}`)
    }
  }
  if (shown(expected.actions) !== shown(actual.actions)) {
    mismatches.push(`actions: expected ${shown(expected.actions)}, got ${shown(actual.actions)}`)
  }
  for (const action of result.outcome.actions) {
    if (action.error) mismatches.push(`${action.name} failed: ${action.error}`)
  }
  return mismatches
}
