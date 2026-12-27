import { AGENT_SENDER, isTeamSender } from './senders'
import { agentPause } from '@/db/email-agent-pause'
import {
  holdsDecisionReply,
  isUndecided,
  recordCaseTurn,
  type CaseTransition,
  type RecordedTurn,
} from '@/db/support-case-lifecycle'
import {
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listEarlierCases,
} from '@/db/support-cases'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import { REFUND_UNREAD_REASON, REFUSALS } from './keep-refund'
import { PASSED_TO_TEAM } from '@/db/types'
import type {
  ChangeRequest,
  JsonObject,
  SupportCase,
  SupportCaseChannel,
  SupportCaseMessage,
} from '@/db/types'
import { recordKnowledgeGap } from '@/db/knowledge-gaps'
import { isAfterHoursET, parseInstant, type Instant } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { crossedOurLast } from './communicate'
import {
  CONTEXT_MS,
  EARLIER_CASES,
  lastOrderEmail,
  withPatientContext,
  type EarlierCase,
} from './patient-context'
import { ASKS_PATIENT, bestGuessOrder, processEmail } from './pipeline'
import { REPLY_EFFECT, stepAfterReply } from './reply-effects'
import {
  TEMPLATES,
  withAfterHoursNotice,
  withoutAfterHoursNotice,
  type Reply,
  type TemplateId,
} from './templates'
import type {
  CaseRequest,
  CaseState,
  HistoryMessage,
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  QueueRequest,
  WorkflowDeps,
} from './types'
import { senderAddress } from './workflows/note-status'
import { isReissueTag } from './workflows/reissue'

export { AGENT_SENDER, RECORDED_SENDER, TEAM_SENDER } from './senders'

export type CaseMessage = Omit<InboundEmail, 'history' | 'requests'>

export type CaseRefusal =
  { reason: 'missing'; caseId: string } | { reason: 'sender'; caseId: string; sender: string }

export type CaseTurnResult =
  | {
      ok: true
      mode: Mode
      caseId: string | null
      history: HistoryMessage[]
      outcome: Outcome
      recorded: RecordedTurn | null
    }
  | { ok: false; refusal: CaseRefusal }

const STEP_FOR: Record<PatientCaseStatus, CaseTransition> = {
  OPEN: 'reopen',
  WAITING_PATIENT: 'awaitPatient',
  WAITING_DOCTOR: 'awaitDoctor',
  CLOSED: 'reopen',
}

export const PATIENT_ANSWERED_TEAM_REASON = 'patient replied to a team member'

export async function handleCaseMessage(
  caseId: string | null,
  message: CaseMessage,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig; channel?: SupportCaseChannel; drafts?: boolean }
): Promise<CaseTurnResult> {
  const sender = senderAddress(message.from)
  let existing: SupportCase | null = null
  if (caseId !== null) {
    existing = await findSupportCase(caseId)
    const refusal = refuse(caseId, existing, sender)
    if (refusal) return { ok: false, refusal }
  }
  const messages = existing ? await listConversation(existing.id) : []
  const caseRequests = existing ? await listCaseChangeRequests(existing.id) : []
  const caseState = existing ? toCaseState(existing, messages) : undefined
  const sentAt = receivedAt(message)
  const channel = existing?.channel ?? opts.channel ?? 'EMAIL'
  const [pause, snapshot, earlier] = await Promise.all([
    agentPause(),
    deps.loadSnapshot(sender),
    loadEarlierCases(sender, existing?.id ?? null, channel, sentAt),
  ])
  const own = toHistory(messages)
  const history = withPatientContext(own, snapshot, earlier, sentAt)
  const read = {
    ...message,
    history,
    lastSystemEmail: message.lastSystemEmail ?? lastOrderEmail(snapshot, sentAt),
  }
  const drafts = opts.drafts !== false
  const hold: Hold = {
    paused: pause?.paused === true,
    teamAsked: drafts && answersTeam(messages, caseRequests, sentAt),
  }
  const waitsOnTeam = drafts && (hold.teamAsked || existing?.status === 'NEEDS_HUMAN')
  const teamWrote = drafts && humanReplied(messages)
  const outcome = await processEmail(
    { ...read, requests: toRequests(caseRequests), ...(caseState && { caseState }) },
    { ...deps, loadSnapshot: async () => snapshot },
    {
      ...opts,
      acts: async (tag) =>
        !hold.paused &&
        !(existing && holdsDecisionReply(existing)) &&
        !waitsOnTeam &&
        !(teamWrote && isReissueTag(tag) && tag !== 'name_correction'),
    }
  )

  if (opts.mode === 'dry-run') {
    return { ok: true, mode: opts.mode, caseId, history, outcome, recorded: null }
  }

  const at = deps.now()
  const answered =
    hold.teamAsked && (outcome.patientCase.status !== 'CLOSED' || !onlyThanks(message))
  const draft = draftsReply(outcome, existing, drafts, hold)
  const order = bestGuessOrder(
    { ...read, snapshot },
    outcome.workflow?.tag ?? outcome.intent?.tag ?? null,
    outcome.submissionId
  )
  const request = answered
    ? answerToTeam(outcome, message.subject, order)
    : (outcome.queue ??
      (draft && !hold.paused ? review(message.subject, order, HELD_REPLY_REASON) : null))
  const recorded = await recordCaseTurn(
    existing
      ? { caseId: existing.id, seen: { status: existing.status, updatedAt: existing.updatedAt } }
      : { open: { channel, patientEmail: sender, submissionId: null } },
    {
      at,
      inbound: { from: message.from, subject: message.subject, body: message.bodyText, sentAt },
      outcome: asJson(outcome),
      reply: outcome.reply && {
        from: AGENT_SENDER,
        subject: replySubject(message.subject),
        body: replyToSend(outcome.reply, { at, draft, queued: request !== null }).text,
        sentAt: at,
        templateId: outcome.reply.templateId,
      },
      request: request && { ...request, proposed: asJson(request.proposed) },
      also: outcome.also && { ...outcome.also, proposed: asJson(outcome.also.proposed) },
      step: request ? 'awaitDoctor' : caseStep(outcome, draft),
      draft,
      reopen: answered || outcome.patientCase.status !== 'CLOSED',
      answers: !crossedOurLast({ ...message, history: own }),
      submissionId: outcome.submissionId ?? null,
    }
  )
  if (outcome.knowledgeGap) {
    await recordKnowledgeGap({
      caseId: recorded.supportCase.id,
      question: outcome.knowledgeGap.question,
      at,
    })
  }
  return {
    ok: true,
    mode: opts.mode,
    caseId: recorded.supportCase.id,
    history,
    outcome,
    recorded,
  }
}

const HELD_REPLY_REASON = 'agent reply held for review'

function review(
  subject: string,
  order: Pick<QueueRequest, 'submissionId' | 'proposed'>,
  reason: string
): QueueRequest {
  return {
    kind: 'REVIEW',
    ...order,
    summary: subject.trim() === '' ? '(no subject)' : subject.trim(),
    reason,
  }
}

function answerToTeam(
  outcome: Outcome,
  subject: string,
  order: Pick<QueueRequest, 'submissionId' | 'proposed'>
): QueueRequest {
  const { queue } = outcome
  if (queue && (queue.kind !== 'REVIEW' || outcome.toJason?.reason === 'emergency')) return queue
  return review(
    queue?.summary ?? subject,
    queue ? { submissionId: queue.submissionId, proposed: queue.proposed } : order,
    PATIENT_ANSWERED_TEAM_REASON
  )
}

export function isPassedOn(message: Pick<SupportCaseMessage, 'templateId'>): boolean {
  return message.templateId === PASSED_TO_TEAM
}

async function listConversation(caseId: string): Promise<SupportCaseMessage[]> {
  return (await listCaseMessages(caseId)).filter((message) => !isPassedOn(message))
}

async function loadEarlierCases(
  patientEmail: string,
  exceptCaseId: string | null,
  channel: SupportCaseChannel,
  before: Date
): Promise<EarlierCase[]> {
  const found = await listEarlierCases({
    patientEmail,
    exceptCaseId,
    channel,
    since: new Date(before.getTime() - CONTEXT_MS),
    before,
    limit: EARLIER_CASES,
  })
  return Promise.all(
    found.map(async (earlier) => {
      const [messages, requests] = await Promise.all([
        listConversation(earlier.id),
        listCaseChangeRequests(earlier.id),
      ])
      const last = messages.findLast((message) => message.direction === 'OUTBOUND')
      return {
        createdAt: earlier.createdAt,
        status: earlier.status,
        topic: toCaseState(earlier, messages).tag,
        requests,
        lastReply: last ? { templateId: last.templateId, byTeam: isTeamSender(last.from) } : null,
      }
    })
  )
}

export function caseStep(outcome: Outcome, drafted: boolean): CaseTransition {
  if (outcome.queue) return 'awaitDoctor'
  if (outcome.reply && !drafted) return stepAfterReply(outcome.reply.templateId)
  return STEP_FOR[outcome.patientCase.status]
}

export type Hold = { paused: boolean; teamAsked: boolean }

export function replyToSend(
  reply: Reply,
  opts: { at: Instant; draft: boolean; queued: boolean }
): Reply {
  if (opts.draft || reply.templateId === 'emergency' || !isAfterHoursET(opts.at)) return reply
  const queued = opts.queued || REPLY_EFFECT[reply.templateId] === 'queues'
  return withAfterHoursNotice(reply, queued ? 'queued' : 'answered')
}

export function humanReplied(messages: SupportCaseMessage[]): boolean {
  return messages.some((message) => message.direction === 'OUTBOUND' && isTeamSender(message.from))
}

function writtenByTeam(message: SupportCaseMessage): boolean {
  return isTeamSender(message.from) || message.templateId === 'decision_doctor_answer'
}

const MORE_QUESTIONS =
  "(?:have|there are) any (?:(?:other|further|more|additional) )?(?:questions?|concerns?|issues?|problems?)(?: (?:or|and) (?:questions?|concerns?|issues?|problems?))?|need (?:anything(?: else)?|any (?:(?:other|further|more) )?help)|there(?: is|'s) anything else"
const CONTACT_US =
  "(?:please )?(?:feel free to |don't hesitate to |do not hesitate to )?(?:let (?:us|me) know|reply|write(?: back)?|reach out|contact us|email us)(?: to us| back| here)?"

const OFFERS_HELP = new RegExp(
  `\\b${CONTACT_US} (?:if|should) you (?:${MORE_QUESTIONS})\\b|\\bif (?:you )?(?:${MORE_QUESTIONS}),? ${CONTACT_US}\\b`,
  'gi'
)

const ASKS =
  /\?|\b(please|kindly|pls|por favor)\b|\blet (us|me) know\b|\b(we|i|the doctor)( will| would|'ll|'d| still| just| also)* (need|require)s?\b|\bnecesit(o|amos)\b|\b(waiting|wait) (on|for) (your|you)\b|\b(once|when|after|if) (i|we) (have|get|receive) your\b|\byou( will|'ll)? (need|have) to\b|\b(can|could|would|will) you\b|^\W*(send|reply|respond|provide|attach|upload|confirm|tell|clarify|specify|what|which|how many|how long|env[ií]e|confirme)\b/im

const THANKS =
  /\b(thank(s| you)|thx|ty|gracias|muchas|so|very|much|a lot|again|really|i|we|you|it|this|that|appreciate|appreciated|for|your|the|all|help|helping|quick|response|reply|ok|okay|great|perfect|awesome|wonderful|got|no (problem|worries|rush)|dr|doctor|jason|have a (great|good|nice|wonderful) (day|night|evening|weekend|one))\b/gi

const SIGNATURE =
  /(?:sent from (?:my (?:[\w&-]+ ){0,3}(?:iphone|ipad|phone|smartphone|device|galaxy|android)|(?:at&t )?yahoo mail(?: for \w+)?|the all new aol app(?: for \w+)?)|enviado desde mi (?:iphone|ipad)|get outlook for \w+(?:<\S*>)?)[ \t.]*$/gim

function onlyThanks(message: Pick<CaseMessage, 'bodyText' | 'from'>): boolean {
  const names: string[] = message.from.toLowerCase().match(/\p{L}+/gu) ?? []
  const rest =
    message.bodyText
      .replace(SIGNATURE, ' ')
      .replace(THANKS, ' ')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  return rest.every((word) => names.includes(word))
}

const SAYS_THANKS =
  /\b(thank(s| you)|thx|ty|gracias|appreciated?|ok|okay|great|perfect|awesome|wonderful|got it|no (problem|worries|rush))\b/i

export function isPlainThanks(message: Pick<CaseMessage, 'bodyText' | 'from'>): boolean {
  return SAYS_THANKS.test(message.bodyText.replace(SIGNATURE, ' ')) && onlyThanks(message)
}

export function asksPatient(text: string): boolean {
  return text
    .replace(OFFERS_HELP, ' ')
    .split(/(?<=[.!?])\s+/)
    .some((sentence) => ASKS.test(sentence))
}

function writtenByPerson(message: SupportCaseMessage): boolean {
  if (message.direction !== 'OUTBOUND') return false
  if (isTemplateId(message.templateId) && ASKS_PATIENT.includes(message.templateId)) return false
  return writtenByTeam(message) || message.writtenBy !== null
}

export function answersTeam(
  messages: SupportCaseMessage[],
  requests: Pick<ChangeRequest, 'status'>[],
  receivedAt: Date
): boolean {
  const last = messages.findLastIndex((message) => message.direction === 'OUTBOUND')
  const before = messages.findLastIndex(
    (message, index) => index <= last && !writtenByPerson(message)
  )
  const asked = messages
    .slice(before + 1, last + 1)
    .some(
      (message) => message.sentAt.getTime() <= receivedAt.getTime() && asksPatient(message.body)
    )
  const answeredBefore = messages.length > last + 1
  return asked && (!answeredBefore || requests.some((request) => isUndecided(request.status)))
}

export function draftsReply(
  outcome: Outcome,
  existing: SupportCase | null,
  drafts: boolean,
  hold: Hold
): boolean {
  if (!outcome.reply) return false
  if (hold.paused) return true
  if (!drafts) return false
  if (outcome.toJason?.reason === 'emergency') return false
  if (hold.teamAsked || existing?.status === 'NEEDS_HUMAN') return true
  if (outcome.toJason) return true
  const { reason } = outcome.queue ?? {}
  const sendsBeside =
    reason === PATIENT_WROTE_AGAIN_REASON ||
    (reason === REFUND_UNREAD_REASON && !REFUSALS.includes(outcome.reply.templateId))
  if (outcome.queue?.kind === 'REVIEW' && !sendsBeside) return true
  if (outcome.actions.some((action) => action.executed === false)) return true
  return outcome.reply.templateId === 'clarify'
}

function refuse(caseId: string, found: SupportCase | null, sender: string): CaseRefusal | null {
  if (!found) return { reason: 'missing', caseId }
  if (found.patientEmail !== sender) return { reason: 'sender', caseId, sender }
  return null
}

export function toHistory(messages: SupportCaseMessage[]): HistoryMessage[] {
  return messages.map((message) =>
    message.direction === 'INBOUND'
      ? {
          from: 'patient',
          text: `Subject: ${message.subject}\n\n${message.body}`,
          sentAt: message.sentAt.toISOString(),
        }
      : {
          from: writtenByTeam(message) ? 'team' : 'us',
          text: withoutAfterHoursNotice(message.body),
          sentAt: message.sentAt.toISOString(),
          ...(isTemplateId(message.templateId) && { templateId: message.templateId }),
        }
  )
}

export function toCaseState(found: SupportCase, messages: SupportCaseMessage[]): CaseState {
  const last = messages.findLast(
    (message) => message.outcome !== null && !askedNothing(message.outcome)
  )?.outcome
  const outcome = isRecord(last) ? last : {}
  const workflow = isRecord(outcome.workflow) ? outcome.workflow.tag : null
  const reply = replyTemplate(outcome)
  return {
    status: found.status,
    tag: INTENT_TAGS.find((tag): tag is IntentTag => tag === workflow) ?? null,
    lastReply: isTemplateId(reply) ? reply : null,
    clarified: messages.some((message) => replyTemplate(message.outcome) === 'clarify'),
  }
}

function askedNothing(outcome: unknown): boolean {
  if (!isRecord(outcome) || !isRecord(outcome.patientCase)) return false
  const silent = outcome.reply === null && outcome.toJason === null && outcome.queue === null
  return silent && outcome.patientCase.status === 'CLOSED'
}

function replyTemplate(outcome: unknown): unknown {
  return isRecord(outcome) && isRecord(outcome.reply) ? outcome.reply.templateId : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === 'string' && Object.hasOwn(TEMPLATES, value)
}

function toRequests(requests: ChangeRequest[]): CaseRequest[] {
  return requests.map(({ kind, submissionId, proposed, status }) => ({
    kind,
    submissionId,
    proposed,
    status,
  }))
}

function receivedAt(message: CaseMessage): Date {
  const parsed = parseInstant(message.receivedAt)
  if (!parsed) throw new Error(`receivedAt is not a time: ${message.receivedAt}`)
  return parsed
}

export function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`
}

function asJson(value: unknown): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject
}
