import {
  describeRefusal,
  openSupportCase,
  recordAgentTurn,
  type CaseTransition,
  type RecordedTurn,
} from '@/db/support-case-lifecycle'
import { addCaseMessage, findSupportCase, listCaseMessages } from '@/db/support-cases'
import type { JsonObject, SupportCase, SupportCaseChannel, SupportCaseMessage } from '@/db/types'
import { parseInstant } from '@/lib/dates'
import type { GateConfig } from '@/lib/email-agent/classify'
import { processEmail } from './pipeline'
import type {
  HistoryMessage,
  InboundEmail,
  Mode,
  Outcome,
  PatientCaseStatus,
  WorkflowDeps,
} from './types'

export const AGENT_SENDER = 'OnlineDoctorNote Support'

export type CaseMessage = Omit<InboundEmail, 'history'>

export type CaseTurn = {
  mode: Mode
  caseId: string | null
  history: HistoryMessage[]
  outcome: Outcome
  recorded: RecordedTurn | null
}

const STEP_FOR: Record<PatientCaseStatus, CaseTransition> = {
  OPEN: 'reopen',
  WAITING_PATIENT: 'awaitPatient',
  WAITING_DOCTOR: 'awaitDoctor',
}

export async function handleCaseMessage(
  caseId: string | null,
  message: CaseMessage,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig; channel?: SupportCaseChannel }
): Promise<CaseTurn> {
  const existing = caseId === null ? null : await loadCase(caseId)
  const history = existing ? toHistory(await listCaseMessages(existing.id)) : []
  const email: InboundEmail = { ...message, history }

  if (opts.mode === 'dry-run') {
    const outcome = await processEmail(email, deps, opts)
    return { mode: opts.mode, caseId, history, outcome, recorded: null }
  }

  const at = deps.now()
  const supportCase =
    existing ??
    (await openSupportCase({ channel: opts.channel ?? 'EMAIL', submissionId: null, at }))
  const inbound = await addCaseMessage({
    caseId: supportCase.id,
    direction: 'INBOUND',
    from: message.from,
    subject: message.subject,
    body: message.bodyText,
    sentAt: receivedAt(message),
    outcome: null,
  })

  const outcome = await processEmail(email, deps, opts)
  const repliedAt = deps.now()
  const recorded = await recordAgentTurn(supportCase.id, {
    at: repliedAt,
    inboundId: inbound.id,
    outcome: asJson(outcome),
    reply: outcome.reply && {
      from: AGENT_SENDER,
      subject: replySubject(message.subject),
      body: outcome.reply.text,
      sentAt: repliedAt,
    },
    request: outcome.queue && { ...outcome.queue, proposed: asJson(outcome.queue.proposed) },
    step: STEP_FOR[outcome.patientCase.status],
  })
  if (!recorded.ok) {
    throw new Error(
      `Recording the turn on case ${supportCase.id} was refused: ${describeRefusal(recorded.refusal)}`
    )
  }
  return { mode: opts.mode, caseId: supportCase.id, history, outcome, recorded: recorded.value }
}

async function loadCase(caseId: string): Promise<SupportCase> {
  const found = await findSupportCase(caseId)
  if (!found) throw new Error(`Support case ${caseId} does not exist`)
  if (found.status === 'CLOSED') throw new Error(`Support case ${caseId} is closed`)
  return found
}

export function toHistory(messages: SupportCaseMessage[]): HistoryMessage[] {
  return messages.map((message) =>
    message.direction === 'INBOUND'
      ? {
          from: 'patient',
          text: `Subject: ${message.subject}\n\n${message.body}`,
          sentAt: message.sentAt.toISOString(),
        }
      : { from: 'us', text: message.body, sentAt: message.sentAt.toISOString() }
  )
}

function receivedAt(message: CaseMessage): Date {
  const parsed = parseInstant(message.receivedAt)
  if (!parsed) throw new Error(`receivedAt is not a time: ${message.receivedAt}`)
  return parsed
}

function replySubject(subject: string): string {
  return /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`
}

function asJson(value: unknown): JsonObject {
  return JSON.parse(JSON.stringify(value)) as JsonObject
}
