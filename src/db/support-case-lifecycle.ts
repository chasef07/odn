import { isDeepStrictEqual } from 'node:util'
import { db, type Db } from './pool'
import { and, array, or, sql, type Sql } from './sql'
import { insert, select, selectAll, set, type Patch } from './table'
import { addAgentReplyFlag } from './agent-reply-flags'
import { changeRequests, replacedDrafts, supportCases } from './tables'
import {
  addCaseMessage,
  listCaseChangeRequests,
  listCaseMessages,
  type NewCaseMessage,
} from './support-cases'
import {
  CHANGE_REQUEST_STATUS,
  NO_REPLY_REFUND,
  SUPPORT_CASE_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  SubmissionStatus,
  type ChangeRequest,
  type ChangeRequestKind,
  type ChangeRequestStatus,
  type JsonObject,
  type JsonValue,
  type ReplacedDraftReason,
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
  'status' | 'closedAt' | 'draftSubject' | 'draftBody' | 'draftedAt' | 'draftTemplateId'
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
    draftTemplateId: null,
  }
}

function closedKeepingReply(input: Stamped): Patch<CaseWritten> {
  return { status: SUPPORT_CASE_STATUS.CLOSED, closedAt: input.at }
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
  closeDecided: { from: UNCLOSED_STATUSES, write: closedKeepingReply },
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

function answered(_input: Stamped): Patch<RequestWritten> {
  return { status: CHANGE_REQUEST_STATUS.PENDING, decidedBy: null, decidedAt: null }
}

const requests = {
  answered: { from: [CHANGE_REQUEST_STATUS.NEEDS_INFO], write: answered },
  approve: { from: UNDECIDED_REQUEST_STATUSES, write: decided(CHANGE_REQUEST_STATUS.APPROVED) },
  decline: { from: UNDECIDED_REQUEST_STATUSES, write: decided(CHANGE_REQUEST_STATUS.DECLINED) },
  handle: { from: UNDECIDED_REQUEST_STATUSES, write: decided(CHANGE_REQUEST_STATUS.HANDLED) },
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

export type DecisionDraft = DraftFields & { readonly templateId: string }

export type FollowUp = Pick<ChangeRequest, 'summary' | 'reason'>

export const DECISION_REPLY_PREFIX = 'decision_'

export function holdsDecisionReply(found: Pick<SupportCase, 'draftTemplateId'>): boolean {
  return found.draftTemplateId?.startsWith(DECISION_REPLY_PREFIX) === true
}

export async function decideChangeRequest(
  name: Exclude<RequestTransition, 'answered'>,
  requestId: string,
  input: Decision,
  draft: DecisionDraft | null = null,
  followUp: FollowUp | null = null
): Promise<Outcome<ChangeRequest, ChangeRequestStatus>> {
  const rule = requestRules[name]
  return db.transaction(async (tx) => {
    await tx.one(
      sql`SELECT id FROM support_cases WHERE id = (SELECT case_id FROM change_requests WHERE id = ${requestId}) FOR UPDATE`
    )
    const row = await tx.one(
      sql`UPDATE change_requests SET ${set<ChangeRequest>(changeRequests, rule.write(input))} WHERE ${and(sql`id = ${requestId}`, admitting(rule))} RETURNING ${selectAll(changeRequests)}`
    )
    if (!row) {
      const live = await tx.one(
        sql`SELECT ${select(changeRequests, ['status'])} FROM change_requests WHERE id = ${requestId}`
      )
      return refusalFor(rule, live)
    }
    if (followUp) {
      await tx.affected(
        sql`${insert(changeRequests, {
          kind: 'REVIEW',
          submissionId: row.submissionId,
          proposed: {},
          summary: followUp.summary,
          reason: followUp.reason,
          caseId: row.caseId,
          status: CHANGE_REQUEST_STATUS.PENDING,
          createdAt: input.at,
        })}`
      )
    }
    if (draft) {
      if (!draft.templateId.startsWith(DECISION_REPLY_PREFIX)) {
        throw new Error(`A decision reply needs a ${DECISION_REPLY_PREFIX} template`)
      }
      const drafted = await replaceDraft(row.caseId, draft, {
        at: input.at,
        reason: 'REDRAFTED',
        by: input.decidedBy,
        tx,
      })
      const step = await stepAfterDecision(name, row.caseId, tx)
      const stays =
        drafted.status === SUPPORT_CASE_STATUS.CLOSED ||
        (drafted.status === SUPPORT_CASE_STATUS.NEEDS_HUMAN && step !== 'closeDecided')
      if (step && !stays) {
        const moved = await transitionCase(step, row.caseId, { at: input.at }, tx)
        if (!moved.ok) {
          throw new Error(
            `The decision could not ${step} case ${row.caseId}: ${describeRefusal(moved.refusal)}`
          )
        }
      }
    }
    return { ok: true, value: row }
  })
}

async function stepAfterDecision(
  name: Exclude<RequestTransition, 'answered'>,
  caseId: string,
  tx: Db
): Promise<CaseTransition | null> {
  if (name === 'needInfo') return 'awaitPatient'
  return (await hasUndecided(caseId, tx)) ? null : 'closeDecided'
}

async function hasUndecided(caseId: string, tx: Db): Promise<boolean> {
  const undecided = await tx.rows(
    sql`SELECT ${select(changeRequests, ['id'])} FROM change_requests WHERE ${and(sql`case_id = ${caseId}`, sql`status = ANY(${array(UNDECIDED_REQUEST_STATUSES)})`)}`
  )
  return undecided.length > 0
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
type ReplyFields = MessageFields & { readonly templateId: string }

export type CaseTurn = Stamped & {
  readonly inbound: MessageFields
  readonly outcome: JsonValue
  readonly reply: ReplyFields | null
  readonly request: NewChangeRequest | null
  readonly also?: NewChangeRequest | null
  readonly step: CaseTransition
  readonly draft: boolean
  readonly reopen: boolean
  readonly answers: boolean
  readonly submissionId?: string | null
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

export type SeenCase = Pick<SupportCase, 'status' | 'updatedAt'>

export type TurnTarget =
  { readonly caseId: string; readonly seen?: SeenCase } | { readonly open: NewCase }

export const PATIENT_WROTE_AGAIN_REASON = 'patient wrote again while the request waits'

export const UNSENT_DECISION_REASON = 'patient wrote while a decision email is unsent'
export const CASE_CHANGED_REASON = 'the case changed while the agent read it'

function changedSince(found: SupportCase, target: TurnTarget): boolean {
  if (!('caseId' in target) || !target.seen) return false
  return (
    found.status !== target.seen.status ||
    found.updatedAt.getTime() !== target.seen.updatedAt.getTime()
  )
}

async function flagInstead(
  found: SupportCase,
  turn: CaseTurn,
  reason: string,
  tx: Db
): Promise<RecordedTurn> {
  const supportCase =
    found.status === SUPPORT_CASE_STATUS.CLOSED ? await reopenClosed(found, turn.at, tx) : found
  const emergency = turn.request?.reason === EMERGENCY_REASON
  const sent = emergency && !turn.draft ? turn.reply : null
  const inbound = await addCaseMessage({
    ...turn.inbound,
    caseId: supportCase.id,
    direction: SUPPORT_MESSAGE_DIRECTION.INBOUND,
    outcome: sent ? null : turn.outcome,
    writtenBy: null,
  })
  const reply =
    sent &&
    (await addCaseMessage({
      ...sent,
      caseId: supportCase.id,
      direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
      outcome: turn.outcome,
      writtenBy: null,
    }))
  const request = await saveRequest(
    supportCase.id,
    turn.request && turn.request.kind !== 'REVIEW'
      ? turn.request
      : {
          kind: 'REVIEW',
          submissionId: turn.request?.submissionId ?? supportCase.submissionId,
          proposed: turn.request?.proposed ?? {},
          summary: turn.request?.summary ?? summaryOf(turn.inbound.subject),
          reason: emergency ? EMERGENCY_REASON : reason,
        },
    turn.at,
    tx
  )
  if (turn.also) await saveRequest(supportCase.id, turn.also, turn.at, tx)
  return {
    supportCase,
    inbound,
    reply,
    drafted: false,
    request,
    move: { kind: 'held', status: supportCase.status },
  }
}

async function lockOrOpen(target: TurnTarget, at: Date, tx: Db): Promise<SupportCase> {
  if ('open' in target) return openSupportCase({ ...target.open, at })
  const locked = await tx.one(
    sql`SELECT ${selectAll(supportCases)} FROM support_cases WHERE id = ${target.caseId} FOR UPDATE`
  )
  if (!locked) throw new Error(`Support case ${target.caseId} does not exist`)
  return locked
}

async function reopenClosed(found: SupportCase, at: Date, tx: Db): Promise<SupportCase> {
  const reopenedCase = await transitionCase('reopenClosed', found.id, { at }, tx)
  if (!reopenedCase.ok) throw new Error(`Support case ${found.id} could not be reopened`)
  return reopenedCase.value
}

function summaryOf(subject: string): string {
  return subject.trim() === '' ? '(no subject)' : subject.trim()
}

const MAX_ANSWER_QUOTE = 300

function newAnswer(body: string): string {
  const words = body.replace(/\s+/g, ' ').trim()
  return words === '' ? '' : `. New answer: ${words.slice(0, MAX_ANSWER_QUOTE)}`
}

function heldReview(turn: CaseTurn, held: SupportCase): NewChangeRequest {
  return {
    kind: 'REVIEW',
    submissionId: held.submissionId,
    proposed: {},
    summary: summaryOf(turn.inbound.subject),
    reason: `patient wrote while the case is ${held.status}`,
  }
}

const CORRECTABLE_KINDS: readonly ChangeRequestKind[] = [
  'DATES',
  'EXTENSION',
  'DIAGNOSIS',
  'REFUND',
]

const EMERGENCY_REASON = 'emergency'

type Asked = Pick<ChangeRequest, 'kind' | 'submissionId' | 'proposed' | 'summary' | 'reason'>

function namesChange({ proposed }: Pick<Asked, 'proposed'>): boolean {
  return (
    typeof proposed === 'object' &&
    proposed !== null &&
    Object.keys(proposed).some((key) => key !== 'orderGuess')
  )
}

export const REFUND_ASKED_NOTE = 'also asked for a refund'
export const REFUND_MENTIONED_NOTE = 'also mentions a refund'
export const REFUND_WITHDRAWN_NOTE = 'says they do not want a refund'

function refundNote({ summary }: Pick<Asked, 'summary'>): string | null {
  return (
    [REFUND_WITHDRAWN_NOTE, REFUND_ASKED_NOTE, REFUND_MENTIONED_NOTE].find((note) =>
      summary.includes(`; ${note}`)
    ) ?? null
  )
}

function latestRefundNote(undecided: ChangeRequest[]): string | null {
  const latest = undecided
    .filter((open) => refundNote(open) !== null)
    .reduce<ChangeRequest | null>(
      (newest, open) => (newest && newest.createdAt > open.createdAt ? newest : open),
      null
    )
  return latest && refundNote(latest)
}

function addsRefundNote(wanted: Asked, undecided: ChangeRequest[]): boolean {
  const note = refundNote(wanted)
  const latest = latestRefundNote(undecided)
  if (note === null || note === latest) return false
  return !(note === REFUND_MENTIONED_NOTE && latest === REFUND_ASKED_NOTE)
}

function covers(open: Asked, wanted: Asked, ownItem: boolean): boolean {
  if (open.kind !== wanted.kind) return false
  if (wanted.kind !== 'REVIEW' || namesChange(wanted)) {
    return (
      open.submissionId === wanted.submissionId && isDeepStrictEqual(open.proposed, wanted.proposed)
    )
  }
  if (wanted.reason === EMERGENCY_REASON) {
    return open.reason === wanted.reason && open.summary === wanted.summary
  }
  if (ownItem || wanted.reason === PATIENT_WROTE_AGAIN_REASON) return open.reason === wanted.reason
  return !namesChange(open)
}

async function saveRequest(
  caseId: string,
  wanted: NewChangeRequest,
  at: Date,
  tx: Db,
  ownItem = wanted.reason === EMERGENCY_REASON
): Promise<ChangeRequest | null> {
  const undecided = await tx.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE ${and(sql`case_id = ${caseId}`, sql`status = ANY(${array(UNDECIDED_REQUEST_STATUSES)})`)}`
  )
  const repeats = undecided.some((open) => covers(open, wanted, ownItem))
  if (repeats && !addsRefundNote(wanted, undecided)) return null
  const corrected = CORRECTABLE_KINDS.includes(wanted.kind)
    ? undecided.find(
        (open) => open.kind === wanted.kind && open.submissionId === wanted.submissionId
      )
    : undefined
  if (corrected) {
    await tx.affected(sql`DELETE FROM change_requests WHERE id = ${corrected.id}`)
  }
  const lostNote = corrected && refundNote(wanted) === null ? refundNote(corrected) : null
  return tx.one(
    sql`${insert(changeRequests, {
      ...wanted,
      summary: lostNote === null ? wanted.summary : `${wanted.summary}; ${lostNote}`,
      caseId,
      status: CHANGE_REQUEST_STATUS.PENDING,
      createdAt: corrected?.createdAt ?? at,
    })} RETURNING ${selectAll(changeRequests)}`
  )
}

async function linkOrder(
  found: SupportCase,
  submissionId: string | null,
  at: Date,
  tx: Db
): Promise<SupportCase> {
  if (submissionId === null || submissionId === found.submissionId) return found
  const row = await tx.one(
    sql`UPDATE support_cases SET ${set(supportCases, { submissionId, updatedAt: at })} WHERE id = ${found.id} RETURNING ${selectAll(supportCases)}`
  )
  if (!row) throw new Error(`Support case ${found.id} does not exist`)
  return row
}

type HandOff = Stamped & {
  readonly summary: string
  readonly reason: string
  readonly step: 'takeOver' | 'awaitDoctor'
}

function handToJason(found: SupportCase, input: HandOff, tx: Db): Promise<SupportCase> {
  const review: NewChangeRequest = {
    kind: 'REVIEW',
    submissionId: found.submissionId,
    proposed: {},
    summary: summaryOf(input.summary),
    reason: input.reason,
  }
  return giveJason(found, review, input, tx)
}

async function giveJason(
  found: SupportCase,
  wanted: NewChangeRequest,
  input: Pick<HandOff, 'at' | 'step'>,
  tx: Db
): Promise<SupportCase> {
  const open =
    found.status === SUPPORT_CASE_STATUS.CLOSED ? await reopenClosed(found, input.at, tx) : found
  await saveRequest(open.id, wanted, input.at, tx, true)
  if (open.status === SUPPORT_CASE_STATUS.NEEDS_HUMAN) return open
  const moved = await transitionCase(input.step, open.id, { at: input.at }, tx)
  if (!moved.ok) throw new Error(`Support case ${open.id} could not be handed to Jason`)
  return moved.value
}

export async function queueNoReplyRefund(
  target: TurnTarget,
  { submissionId, askedAt, at }: Stamped & { submissionId: string; askedAt: Date }
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const order = await tx.one(
      sql`SELECT id FROM submissions WHERE ${and(
        sql`id = ${submissionId}`,
        sql`status = ${SubmissionStatus.MAYBE}`,
        sql`stripe_refund_id IS NULL`,
        sql`maybe_email_sent_at = ${askedAt}`
      )} FOR UPDATE`
    )
    if (!order) return false
    const already = await tx.rows(
      sql`SELECT ${select(changeRequests, ['id'])} FROM change_requests WHERE ${and(
        sql`submission_id = ${submissionId}`,
        sql`kind = ${'REFUND'}`,
        or(sql`status = ANY(${array(UNDECIDED_REQUEST_STATUSES)})`, sql`created_at > ${askedAt}`)
      )}`
    )
    if (already.length > 0) return false
    await giveJason(
      await lockOrOpen(target, at, tx),
      {
        kind: 'REFUND',
        submissionId,
        proposed: { reason: NO_REPLY_REFUND },
        summary: 'Refund: no reply to our question after 3 reminders',
        reason: 'no reply to our question after 3 reminders',
      },
      { at, step: 'awaitDoctor' },
      tx
    )
    return true
  })
}

export async function recordHandOff(
  target: TurnTarget,
  input: Omit<HandOff, 'summary'> & { readonly inbound: MessageFields; readonly note?: string }
): Promise<{ readonly supportCase: SupportCase; readonly inbound: SupportCaseMessage }> {
  return db.transaction(async (tx) => {
    const found = await lockOrOpen(target, input.at, tx)
    const inbound = await addCaseMessage({
      ...input.inbound,
      caseId: found.id,
      direction: SUPPORT_MESSAGE_DIRECTION.INBOUND,
      outcome: { toJason: { reason: input.reason } },
      writtenBy: null,
    })
    const subject = summaryOf(input.inbound.subject)
    const summary = input.note ? `${subject}. ${input.note}` : subject
    const supportCase = await handToJason(found, { ...input, summary }, tx)
    return { supportCase, inbound }
  })
}

export async function flagUndelivered(
  caseId: string,
  input: Omit<HandOff, 'step'>
): Promise<SupportCase> {
  return db.transaction(async (tx) =>
    handToJason(await lockOrOpen({ caseId }, input.at, tx), { ...input, step: 'takeOver' }, tx)
  )
}

export async function recordCaseTurn(target: TurnTarget, turn: CaseTurn): Promise<RecordedTurn> {
  return db.transaction(async (tx) => {
    const locked = await lockOrOpen(target, turn.at, tx)
    const changed = changedSince(locked, target)
    const found = await linkOrder(locked, turn.submissionId ?? null, turn.at, tx)
    if (!turn.reopen) {
      const inbound = await addCaseMessage({
        ...turn.inbound,
        caseId: found.id,
        direction: SUPPORT_MESSAGE_DIRECTION.INBOUND,
        outcome: turn.outcome,
        writtenBy: null,
      })
      const quiet = { inbound, reply: null, drafted: false, request: null }
      if (found.status !== SUPPORT_CASE_STATUS.OPEN || (await hasUndecided(found.id, tx))) {
        return { ...quiet, supportCase: found, move: { kind: 'held', status: found.status } }
      }
      const closedCase = await transitionCase('close', found.id, { at: turn.at }, tx)
      if (!closedCase.ok) throw new Error(`Support case ${found.id} could not be closed`)
      return { ...quiet, supportCase: closedCase.value, move: { kind: 'moved' } }
    }
    if (holdsDecisionReply(found)) return flagInstead(found, turn, UNSENT_DECISION_REASON, tx)
    if (changed) return flagInstead(found, turn, CASE_CHANGED_REASON, tx)
    const supportCase =
      found.status === SUPPORT_CASE_STATUS.CLOSED ? await reopenClosed(found, turn.at, tx) : found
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
    if (turn.answers) {
      await tx.affected(
        sql`UPDATE change_requests SET ${set<ChangeRequest>(changeRequests, { ...answered(turn), summary: sql`summary || ${newAnswer(turn.inbound.body)}` })} WHERE ${and(sql`case_id = ${caseId}`, admitting(requests.answered))}`
      )
    }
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
        ? await replaceDraft(caseId, turn.reply, { at: turn.at, reason: 'REDRAFTED', by: null, tx })
        : supportCase.draftedAt
          ? await replaceDraft(caseId, null, {
              at: turn.at,
              reason: sent ? 'AGENT_SENT' : 'REDRAFTED',
              by: null,
              tx,
            })
          : supportCase

    const wanted =
      turn.request ??
      (supportCase.status === SUPPORT_CASE_STATUS.NEEDS_HUMAN || (held && drafted)
        ? heldReview(turn, supportCase)
        : null)
    const request = wanted ? await saveRequest(caseId, wanted, turn.at, tx) : null
    if (turn.also) await saveRequest(caseId, turn.also, turn.at, tx)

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
    const step =
      turn.step === 'close' && (await hasUndecided(caseId, tx)) ? 'awaitDoctor' : turn.step
    const moved = await transitionCase(step, caseId, { at: turn.at }, tx)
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
type NextDraft = DraftFields & { readonly templateId: string }

type Replacement = Stamped & {
  readonly reason: ReplacedDraftReason
  readonly by: string | null
  readonly tx: Db
}

type Lockable = Pick<
  SupportCase,
  'status' | 'draftSubject' | 'draftBody' | 'draftedAt' | 'draftTemplateId'
>

async function lockCase(caseId: string, tx: Db): Promise<Lockable | null> {
  return tx.one(
    sql`SELECT ${select(supportCases, ['status', 'draftSubject', 'draftBody', 'draftedAt', 'draftTemplateId'])} FROM support_cases WHERE id = ${caseId} FOR UPDATE`
  )
}

async function replaceDraft(
  caseId: string,
  next: NextDraft | null,
  replacement: Replacement
): Promise<SupportCase> {
  const { at, tx } = replacement
  const live = await lockCase(caseId, tx)
  if (!live) throw new Error(`Support case ${caseId} does not exist`)
  if (live.draftedAt && live.draftSubject !== null && live.draftBody !== null) {
    await tx.affected(
      sql`${insert(replacedDrafts, {
        caseId,
        subject: live.draftSubject,
        body: live.draftBody,
        templateId: live.draftTemplateId,
        draftedAt: live.draftedAt,
        replacedAt: at,
        reason: replacement.reason,
        replacedBy: replacement.by,
      })}`
    )
  }
  const row = await tx.one(
    sql`UPDATE support_cases SET ${set(supportCases, {
      draftSubject: next?.subject ?? null,
      draftBody: next?.body ?? null,
      draftedAt: next ? at : null,
      draftTemplateId: next?.templateId ?? null,
      updatedAt: at,
    })} WHERE id = ${caseId} RETURNING ${selectAll(supportCases)}`
  )
  if (!row) throw new Error(`Support case ${caseId} does not exist`)
  return row
}

export async function recordPassedOn(
  caseId: string,
  message: ReplyFields,
  sameDrafts: readonly string[]
): Promise<SupportCaseMessage> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    if (live?.draftTemplateId && sameDrafts.includes(live.draftTemplateId)) {
      await replaceDraft(caseId, null, { at: message.sentAt, reason: 'AGENT_SENT', by: null, tx })
    }
    return addCaseMessage({
      ...message,
      caseId,
      direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
      outcome: null,
      writtenBy: null,
    })
  })
}

export async function closeCase(
  caseId: string,
  input: Stamped & { readonly by: string }
): Promise<Outcome<SupportCase, SupportCaseStatus>> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    if (!live) return { ok: false, refusal: { reason: 'missing' } }
    if (!cases.close.from.some((status) => status === live.status)) {
      return { ok: false, refusal: { reason: 'status', status: live.status } }
    }
    await replaceDraft(caseId, null, { at: input.at, reason: 'CLOSED', by: input.by, tx })
    return transitionCase('close', caseId, { at: input.at }, tx)
  })
}

export type OpenRequest = Pick<ChangeRequest, 'id' | 'status' | 'submissionId'>

export type HandledCase = {
  readonly at: Date
  readonly by: string
  readonly requests: readonly OpenRequest[]
  readonly lastInboundId: string | null
}

export type HandleRefusal = 'missing' | 'unsent' | 'patientWrote' | 'requestsChanged'

export async function handleCase(
  caseId: string,
  { at, by, requests: seen, lastInboundId }: HandledCase
): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: HandleRefusal }> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    if (!live) return { ok: false, reason: 'missing' }
    if (holdsDecisionReply(live)) return { ok: false, reason: 'unsent' }
    const lastInbound = (await listCaseMessages(caseId)).findLast(
      (message) => message.direction === SUPPORT_MESSAGE_DIRECTION.INBOUND
    )
    if ((lastInbound?.id ?? null) !== lastInboundId) return { ok: false, reason: 'patientWrote' }
    const open = (await listCaseChangeRequests(caseId)).filter(({ status }) => isUndecided(status))
    const wasSeen = (request: OpenRequest) =>
      seen.some(
        ({ id, status, submissionId }) =>
          id === request.id && status === request.status && submissionId === request.submissionId
      )
    if (open.length !== seen.length || !open.every(wasSeen)) {
      return { ok: false, reason: 'requestsChanged' }
    }
    for (const { id, kind } of open) {
      const decision = await decideChangeRequest(kind === 'REVIEW' ? 'approve' : 'handle', id, {
        at,
        decidedBy: by,
      })
      if (!decision.ok) {
        throw new Error(`Request ${id} was not handled: ${describeRefusal(decision.refusal)}`)
      }
    }
    if (live.status !== SUPPORT_CASE_STATUS.CLOSED) {
      const closing = await closeCase(caseId, { at, by })
      if (!closing.ok) {
        throw new Error(`Case ${caseId} was not closed: ${describeRefusal(closing.refusal)}`)
      }
    }
    return { ok: true }
  })
}

export type LinkedCloseRefusal = Refusal<SupportCaseStatus> | { readonly reason: 'waiting' }

const LINKED_CLOSE_FROM = [SUPPORT_CASE_STATUS.OPEN, SUPPORT_CASE_STATUS.WAITING_PATIENT]

export async function closeLinkedCase(
  caseId: string,
  input: Stamped & { readonly by: string }
): Promise<
  | { readonly ok: true; readonly value: SupportCase }
  | { readonly ok: false; readonly refusal: LinkedCloseRefusal }
> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    if (!live) return { ok: false, refusal: { reason: 'missing' } }
    if (!cases.close.from.some((status) => status === live.status)) {
      return { ok: false, refusal: { reason: 'status', status: live.status } }
    }
    if (
      !LINKED_CLOSE_FROM.some((status) => status === live.status) ||
      holdsDecisionReply(live) ||
      (await hasUndecided(caseId, tx))
    ) {
      return { ok: false, refusal: { reason: 'waiting' } }
    }
    await replaceDraft(caseId, null, { at: input.at, reason: 'CLOSED', by: input.by, tx })
    return transitionCase('close', caseId, { at: input.at }, tx)
  })
}

function unwritable(
  live: Pick<SupportCase, 'status' | 'draftTemplateId'> | null
): Refusal<SupportCaseStatus> | null {
  if (!live) return { reason: 'missing' }
  if (live.status === SUPPORT_CASE_STATUS.CLOSED && !holdsDecisionReply(live)) {
    return { reason: 'status', status: live.status }
  }
  return null
}

export type SentDraft = Stamped & {
  readonly draftedAt: Date
  readonly from: string
  readonly body: string
  readonly sentBy: string
  readonly tag: string | null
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
        draftTemplateId: null,
        updatedAt: input.at,
      })} WHERE id = ${caseId}`
    )
    const edited = input.body !== live.draftBody
    const decision = holdsDecisionReply(live)
    const message = await addCaseMessage({
      caseId,
      direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
      from: input.from,
      subject: live.draftSubject,
      body: input.body,
      sentAt: input.at,
      outcome: null,
      writtenBy: edited ? input.sentBy : null,
      templateId: live.draftTemplateId,
    })
    if (edited && !decision && live.draftBody !== null) {
      await addAgentReplyFlag({
        caseId,
        messageId: message.id,
        replyBody: live.draftBody,
        tag: input.tag,
        templateId: live.draftTemplateId,
        reason: 'EDITED',
        note: '',
        suggestedBody: input.body,
        flaggedBy: input.sentBy,
        at: input.at,
      })
    }
    if (input.step && !decision && live.status !== SUPPORT_CASE_STATUS.NEEDS_HUMAN) {
      const moved = await transitionCase(input.step, caseId, { at: input.at }, tx)
      if (!moved.ok) throw new Error(`sendDraft could not ${input.step} case ${caseId}`)
    }
    return { ok: true, value: message }
  })
}

export type TeamReply = Stamped & {
  readonly from: string
  readonly subject: string
  readonly body: string
  readonly writtenBy: string
  readonly keepsOpen?: boolean
}

export async function recordTeamReply(
  caseId: string,
  reply: TeamReply
): Promise<Outcome<SupportCaseMessage, SupportCaseStatus>> {
  return db.transaction(async (tx) => {
    const live = await lockCase(caseId, tx)
    const refusal = unwritable(live)
    if (refusal) return { ok: false, refusal }
    if (live?.draftedAt) {
      await replaceDraft(caseId, null, {
        at: reply.at,
        reason: 'TEAM_REPLIED',
        by: reply.writtenBy,
        tx,
      })
    }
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
    if (reply.keepsOpen) return { ok: true, value: message }
    await tx.affected(
      sql`UPDATE change_requests SET ${set<ChangeRequest>(changeRequests, requests.approve.write({ at: reply.at, decidedBy: reply.writtenBy }))} WHERE ${and(sql`case_id = ${caseId}`, sql`kind = ${'REVIEW'}`, admitting(requests.approve))}`
    )
    if (live?.status !== SUPPORT_CASE_STATUS.CLOSED && !(await hasUndecided(caseId, tx))) {
      const moved = await transitionCase('close', caseId, { at: reply.at }, tx)
      if (!moved.ok) throw new Error(`The team reply could not close case ${caseId}`)
    }
    return { ok: true, value: message }
  })
}
