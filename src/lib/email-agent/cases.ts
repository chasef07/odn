import { AGENT_SENDER, isTeamSender } from './senders'
import { recordCaseTurn, type CaseTransition, type RecordedTurn } from '@/db/support-case-lifecycle'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import type {
  ChangeRequest,
  JsonObject,
  SupportCase,
  SupportCaseChannel,
  SupportCaseMessage,
} from '@/db/types'
import { recordKnowledgeGap } from '@/db/knowledge-gaps'
import { parseInstant } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { autoSends } from './auto-send'
import { processEmail } from './pipeline'
import { REPLY_EFFECT, stepAfterReply } from './reply-effects'
import { TEMPLATES, type TemplateId } from './templates'
import type {
  CaseRequest,
  CaseState,
  HistoryMessage,
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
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
  const outcome = await processEmail(
    { ...message, history, requests, ...(caseState && { caseState }) },
    deps,
    opts
  )

  if (opts.mode === 'dry-run') {
    return { ok: true, mode: opts.mode, caseId, history, outcome, recorded: null }
  }

  const at = deps.now()
  const draft = await draftsReply(outcome, existing, opts.drafts !== false)
  const recorded = await recordCaseTurn(
    existing
      ? { caseId: existing.id }
      : { open: { channel: opts.channel ?? 'EMAIL', patientEmail: sender, submissionId: null } },
    {
      at,
      inbound: { from: message.from, subject: message.subject, body: message.bodyText, sentAt },
      outcome: asJson(outcome),
      reply: outcome.reply && {
        from: AGENT_SENDER,
        subject: replySubject(message.subject),
        body: outcome.reply.text,
        sentAt: at,
      },
      request: outcome.queue && { ...outcome.queue, proposed: asJson(outcome.queue.proposed) },
      step: caseStep(outcome, draft),
      draft,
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

export function caseStep(outcome: Outcome, drafted: boolean): CaseTransition {
  if (outcome.queue) return 'awaitDoctor'
  if (outcome.reply && !drafted) return stepAfterReply(outcome.reply.templateId)
  return STEP_FOR[outcome.patientCase.status]
}

export function stepAfterDraft(messages: SupportCaseMessage[]): CaseTransition | null {
  const last = messages.findLast((message) => message.outcome !== null)?.outcome
  const outcome = isRecord(last) ? last : {}
  if (outcome.queue) return null
  const reply = isRecord(outcome.reply) ? outcome.reply.templateId : null
  return isTemplateId(reply) ? stepAfterReply(reply) : null
}

export async function draftsReply(
  outcome: Outcome,
  existing: SupportCase | null,
  drafts: boolean
): Promise<boolean> {
  if (!outcome.reply || !drafts || outcome.toJason?.reason === 'emergency') return false
  if (existing?.status === 'NEEDS_HUMAN') return true
  if (outcome.queue || outcome.toJason) return true
  if (REPLY_EFFECT[outcome.reply.templateId] === 'queues') return true
  const tag = outcome.workflow?.tag ?? null
  return tag === null || !(await autoSends(tag))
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
          text: message.body,
          sentAt: message.sentAt.toISOString(),
        }
  )
}

export function toCaseState(found: SupportCase, messages: SupportCaseMessage[]): CaseState {
  const last = messages.findLast((message) => message.outcome !== null)?.outcome
  const outcome = isRecord(last) ? last : {}
  const workflow = isRecord(outcome.workflow) ? outcome.workflow.tag : null
  const reply = isRecord(outcome.reply) ? outcome.reply.templateId : null
  return {
    status: found.status,
    tag: INTENT_TAGS.find((tag): tag is IntentTag => tag === workflow) ?? null,
    lastReply: isTemplateId(reply) ? reply : null,
  }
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
