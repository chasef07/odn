import type { PatientSnapshot, SnapshotOrder } from '@/db/patient-snapshot'
import type { ChangeRequest, ChangeRequestStatus, SupportCase } from '@/db/types'
import { dateOnlyFromUtcDate, formatDateOnlyRange } from '@/lib/dates'
import { maybeQuestionText } from '@/lib/maybe-reasons'
import type { IntentTag } from './classify'
import { REQUEST_KIND_LABELS, TAG_LABELS, templateLabel } from './labels'
import type { HistoryMessage, InboundEmail } from './types'

export const CONTEXT_MS = 30 * 24 * 60 * 60 * 1000
export const EARLIER_CASES = 3

type OrderEmail = {
  kind: 'maybe' | 'approval' | 'denial'
  sentAt: Date
  text: string
}

export type EarlierCase = Pick<SupportCase, 'createdAt' | 'status'> & {
  topic: IntentTag | null
  requests: Pick<ChangeRequest, 'kind' | 'status'>[]
  lastReply: { templateId: string | null; byTeam: boolean } | null
}

const DECISION_WORDS: Record<ChangeRequestStatus, string> = {
  PENDING: 'waiting on the doctor',
  NEEDS_INFO: 'waiting on the patient',
  APPROVED: 'approved',
  DECLINED: 'declined',
  HANDLED: 'closed by the team',
}

function record(text: string): string {
  return `[Our record, not a message: ${text}]`
}

function emailsFor(order: SnapshotOrder): OrderEmail[] {
  const days = formatDateOnlyRange(
    dateOnlyFromUtcDate(order.firstDayOff),
    dateOnlyFromUtcDate(order.lastDayOff)
  )
  const emails: OrderEmail[] = []
  if (order.maybeEmailSentAt) {
    emails.push({
      kind: 'maybe',
      sentAt: order.maybeEmailSentAt,
      text:
        maybeQuestionText(order) ??
        record(`we emailed that the doctor is still reviewing the request for ${days}.`),
    })
  }
  if (order.approvalEmailSentAt) {
    emails.push({
      kind: 'approval',
      sentAt: order.approvalEmailSentAt,
      text: record(`we emailed the current note, covering ${days}.`),
    })
  }
  if (order.denialEmailSentAt) {
    const reason = order.denialReason ? ` Reason on record: ${order.denialReason}.` : ''
    emails.push({
      kind: 'denial',
      sentAt: order.denialEmailSentAt,
      text: record(`we emailed that the request for ${days} was denied.${reason}`),
    })
  }
  return emails
}

function orderEmails(snapshot: PatientSnapshot, receivedAt: Date): OrderEmail[] {
  const received = receivedAt.getTime()
  return snapshot.orders
    .flatMap(emailsFor)
    .filter(({ sentAt }) => {
      const age = received - sentAt.getTime()
      return age >= 0 && age <= CONTEXT_MS
    })
    .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
}

export function lastOrderEmail(
  snapshot: PatientSnapshot,
  receivedAt: Date
): InboundEmail['lastSystemEmail'] {
  return orderEmails(snapshot, receivedAt).at(-1)?.kind ?? null
}

function earlierCaseText(found: EarlierCase): string {
  const requests = found.requests
    .filter((request) => request.kind !== 'REVIEW')
    .map((request) => `${REQUEST_KIND_LABELS[request.kind]} ${DECISION_WORDS[request.status]}`)
  const reply = found.lastReply?.byTeam
    ? 'written by a person on our team'
    : templateLabel(found.lastReply?.templateId ?? null)
  return record(
    [
      `another email conversation with this patient, ${found.status === 'CLOSED' ? 'closed' : 'still open'}.`,
      `Topic: ${found.topic ? TAG_LABELS[found.topic] : 'unknown'}.`,
      ...(requests.length > 0 ? [`Requests: ${requests.join(', ')}.`] : []),
      ...(reply ? [`Our last reply: ${reply}.`] : []),
    ].join(' ')
  )
}

export function withPatientContext(
  history: HistoryMessage[],
  snapshot: PatientSnapshot,
  earlier: EarlierCase[],
  receivedAt: Date
): HistoryMessage[] {
  const context = [
    ...orderEmails(snapshot, receivedAt).map(({ sentAt, text }) => ({ sentAt, text })),
    ...earlier.map((found) => ({ sentAt: found.createdAt, text: earlierCaseText(found) })),
  ].map(({ sentAt, text }) => ({ from: 'us' as const, text, sentAt: sentAt.toISOString() }))
  return [...context, ...history].sort((a, b) =>
    a.sentAt < b.sentAt ? -1 : a.sentAt > b.sentAt ? 1 : 0
  )
}
