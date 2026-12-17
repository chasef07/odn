import { db, type Db } from './pool'
import { and, array, sql, type Sql } from './sql'
import { insert, select, selectAll, set, type Patch } from './table'
import { changeRequests, supportCases } from './tables'
import { addCaseMessage, type NewCaseMessage } from './support-cases'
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

export const AGENT_MOVABLE_STATUSES = [
  SUPPORT_CASE_STATUS.OPEN,
  SUPPORT_CASE_STATUS.WAITING_PATIENT,
  SUPPORT_CASE_STATUS.WAITING_DOCTOR,
] as const

export const UNDECIDED_REQUEST_STATUSES = [
  CHANGE_REQUEST_STATUS.PENDING,
  CHANGE_REQUEST_STATUS.NEEDS_INFO,
] as const

export function isUndecided(status: ChangeRequestStatus): boolean {
  return (UNDECIDED_REQUEST_STATUSES as readonly ChangeRequestStatus[]).includes(status)
}

type Stamped = { readonly at: Date }
type Decision = Stamped & { readonly decidedBy: string }

type Rule<S extends string, I extends Stamped, W> = {
  readonly from: readonly S[]
  readonly write: (input: I) => Patch<W>
}

type CaseWritten = Pick<
  SupportCase,
  'status' | 'closedAt' | 'draftSubject' | 'draftBody' | 'draftedAt'
>
type RequestWritten = Pick<ChangeRequest, 'status' | 'decidedBy' | 'decidedAt'>

const UNCLOSED_STATUSES = [...AGENT_MOVABLE_STATUSES, SUPPORT_CASE_STATUS.NEEDS_HUMAN] as const

function reopened(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.OPEN }
}

function waitingOnPatient(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.WAITING_PATIENT }
}

function waitingOnDoctor(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.WAITING_DOCTOR }
}

function takenOver(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.NEEDS_HUMAN }
}

function closed(input: Stamped): Patch<CaseWritten> {
  return {
    status: SUPPORT_CASE_STATUS.CLOSED,
    closedAt: input.at,
    draftSubject: null,
    draftBody: null,
    draftedAt: null,
  }
}

function reopenedFromClosed(_input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.OPEN, closedAt: null }
}

const cases = {
  reopen: { from: AGENT_MOVABLE_STATUSES, write: reopened },
  awaitPatient: { from: AGENT_MOVABLE_STATUSES, write: waitingOnPatient },
  awaitDoctor: { from: AGENT_MOVABLE_STATUSES, write: waitingOnDoctor },
  takeOver: { from: AGENT_MOVABLE_STATUSES, write: takenOver },
  handBack: { from: [SUPPORT_CASE_STATUS.NEEDS_HUMAN], write: reopened },
  close: { from: UNCLOSED_STATUSES, write: closed },
  reopenClosed: { from: [SUPPORT_CASE_STATUS.CLOSED], write: reopenedFromClosed },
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

export type NewCase = {
  readonly channel: SupportCaseChannel
  readonly patientEmail: string
  readonly submissionId: string | null
}

export async function openSupportCase(input: NewCase & Stamped): Promise<SupportCase> {
  const [row] = await db.rows(
    sql`${insert(supportCases, {
      channel: input.channel,
      patientEmail: input.patientEmail,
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

type MessageFields = Omit<NewCaseMessage, 'caseId' | 'direction' | 'outcome' | 'writtenBy'>

export type CaseTurn = Stamped & {
  readonly inbound: MessageFields
  readonly outcome: JsonValue
  readonly reply: MessageFields | null
  readonly request: NewChangeRequest | null
  readonly step: CaseTransition
  readonly draft: boolean
}

export type StatusMove =
  | { readonly kind: 'moved' }
  | { readonly kind: 'held'; readonly status: SupportCaseStatus }
  | { readonly kind: 'refused'; readonly refusal: Refusal<SupportCaseStatus> }

export type RecordedTurn = {
  readonly supportCase: SupportCase
  readonly inbound: SupportCaseMessage
  readonly reply: SupportCaseMessage | null
  readonly drafted: boolean
  readonly request: ChangeRequest | null
  readonly move: StatusMove
}

export type TurnTarget = { readonly caseId: string } | { readonly open: NewCase }

async function lockOrOpen(target: TurnTarget, at: Date, tx: Db): Promise<SupportCase> {
  if ('open' in target) return openSupportCase({ ...target.open, at })
  const locked = await tx.one(
    sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE id = ${target.caseId} FOR UPDATE`
  )
  if (!locked) throw new Error(`Support case ${target.caseId} does not exist`)
  return locked
}

async function reopenIfClosed(found: SupportCase, at: Date, tx: Db): Promise<SupportCase> {
  if (found.status !== SUPPORT_CASE_STATUS.CLOSED) return found
  const reopenedCase = await transitionCase('reopenClosed', found.id, { at }, tx)
  if (!reopenedCase.ok) throw new Error(`Support case ${found.id} could not be reopened`)
  return reopenedCase.value
}

function heldReview(turn: CaseTurn, status: SupportCaseStatus): NewChangeRequest {
  return {
    kind: 'REVIEW',
    submissionId: turn.request?.submissionId ?? null,
    proposed: turn.request ? { queued: turn.request.kind, ...turn.request.proposed } : {},
    summary: turn.request?.summary ?? turn.inbound.subject,
    reason: `patient wrote while the case is ${status}`,
  }
}

export async function recordCaseTurn(target: TurnTarget, turn: CaseTurn): Promise<RecordedTurn> {
  return db.transaction(async (tx) => {
    const supportCase = await reopenIfClosed(await lockOrOpen(target, turn.at, tx), turn.at, tx)
    const caseId = supportCase.id
    const pending = await tx.rows(
      sql`SELECT ${select(changeRequests, ['id'])} FROM change_requests WHERE case_id = ${caseId} AND status = ${CHANGE_REQUEST_STATUS.PENDING}`
    )
    const held =
      supportCase.status === SUPPORT_CASE_STATUS.NEEDS_HUMAN ||
      (supportCase.status === SUPPORT_CASE_STATUS.WAITING_DOCTOR && pending.length > 0)

    const drafted = turn.reply !== null && turn.draft
    const sent = drafted ? null : turn.reply

    const inbound = await addCaseMessage({
      ...turn.inbound,
      caseId,
      direction: SUPPORT_MESSAGE_DIRECTION.INBOUND,
      outcome: sent ? null : turn.outcome,
      writtenBy: null,
    })
    const reply = sent
      ? await addCaseMessage({
          ...sent,
          caseId,
          direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
          outcome: turn.outcome,
          writtenBy: null,
        })
      : null
    const current =
      drafted && turn.reply
        ? await writeDraft(caseId, turn.reply, turn.at, tx)
        : sent && supportCase.draftedAt
          ? await writeDraft(caseId, null, turn.at, tx)
          : supportCase

    const wanted = held
      ? pending.length > 0
        ? null
        : heldReview(turn, supportCase.status)
      : turn.request
    const request = wanted
      ? await tx.one(
          sql`${insert(changeRequests, {
            ...wanted,
            caseId,
            status: CHANGE_REQUEST_STATUS.PENDING,
            createdAt: turn.at,
          })} RETURNING ${selectAll(changeRequests)}`
        )
      : null

    if (held) {
      return {
        supportCase: current,
        inbound,
        reply,
        drafted,
        request,
        move: { kind: 'held', status: supportCase.status },
      }
    }
    const moved = await transitionCase(turn.step, caseId, { at: turn.at }, tx)
    return moved.ok
      ? { supportCase: moved.value, inbound, reply, drafted, request, move: { kind: 'moved' } }
      : {
          supportCase: current,
          inbound,
          reply,
          drafted,
          request,
          move: { kind: 'refused', refusal: moved.refusal },
        }
  })
}

type DraftFields = Pick<SupportCaseMessage, 'subject' | 'body'>

async function writeDraft(
  caseId: string,
  draft: DraftFields | null,
  at: Date,
  on: Db
): Promise<SupportCase> {
  const row = await on.one(
    sql`UPDATE support_cases SET ${set(supportCases, {
      draftSubject: draft?.subject ?? null,
      draftBody: draft?.body ?? null,
      draftedAt: draft ? at : null,
      updatedAt: at,
    })} WHERE id = ${caseId} RETURNING ${selectAll(supportCases)}`
  )
  if (!row) throw new Error(`Support case ${caseId} does not exist`)
  return row
}

type Lockable = Pick<SupportCase, 'status' | 'draftSubject' | 'draftBody' | 'draftedAt'>

async function lockCase(caseId: string, tx: Db): Promise<Lockable | null> {
  return tx.one(
    sql`SELECT ${select(supportCases, ['status', 'draftSubject', 'draftBody', 'draftedAt'])} FROM support_cases WHERE id = ${caseId} FOR UPDATE`
  )
}

function unwritable(live: Pick<SupportCase, 'status'> | null): Refusal<SupportCaseStatus> | null {
  if (!live) return { reason: 'missing' }
  if (live.status === SUPPORT_CASE_STATUS.CLOSED) return { reason: 'status', status: live.status }
  return null
}

export type SentDraft = Stamped & {
  readonly draftedAt: Date
  readonly from: string
  readonly body: string
  readonly sentBy: string
  readonly step: CaseTransition | null
}

export async function sendDraft(
  caseId: string,
  input: SentDraft
): Promise<Outcome<SupportCaseMessage, SupportCaseStatus>> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    const refusal = unwritable(live)
    if (refusal) return { ok: false, refusal }
    if (live?.draftedAt?.getTime() !== input.draftedAt.getTime() || live.draftSubject === null) {
      return { ok: false, refusal: { reason: 'stale' } }
    }
    await tx.affected(
      sql`UPDATE support_cases SET ${set(supportCases, {
        draftSubject: null,
        draftBody: null,
        draftedAt: null,
        updatedAt: input.at,
      })} WHERE id = ${caseId}`
    )
    const message = await addCaseMessage({
      caseId,
      direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
      from: input.from,
      subject: live.draftSubject,
      body: input.body,
      sentAt: input.at,
      outcome: null,
      writtenBy: input.body === live.draftBody ? null : input.sentBy,
    })
    if (input.step && live.status !== SUPPORT_CASE_STATUS.NEEDS_HUMAN) {
      const moved = await transitionCase(input.step, caseId, { at: input.at }, tx)
      if (!moved.ok) throw new Error(`sendDraft could not ${input.step} case ${caseId}`)
    }
    return { ok: true, value: message }
  })
}

export async function discardDraft(
  caseId: string,
  input: Stamped & { readonly draftedAt: Date }
): Promise<Outcome<SupportCase, SupportCaseStatus>> {
  const row = await db.one(
    sql`UPDATE support_cases SET ${set(supportCases, {
      draftSubject: null,
      draftBody: null,
      draftedAt: null,
      updatedAt: input.at,
    })} WHERE ${and(sql`id = ${caseId}`, sql`drafted_at = ${input.draftedAt}`)} RETURNING ${selectAll(supportCases)}`
  )
  if (row) return { ok: true, value: row }
  const live = await db.one(
    sql`SELECT ${select(supportCases, ['status'])} FROM support_cases WHERE id = ${caseId}`
  )
  return live
    ? { ok: false, refusal: { reason: 'stale' } }
    : { ok: false, refusal: { reason: 'missing' } }
}

export type TeamReply = Stamped & {
  readonly from: string
  readonly subject: string
  readonly body: string
  readonly writtenBy: string
}

export async function recordTeamReply(
  caseId: string,
  reply: TeamReply
): Promise<Outcome<SupportCaseMessage, SupportCaseStatus>> {
  const refusal = unwritable(
    await db.one(
      sql`SELECT ${select(supportCases, ['status'])} FROM support_cases WHERE id = ${caseId}`
    )
  )
  if (refusal) return { ok: false, refusal }
  const message = await addCaseMessage({
    caseId,
    direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
    from: reply.from,
    subject: reply.subject,
    body: reply.body,
    sentAt: reply.at,
    outcome: null,
    writtenBy: reply.writtenBy,
  })
  return { ok: true, value: message }
}
