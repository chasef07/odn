import { SubmissionStatus, type Submission } from '@/db/types'
import {
  addDays,
  dateOnlyFromUtcDate,
  inclusiveDayCount,
  instantOf,
  mentionsDay,
  parseInstant,
  todayET,
  type DateOnly,
} from '@/lib/dates'
import { DATE_TAGS, type IntentTag } from '@/lib/email-agent/classify'
import { formatReferenceId } from '@/lib/pdf/generate-pdf'
import type { InboundEmail } from '../types'

export const REFERENCE_LENGTH = 8

export const RECENT_ORDER_MS = 72 * 60 * 60 * 1000

export const BOUGHT_TOGETHER_MS = 60 * 60 * 1000

export const ONLY_ORDER_SURE_MS = 30 * 24 * 60 * 60 * 1000

export type MatchableOrder = Pick<
  Submission,
  'id' | 'status' | 'createdAt' | 'firstDayOff' | 'lastDayOff'
> & { patientFirstName?: string }

const IMPLIED_STATUSES: Partial<Record<IntentTag, readonly string[]>> = {
  maybe_reply: [SubmissionStatus.MAYBE],
  denied_followup: [SubmissionStatus.DENIED],
  note_status: [SubmissionStatus.PENDING_REVIEW, SubmissionStatus.MAYBE],
}

export const CHANGES_NOTE_ALONE: readonly IntentTag[] = [
  'change_dob',
  'change_purpose',
  'name_correction',
]

const ABOUT_ANY_ORDER: readonly IntentTag[] = [
  'refund',
  'denied_followup',
  'maybe_reply',
  'duplicate_submission',
]

const NAMES_NEW_DAYS: readonly IntentTag[] = DATE_TAGS

const YESTERDAY = /\b(yesterday|last night)\b/i
const TODAY = /\b(today|this morning|tonight|just (now )?(paid|ordered|submitted|purchased))\b/i

const NAMES_THAT_ARE_WORDS = new Set(
  'will may april june august mark grace hope rose art sue pat bill don joy faith dawn summer autumn chase rich bob drew penny miles grant frank max ray guy dean cliff lane page sky angel christian destiny chance earnest major king prince young long son'.split(
    ' '
  )
)

type PatientMessage = { text: string; day: DateOnly | null }

export function submissionReference(submissionId: string): string {
  return formatReferenceId(submissionId, true).slice(0, REFERENCE_LENGTH)
}

function ownWords(text: string, email: InboundEmail): string {
  const lines = text.split('\n').filter((line) => !line.trim().startsWith('>'))
  const said = new Set(lines.map((line) => line.trim()))
  const pastedLists = (email.history ?? [])
    .filter((message) => message.from !== 'patient')
    .map((message) =>
      message.text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => LISTED_REFERENCE.test(line))
    )
    .filter((listed) => listed.length > 1 && listed.every((line) => said.has(line)))
    .flat()
  return lines.filter((line) => !pastedLists.includes(line.trim())).join('\n')
}

const LISTED_REFERENCE = /#[0-9A-F]{8}\b/i

function patientMessages(email: InboundEmail): PatientMessage[] {
  const written = [
    ...(email.history ?? []).filter((message) => message.from === 'patient'),
    { text: `Subject: ${email.subject}\n\n${email.bodyText}`, sentAt: email.receivedAt },
  ]
  return written.map(({ text, sentAt }) => {
    const at = parseInstant(sentAt)
    return { text: ownWords(text, email), day: at ? todayET(at) : null }
  })
}

export function referencedOrders<T extends MatchableOrder>(orders: T[], email: InboundEmail): T[] {
  const namedIn = (text: string) =>
    orders.filter((order) => text.toUpperCase().includes(submissionReference(order.id)))
  const newest = namedIn(ownWords(email.bodyText, email))
  if (newest.length > 0) return newest
  return namedIn(
    patientMessages(email)
      .map((message) => message.text)
      .join('\n')
  )
}

function only<T>(found: T[]): T | null {
  return found.length === 1 ? found[0] : null
}

function mentionsItsDays(
  order: MatchableOrder,
  message: PatientMessage,
  daysAfter: number
): boolean {
  const bought = todayET(instantOf(order.createdAt))
  const first = dateOnlyFromUtcDate(order.firstDayOff)
  const covered = Math.max(inclusiveDayCount(first, dateOnlyFromUtcDate(order.lastDayOff)), 1)
  const days = [
    bought,
    ...Array.from({ length: covered + daysAfter }, (_, index) => addDays(first, index)),
  ]
  if (days.some((day) => mentionsDay(message.text, day))) return true
  if (message.day === null) return false
  if (TODAY.test(message.text) && bought === message.day) return true
  return YESTERDAY.test(message.text) && bought === addDays(message.day, -1)
}

function mentionsItsName(order: MatchableOrder, message: PatientMessage): boolean {
  const stored = order.patientFirstName?.trim().toLowerCase() ?? ''
  if (stored.length < 3 || NAMES_THAT_ARE_WORDS.has(stored)) return false
  const name = stored[0].toUpperCase() + stored.slice(1)
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`, 'u').test(message.text)
}

function boughtAlone(order: MatchableOrder, orders: MatchableOrder[]): boolean {
  const bought = order.createdAt.getTime()
  return orders.every(
    (other) =>
      other.id === order.id || Math.abs(other.createdAt.getTime() - bought) > BOUGHT_TOGETHER_MS
  )
}

function inImpliedState<T extends MatchableOrder>(orders: T[], tag: IntentTag): T | null {
  const implied = IMPLIED_STATUSES[tag] ?? []
  const found = only(orders.filter((order) => implied.includes(order.status)))
  if (found && tag === 'note_status' && !boughtAlone(found, orders)) return null
  return found
}

function newestRecent<T extends MatchableOrder>(newestFirst: T[], email: InboundEmail): T | null {
  const first = (email.history ?? []).find((message) => message.from === 'patient')
  const received = parseInstant(email.receivedAt)?.getTime()
  const started = parseInstant(first?.sentAt ?? email.receivedAt)?.getTime()
  if (received === undefined || started === undefined) return null
  const newestBy = (at: number) => {
    const order = newestFirst.find((found) => found.createdAt.getTime() <= at)
    return order && at - order.createdAt.getTime() <= RECENT_ORDER_MS ? order : null
  }
  const recent = newestBy(started) ?? newestBy(received)
  return recent && boughtAlone(recent, newestFirst) ? recent : null
}

export function pickOrder<T extends MatchableOrder>(
  orders: T[],
  email: InboundEmail,
  tag: IntentTag
): T | null {
  const newestFirst = [...orders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  const messages = patientMessages(email)
  const implied = inImpliedState(newestFirst, tag)
  if (implied && tag !== 'note_status') return implied
  const mentioned = (daysAfter: number) =>
    only(newestFirst.filter((order) => messages.some((m) => mentionsItsDays(order, m, daysAfter))))
  const byName = only(
    newestFirst.filter((order) => messages.some((m) => mentionsItsName(order, m)))
  )
  const likely = distinct([implied, newestRecent(newestFirst, email)])
  const named = distinct([mentioned(0), byName])
  if (named.length > 0) {
    return only(NAMES_NEW_DAYS.includes(tag) ? distinct([...named, ...likely]) : named)
  }
  const possible = distinct([mentioned(1), ...likely])
  if (possible.length > 0) return only(possible)
  if (ABOUT_ANY_ORDER.includes(tag)) return null
  return onlyNotDenied(newestFirst)
}

function onlyNotDenied<T extends MatchableOrder>(newestFirst: T[]): T | null {
  const denied = (order: T) => order.status === SubmissionStatus.DENIED
  const found = only(newestFirst.filter((order) => !denied(order)))
  const latestDenial = newestFirst.find(denied)
  if (!found || !latestDenial) return found
  const olderBy = latestDenial.createdAt.getTime() - found.createdAt.getTime()
  return olderBy <= BOUGHT_TOGETHER_MS ? found : null
}

function distinct<T>(found: (T | null)[]): T[] {
  return [...new Set(found.flatMap((order) => (order ? [order] : [])))]
}

export type OrderGuess<T> = { order: T; sure: boolean }

export function guessOrder<T extends MatchableOrder>(
  orders: T[],
  email: InboundEmail,
  tag: IntentTag | null
): OrderGuess<T> | null {
  const newestFirst = [...orders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  if (newestFirst.length === 0) return null
  const named = referencedOrders(newestFirst, email)
  if (named.length > 0) return { order: named[0], sure: named.length === 1 }
  if (newestFirst.length === 1) {
    const age =
      (parseInstant(email.receivedAt)?.getTime() ?? 0) - newestFirst[0].createdAt.getTime()
    return { order: newestFirst[0], sure: age <= ONLY_ORDER_SURE_MS }
  }
  const picked = tag === null ? null : pickOrder(newestFirst, email, tag)
  return picked ? { order: picked, sure: true } : { order: newestFirst[0], sure: false }
}
