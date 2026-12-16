import { decideChangeRequest } from '@/db/support-case-lifecycle'
import { addCaseMessage, listCaseChangeRequests } from '@/db/support-cases'
import { SUPPORT_MESSAGE_DIRECTION } from '@/db/types'
import { addDays, formatDateOnly, now, todayET, type DateOnly } from '@/lib/dates'
import { TEAM_SENDER } from '../cases'
import type { Mode } from '../types'
import {
  DAYS_AGO,
  type Conversation,
  type ConversationTurn,
  type TurnExpectation,
} from './conversations'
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
  const patient =
    conversation.patient === 'stranger'
      ? { from: STRANGER_EMAIL, lastSystemEmail: null }
      : {
          from: PLAYGROUND_PATIENTS[conversation.patient].email,
          lastSystemEmail: PLAYGROUND_PATIENTS[conversation.patient].lastSystemEmail,
        }
  if (conversation.lastSystemEmail === undefined) return patient
  return { ...patient, lastSystemEmail: conversation.lastSystemEmail }
}

async function addTeamReply(caseId: string, body: string, writtenBy: string) {
  await addCaseMessage({
    caseId,
    direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
    from: TEAM_SENDER,
    subject: 'Re: your request',
    body,
    sentAt: now(),
    outcome: null,
    writtenBy,
  })
}

export async function runConversation(
  conversation: Conversation,
  opts: { adminId: string; mode?: Mode; modelsFor?: (turn: ConversationTurn) => Partial<ModelDeps> }
): Promise<ConversationRun> {
  await seedPlaygroundPatients(opts.adminId)
  const patient = patientFor(conversation)
  const turns: TurnCheck[] = []
  let caseId: string | null = null
  const today = todayET(now())
  for (const [index, scripted] of conversation.turns.entries()) {
    const turn = renderTurn(scripted, today)
    if (turn.decideBefore && caseId) await decidePending(caseId, turn.decideBefore, opts.adminId)
    if (turn.teamReplyBefore && caseId)
      await addTeamReply(caseId, turn.teamReplyBefore, opts.adminId)
    if (turn.newThread) caseId = null
    const message = {
      ...patient,
      subject: turn.subject,
      bodyText: turn.body,
      ...(turn.attachments && { attachments: turn.attachments }),
    }
    const result = await runPlaygroundTurn(caseId, message, {
      mode: opts.mode ?? 'live',
      models: opts.modelsFor?.(turn),
      drafts: index === conversation.turns.length - 1,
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

async function decidePending(caseId: string, decision: 'approve' | 'decline', adminId: string) {
  for (const request of await listCaseChangeRequests(caseId)) {
    if (request.status !== 'PENDING') continue
    const decided = await decideChangeRequest(decision, request.id, {
      at: now(),
      decidedBy: adminId,
    })
    if (!decided.ok) throw new Error(`Could not ${decision} request ${request.id}`)
  }
}

export function renderTurn(turn: ConversationTurn, today: DateOnly): ConversationTurn {
  const day = (n: string) => addDays(today, -Number(n))
  const text = (value: string) => value.replace(DAYS_AGO, (_, n: string) => formatDateOnly(day(n)))
  const iso = (value: string) => value.replace(DAYS_AGO, (_, n: string) => day(n))
  const extracted =
    turn.extracted &&
    Object.fromEntries(Object.entries(turn.extracted).map(([key, value]) => [key, iso(value)]))
  return { ...turn, subject: text(turn.subject), body: text(turn.body), extracted }
}

function actualOf(result: Extract<PlaygroundTurn, { ok: true }>): TurnExpectation {
  const { outcome } = result
  return {
    tag: outcome.workflow?.tag ?? null,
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
  const gap = result.outcome.knowledgeGap !== null
  if (expected.knowledgeGap !== undefined && expected.knowledgeGap !== gap) {
    mismatches.push(`knowledgeGap: expected ${expected.knowledgeGap}, got ${gap}`)
  }
  const text = result.outcome.reply?.text ?? ''
  if (expected.replyStartsWith !== undefined && !text.startsWith(expected.replyStartsWith)) {
    mismatches.push(
      `reply: expected to start with ${shown(expected.replyStartsWith)}, got ${shown(text)}`
    )
  }
  return mismatches
}
