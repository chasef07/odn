import { db, type Db } from './pool'
import { and, array, sql, type Sql } from './sql'
import { insert, select, selectAll, set, type Patch } from './table'
import { changeRequests, supportCases } from './tables'
import { addCaseMessage, setMessageOutcome } from './support-cases'
import {
  CHANGE_REQUEST_STATUS,
  SUPPORT_CASE_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  type ChangeRequest,
  type ChangeRequestStatus,
  type JsonObject,
  type JsonValue,
  type SupportCase,
  type SupportCaseChannel,
  type SupportCaseMessage,
  type SupportCaseStatus,
} from './types'

export const ACTIVE_CASE_STATUSES = [
  SUPPORT_CASE_STATUS.OPEN,
  SUPPORT_CASE_STATUS.WAITING_PATIENT,
  SUPPORT_CASE_STATUS.WAITING_DOCTOR,
  SUPPORT_CASE_STATUS.NEEDS_HUMAN,
] as const

export const UNDECIDED_REQUEST_STATUSES = [
  CHANGE_REQUEST_STATUS.PENDING,
  CHANGE_REQUEST_STATUS.NEEDS_INFO,
] as const

type Stamped = { readonly at: Date }
type Decision = Stamped & { readonly decidedBy: string }

type Rule<S extends string, I extends Stamped, W> = {
  readonly from: readonly S[]
  readonly write: (input: I) => Patch<W>
}

type CaseWritten = Pick<SupportCase, 'status'>
type RequestWritten = Pick<ChangeRequest, 'status' | 'decidedBy' | 'decidedAt'>

function reopened(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.OPEN }
}

function waitingOnPatient(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.WAITING_PATIENT }
}

function waitingOnDoctor(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.WAITING_DOCTOR }
}

const cases = {
  reopen: { from: ACTIVE_CASE_STATUSES, write: reopened },
  awaitPatient: { from: ACTIVE_CASE_STATUSES, write: waitingOnPatient },
  awaitDoctor: { from: ACTIVE_CASE_STATUSES, write: waitingOnDoctor },
} as const

export type CaseTransition = keyof typeof cases
const caseRules: { [K in CaseTransition]: Rule<SupportCaseStatus, Stamped, CaseWritten> } = cases

function decided(status: ChangeRequestStatus) {
  return (input: Decision): Patch<RequestWritten> => ({
    status,
    decidedBy: input.decidedBy,
    decidedAt: input.at,
  })
}

const requests = {
  approve: { from: UNDECIDED_REQUEST_STATUSES, write: decided(CHANGE_REQUEST_STATUS.APPROVED) },
  decline: { from: UNDECIDED_REQUEST_STATUSES, write: decided(CHANGE_REQUEST_STATUS.DECLINED) },
  needInfo: {
    from: [CHANGE_REQUEST_STATUS.PENDING],
    write: decided(CHANGE_REQUEST_STATUS.NEEDS_INFO),
  },
} as const

export type RequestTransition = keyof typeof requests
const requestRules: {
  [K in RequestTransition]: Rule<ChangeRequestStatus, Decision, RequestWritten>
} = requests

export type Refusal<S> =
  | { readonly reason: 'missing' }
  | { readonly reason: 'status'; readonly status: S }
  | { readonly reason: 'stale' }

export type Outcome<V, S> =
  { readonly ok: true; readonly value: V } | { readonly ok: false; readonly refusal: Refusal<S> }

export function describeRefusal(refusal: Refusal<string>): string {
  switch (refusal.reason) {
    case 'missing':
      return 'the row was not found'
    case 'status':
      return `the status is ${refusal.status}`
    case 'stale':
      return 'the row changed while the write ran'
  }
}

function admitting(rule: { from: readonly string[] }): Sql {
  return sql`status = ANY(${array(rule.from)})`
}

function refusalFor<S extends string>(rule: { from: readonly S[] }, live: { status: S } | null) {
  if (!live) return { ok: false as const, refusal: { reason: 'missing' as const } }
  if (!rule.from.includes(live.status)) {
    return { ok: false as const, refusal: { reason: 'status' as const, status: live.status } }
  }
  return { ok: false as const, refusal: { reason: 'stale' as const } }
}

export async function transitionCase(
  name: CaseTransition,
  caseId: string,
  input: Stamped,
  on: Db = db
): Promise<Outcome<SupportCase, SupportCaseStatus>> {
  const rule = caseRules[name]
  const row = await on.one(
    sql`UPDATE support_cases SET ${set(supportCases, { ...rule.write(input), updatedAt: input.at })} WHERE ${and(sql`id = ${caseId}`, admitting(rule))} RETURNING ${selectAll(supportCases)}`
  )
  if (row) return { ok: true, value: row }
  const live = await on.one(
    sql`SELECT ${select(supportCases, ['status'])} FROM support_cases WHERE id = ${caseId}`
  )
  return refusalFor(rule, live)
}

export async function decideChangeRequest(
  name: RequestTransition,
  requestId: string,
  input: Decision
): Promise<Outcome<ChangeRequest, ChangeRequestStatus>> {
  const rule = requestRules[name]
  const row = await db.one(
    sql`UPDATE change_requests SET ${set<ChangeRequest>(changeRequests, rule.write(input))} WHERE ${and(sql`id = ${requestId}`, admitting(rule))} RETURNING ${selectAll(changeRequests)}`
  )
  if (row) return { ok: true, value: row }
  const live = await db.one(
    sql`SELECT ${select(changeRequests, ['status'])} FROM change_requests WHERE id = ${requestId}`
  )
  return refusalFor(rule, live)
}

export async function openSupportCase(input: {
  channel: SupportCaseChannel
  submissionId: string | null
  at: Date
}): Promise<SupportCase> {
  const [row] = await db.rows(
    sql`${insert(supportCases, {
      channel: input.channel,
      submissionId: input.submissionId,
      status: SUPPORT_CASE_STATUS.OPEN,
      createdAt: input.at,
      updatedAt: input.at,
    })} RETURNING ${selectAll(supportCases)}`
  )
  return row
}

export type NewChangeRequest = Pick<
  ChangeRequest,
  'kind' | 'submissionId' | 'summary' | 'reason'
> & { readonly proposed: JsonObject }

export type AgentReply = Pick<SupportCaseMessage, 'from' | 'subject' | 'body' | 'sentAt'>

export type AgentTurn = Stamped & {
  readonly inboundId: string
  readonly outcome: JsonValue
  readonly reply: AgentReply | null
  readonly request: NewChangeRequest | null
  readonly step: CaseTransition
}

export type RecordedTurn = {
  readonly supportCase: SupportCase
  readonly message: SupportCaseMessage
  readonly request: ChangeRequest | null
}

class Rollback extends Error {
  constructor(readonly refusal: Refusal<SupportCaseStatus>) {
    super('rolled back')
  }
}

export async function recordAgentTurn(
  caseId: string,
  turn: AgentTurn
): Promise<Outcome<RecordedTurn, SupportCaseStatus>> {
  try {
    return await db.transaction(async (tx) => {
      const message = turn.reply
        ? await addCaseMessage({
            ...turn.reply,
            caseId,
            direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
            outcome: turn.outcome,
          })
        : await setMessageOutcome(turn.inboundId, turn.outcome)
      if (!message) throw new Rollback({ reason: 'missing' })
      const request = turn.request
        ? await tx.one(
            sql`${insert(changeRequests, {
              ...turn.request,
              caseId,
              status: CHANGE_REQUEST_STATUS.PENDING,
              createdAt: turn.at,
            })} RETURNING ${selectAll(changeRequests)}`
          )
        : null
      const moved = await transitionCase(turn.step, caseId, { at: turn.at }, tx)
      if (!moved.ok) throw new Rollback(moved.refusal)
      return { ok: true as const, value: { supportCase: moved.value, message, request } }
    })
  } catch (error) {
    if (error instanceof Rollback) return { ok: false, refusal: error.refusal }
    throw error
  }
}
