import { AGENT_SENDER, isTeamSender } from './senders'
import { agentPause } from '@/db/email-agent-pause'
import {
  holdsDecisionReply,
  recordCaseTurn,
  type CaseTransition,
  type RecordedTurn,
} from '@/db/support-case-lifecycle'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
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
import { bestGuessOrder, processEmail } from './pipeline'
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
  const messages = existing ? await listCaseMessages(existing.id) : []
  const history = toHistory(messages)
  const requests = existing ? toRequests(await listCaseChangeRequests(existing.id)) : []
  const caseState = existing ? toCaseState(existing, messages) : undefined
  const sentAt = receivedAt(message)
  const hold: Hold = {
    paused: (await agentPause())?.paused === true,
    humanReplied: humanReplied(messages),
  }
  const outcome = await processEmail(
    { ...message, history, requests, ...(caseState && { caseState }) },
    deps,
    {
      ...opts,
      acts: async () =>
        !hold.paused &&
        !(existing && holdsDecisionReply(existing)) &&
        (opts.drafts === false || !hold.humanReplied),
    }
  )

  if (opts.mode === 'dry-run') {
    return { ok: true, mode: opts.mode, caseId, history, outcome, recorded: null }
  }

  const at = deps.now()
  const draft = draftsReply(outcome, existing, opts.drafts !== false, hold)
  const order = bestGuessOrder(
    { ...message, history, ...(outcome.snapshot && { snapshot: outcome.snapshot }) },
    outcome.workflow?.tag ?? outcome.intent?.tag ?? null,
    outcome.submissionId
  )
  const request =
    outcome.queue ?? (draft && !hold.paused ? heldReply(message.subject, order) : null)
  const recorded = await recordCaseTurn(
    existing
      ? { caseId: existing.id, seen: { status: existing.status, updatedAt: existing.updatedAt } }
      : { open: { channel: opts.channel ?? 'EMAIL', patientEmail: sender, submissionId: null } },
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
      step: request ? 'awaitDoctor' : caseStep(outcome, draft),
      draft,
      reopen: outcome.patientCase.status !== 'CLOSED',
      answers: !crossedOurLast({ ...message, history }),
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

function heldReply(
  subject: string,
  order: Pick<QueueRequest, 'submissionId' | 'proposed'>
): QueueRequest {
  return {
    kind: 'REVIEW',
    ...order,
    summary: subject.trim() === '' ? '(no subject)' : subject.trim(),
    reason: HELD_REPLY_REASON,
  }
}

export function caseStep(outcome: Outcome, drafted: boolean): CaseTransition {
  if (outcome.queue) return 'awaitDoctor'
  if (outcome.reply && !drafted) return stepAfterReply(outcome.reply.templateId)
  return STEP_FOR[outcome.patientCase.status]
}

export type Hold = { paused: boolean; humanReplied: boolean }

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
  if (hold.humanReplied || existing?.status === 'NEEDS_HUMAN') return true
  if (outcome.toJason) return true
  if (outcome.queue?.kind === 'REVIEW' && outcome.queue.reason !== PATIENT_WROTE_AGAIN_REASON) {
    return true
  }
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
          from: isTeamSender(message.from) ? 'team' : 'us',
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
  return requests.map(({ kind, proposed, status }) => ({ kind, proposed, status }))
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
