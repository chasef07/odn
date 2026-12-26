import type { RecordedTurn } from '@/db/support-case-lifecycle'
import { addCaseMessage } from '@/db/support-cases'
import { SUPPORT_MESSAGE_DIRECTION, type SupportCaseStatus } from '@/db/types'
import { now } from '@/lib/dates'
import { DATE_TAGS, INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { logger } from '@/lib/logger'
import { handleCaseMessage, RECORDED_SENDER, type CaseRefusal } from '../cases'
import { liveDeps } from '../pipeline'
import type { InboundEmail, Mode, Outcome, WorkflowDeps } from '../types'
import { REISSUE_TAGS } from '../workflows/reissue'
import { QUEUE_TAGS } from '../workflows/queue'
import { REPLY_ONLY_TAGS } from '../workflows/reply-only'
import { isPlaygroundSender } from './fixtures'
import { recordingMailer, type RecordedEmail } from './recording-mailer'

export const WORKFLOW_TAGS: readonly IntentTag[] = [
  'note_status',
  ...REISSUE_TAGS,
  ...REPLY_ONLY_TAGS,
  ...QUEUE_TAGS,
  'wrong_email',
  'not_patient',
]

export const PLAYGROUND_GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.7])) as Record<IntentTag, number>,
  margin: 0.2,
  enabled: [...WORKFLOW_TAGS],
  families: [DATE_TAGS, ['refund', 'employer_declined']],
}

export const LIVE_SENDER_REFUSED =
  'Live mode writes only as a seeded test patient. Pick one from the patient list, or switch to dry-run to try another address.'

export type ModelDeps = Pick<
  WorkflowDeps,
  | 'checkSafety'
  | 'classifyIntent'
  | 'extract'
  | 'extractCorrection'
  | 'extractReplyDetails'
  | 'extractRequest'
  | 'emptyReply'
  | 'acknowledgesOnly'
  | 'addsNothing'
  | 'noteUnwanted'
  | 'extractEmailChange'
  | 'judgeKnowledge'
  | 'answerFromKnowledge'
  | 'clarify'
>
export type ModelCall = { name: keyof ModelDeps; ms: number }

export type PlaygroundMessage = Pick<
  InboundEmail,
  'from' | 'subject' | 'bodyText' | 'lastSystemEmail' | 'attachments'
>

export type PlaygroundTurn =
  | {
      ok: true
      mode: Mode
      caseId: string | null
      outcome: Outcome
      recorded: RecordedTurn | null
      caseStatus: SupportCaseStatus
      emails: RecordedEmail[]
      calls: ModelCall[]
    }
  | { ok: false; error: string }

export async function runPlaygroundTurn(
  caseId: string | null,
  message: PlaygroundMessage,
  opts: { mode: Mode; models?: Partial<ModelDeps>; drafts?: boolean }
): Promise<PlaygroundTurn> {
  if (opts.mode === 'live' && !isPlaygroundSender(message.from)) {
    return { ok: false, error: LIVE_SENDER_REFUSED }
  }
  const mailer = recordingMailer()
  const calls: ModelCall[] = []
  const deps = timed(
    { ...liveDeps({ sendPatientEmail: mailer.sendPatientEmail }), ...opts.models },
    calls
  )
  const id = `playground-${crypto.randomUUID()}`
  try {
    const result = await handleCaseMessage(
      caseId,
      { ...message, gmailMessageId: id, threadId: id, receivedAt: now().toISOString() },
      deps,
      { mode: opts.mode, gate: PLAYGROUND_GATE, channel: 'PLAYGROUND', drafts: opts.drafts }
    )
    if (!result.ok) return { ok: false, error: describeRefusal(result.refusal) }
    if (result.recorded) {
      for (const email of mailer.sent) {
        await addCaseMessage({
          caseId: result.recorded.supportCase.id,
          direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
          from: RECORDED_SENDER,
          subject: email.subject,
          body: `${email.body}\n\nAttachment: ${email.attachmentName}`,
          sentAt: email.sentAt,
          outcome: null,
        })
      }
    }
    return {
      ok: true,
      mode: result.mode,
      caseId: result.caseId,
      outcome: result.outcome,
      recorded: result.recorded,
      caseStatus: result.recorded?.supportCase.status ?? result.outcome.patientCase.status,
      emails: mailer.sent,
      calls,
    }
  } catch (error) {
    logger.error('Email agent playground turn failed:', error)
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function describeRefusal(refusal: CaseRefusal): string {
  switch (refusal.reason) {
    case 'missing':
      return `Case ${refusal.caseId} does not exist. Start a new conversation.`
    case 'sender':
      return `${refusal.sender} is not the patient on this case. Start a new conversation to write as someone else.`
  }
}

function timed(deps: WorkflowDeps, calls: ModelCall[]): WorkflowDeps {
  function time<A extends unknown[], R>(name: ModelCall['name'], call: (...args: A) => Promise<R>) {
    return async (...args: A) => {
      const started = performance.now()
      try {
        return await call(...args)
      } finally {
        calls.push({ name, ms: Math.round(performance.now() - started) })
      }
    }
  }
  return {
    ...deps,
    checkSafety: time('checkSafety', deps.checkSafety),
    classifyIntent: time('classifyIntent', deps.classifyIntent),
    extract: time('extract', deps.extract),
    extractCorrection: time('extractCorrection', deps.extractCorrection),
    extractReplyDetails: time('extractReplyDetails', deps.extractReplyDetails),
    extractRequest: time('extractRequest', deps.extractRequest),
    emptyReply: time('emptyReply', deps.emptyReply),
    acknowledgesOnly: time('acknowledgesOnly', deps.acknowledgesOnly),
    addsNothing: time('addsNothing', deps.addsNothing),
    noteUnwanted: time('noteUnwanted', deps.noteUnwanted),
    extractEmailChange: time('extractEmailChange', deps.extractEmailChange),
    judgeKnowledge: time('judgeKnowledge', deps.judgeKnowledge),
    answerFromKnowledge: time('answerFromKnowledge', deps.answerFromKnowledge),
    clarify: time('clarify', deps.clarify),
  }
}
