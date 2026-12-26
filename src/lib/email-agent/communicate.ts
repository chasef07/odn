import { parseInstant } from '@/lib/dates'
import { renderTemplate, type Reply, type TemplateId } from './templates'
import type { HistoryMessage, InboundEmail, Outcome } from './types'

export const STATUS_REPLY_HOURS = 4

export const STATUS_REPLIES: readonly TemplateId[] = [
  'request_pending',
  'still_reviewing',
  'awaiting_review',
  'queued_while_reviewing',
]

export type WaitingOn = 'patient' | 'doctor' | 'nobody'

type Sending = Pick<Outcome, 'reply' | 'toJason' | 'actions'> & { queue?: Outcome['queue'] }

export type Sent = Pick<Outcome, 'reply' | 'toJason'> & { quiet: boolean }

function lastOurs(email: InboundEmail): HistoryMessage | undefined {
  return (email.history ?? []).findLast((message) => message.from !== 'patient')
}

function hoursSince(sentAt: string, email: InboundEmail): number {
  const sent = parseInstant(sentAt)
  const received = parseInstant(email.receivedAt)
  if (!sent || !received) return Infinity
  return (received.getTime() - sent.getTime()) / 3_600_000
}

export function crossedOurLast(email: InboundEmail): boolean {
  const last = lastOurs(email)
  return last !== undefined && hoursSince(last.sentAt, email) < 0
}

function sentBefore(message: HistoryMessage, id: TemplateId, text: string): boolean {
  return message.from === 'us' && (message.templateId === id || message.text.includes(text))
}

export function hasSent(email: InboundEmail, id: TemplateId): boolean {
  const text = renderTemplate(id).text
  return (email.history ?? []).some((message) => sentBefore(message, id, text))
}

function sinceDoctorAsked(email: InboundEmail): HistoryMessage[] {
  const history = email.history ?? []
  const asked = history.findLastIndex((message) => message.templateId === 'decision_needs_info')
  return history.slice(asked + 1)
}

function hasReply(email: InboundEmail, reply: Reply): boolean {
  const filled = Object.keys(reply.slots).length > 0
  return sinceDoctorAsked(email).some((message) =>
    filled
      ? message.from === 'us' && message.text.includes(reply.text)
      : sentBefore(message, reply.templateId, reply.text)
  )
}

export function sentRecently(
  email: InboundEmail,
  ids: readonly TemplateId[] = STATUS_REPLIES
): boolean {
  return (email.history ?? []).some(
    (message) =>
      hoursSince(message.sentAt, email) < STATUS_REPLY_HOURS &&
      ids.some((id) => sentBefore(message, id, renderTemplate(id).text))
  )
}

export function communicate(email: InboundEmail, decided: Sending, waiting: WaitingOn): Sent {
  const { reply, toJason } = decided
  const send = { reply, toJason, quiet: false }
  if (reply === null || toJason !== null || decided.queue || decided.actions.length > 0) {
    return send
  }
  const status = STATUS_REPLIES.includes(reply.templateId)
  const same = waiting === 'doctor' ? STATUS_REPLIES : [reply.templateId]
  if (status ? !sentRecently(email, same) : !hasReply(email, reply)) return send
  if (status) return { reply: null, toJason: null, quiet: true }
  const reason = `would send ${reply.templateId}, which the patient already has`
  return { reply: null, toJason: { reason }, quiet: false }
}
