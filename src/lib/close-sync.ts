import {
  closeLinked,
  findPatientSubmissions,
  listCaseTexts,
  listOpenEmailCases,
  listOpenTickets,
  listTicketTexts,
  listUncheckedCloses,
  recordCloseCheck,
  type ClosedRequest,
  type OpenRequest,
  type PatientSubmission,
  type SupportRequest,
} from '@/db/close-links'
import { PLACEHOLDER_NAMES } from '@/db/patient-panel'
import { CLOSE_CHANNEL, CLOSE_LINK_OUTCOME, CLOSE_MATCH, type CloseMatch } from '@/db/types'
import { DEFAULT_DECISION_MODEL } from '@/lib/email-agent/classify'
import { decideNoul, type NoulQuestion } from '@/lib/email-agent/classify/decision-client'
import { toE164UsPhone } from '@/lib/phone-utils'

const HOUR_MS = 60 * 60 * 1000
export const OPEN_WINDOW_MS = 72 * HOUR_MS
export const CLOSE_LOOKBACK_MS = 24 * HOUR_MS
export const SAME_REQUEST_THRESHOLD = 0.8
export const SYNC_ACTOR = 'close-sync'
const MAX_MESSAGES = 6
const MAX_MESSAGE_CHARS = 1500

export type Conversation = { readonly topic: string | null; readonly messages: readonly string[] }

export type SameRequestJudge = (pair: {
  readonly sms: Conversation
  readonly email: Conversation
  readonly matchedOn: 'email' | 'phone' | 'name'
}) => Promise<number>

export const SAME_REQUEST_QUESTION: NoulQuestion = {
  type: 'noul',
  instructions:
    'The state holds two support conversations that look like they come from the same patient of OnlineDoctorNote, a telehealth service where a doctor issues notes for work and school. state.sms is a text-message support ticket: its topic is the menu category the patient picked and our summary, and its messages are what the patient texted, oldest first; a message may be only a menu number. state.email is an email support case: its messages are what the patient emailed, oldest first, followed by the requests we recorded from them. Are both conversations about the same request, so that answering one answers the other? Count these as the same request: the same question about the status or delivery of their note, the same refund, the same change of dates or extension, the same form, the same correction to the note such as name, date of birth or purpose, or the same diagnosis question. Answer no if they ask for different things, if one asks for something the other does not mention, or if either is too vague to tell. state.matchedOn says what tied the two to one patient: email, phone or name. A name alone can belong to two different people: when state.matchedOn is name, answer yes only if the conversations themselves show the same order, dates or details.',
}

export const judgeSameRequest: SameRequestJudge = async (pair) => {
  const answer = await decideNoul(DEFAULT_DECISION_MODEL, pair, SAME_REQUEST_QUESTION)
  return answer.noul
}

type Keys = {
  readonly emails: ReadonlySet<string>
  readonly phones: ReadonlySet<string>
  readonly names: ReadonlySet<string>
}

function nameOf(row: PatientSubmission): string | null {
  const parts = [row.patientFirstName, row.patientLastName].map((part) =>
    part.trim().toLowerCase().replace(/\s+/g, ' ')
  )
  const placeholder = (part: string) => (PLACEHOLDER_NAMES as readonly string[]).includes(part)
  return parts.some(placeholder) ? null : parts.join(' ')
}

function keysOf(request: SupportRequest, orders: readonly PatientSubmission[]): Keys {
  const emails = [request.email, ...orders.map((order) => order.email)]
  const phones = [
    request.phone,
    ...orders.flatMap((order) => [order.smsPhoneE164, toE164UsPhone(order.phone)]),
  ]
  const present = (values: (string | null)[]) =>
    new Set(values.filter((value): value is string => Boolean(value)))
  return {
    emails: present(emails.map((email) => email?.trim().toLowerCase() ?? null)),
    phones: present(phones),
    names: present(orders.map(nameOf)),
  }
}

function shares(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return [...a].some((value) => b.has(value))
}

export function matchOf(a: Keys, b: Keys): CloseMatch | null {
  if (shares(a.emails, b.emails)) return CLOSE_MATCH.EMAIL
  if (shares(a.phones, b.phones)) return CLOSE_MATCH.PHONE
  if (shares(a.names, b.names)) return CLOSE_MATCH.NAME
  return null
}

async function sourceKeys(source: ClosedRequest): Promise<Keys> {
  const orders = await findPatientSubmissions({
    ids: source.submissionId ? [source.submissionId] : [],
    emails: source.email ? [source.email] : [],
    phones: source.phone ? [source.phone] : [],
  })
  return keysOf(source, orders)
}

async function candidateKeys(candidates: readonly OpenRequest[]): Promise<Map<string, Keys>> {
  const ids = candidates.flatMap((candidate) => candidate.submissionId ?? [])
  const orders = ids.length > 0 ? await findPatientSubmissions({ ids, emails: [], phones: [] }) : []
  return new Map(
    candidates.map((candidate) => [
      candidate.id,
      keysOf(
        candidate,
        orders.filter((order) => order.id === candidate.submissionId)
      ),
    ])
  )
}

async function conversation(request: SupportRequest): Promise<Conversation> {
  const texts =
    request.channel === CLOSE_CHANNEL.SMS
      ? await listTicketTexts(request.id)
      : await listCaseTexts(request.id)
  return {
    topic: request.topic,
    messages: texts.slice(-MAX_MESSAGES).map((text) => text.slice(0, MAX_MESSAGE_CHARS)),
  }
}

function summaryFor(source: ClosedRequest, match: CloseMatch, sameRequest: number): string {
  return `Closed automatically: email case ${source.id} was closed and is about the same request (matched on ${match.toLowerCase()}, ${sameRequest}% sure). Return it to CSR if this is wrong.`
}

const CLOSE_MATCH_WORD = {
  [CLOSE_MATCH.EMAIL]: 'email',
  [CLOSE_MATCH.PHONE]: 'phone',
  [CLOSE_MATCH.NAME]: 'name',
} as const

type Judged = { candidate: OpenRequest; match: CloseMatch; sameRequest: number; same: boolean }

async function judgeMatches(source: ClosedRequest, judge: SameRequestJudge): Promise<Judged[]> {
  const window = {
    openedBy: source.closedAt,
    activeSince: new Date(source.closedAt.getTime() - OPEN_WINDOW_MS),
  }
  const candidates =
    source.channel === CLOSE_CHANNEL.EMAIL
      ? await listOpenTickets(window)
      : await listOpenEmailCases(window)
  if (candidates.length === 0) return []
  const [keys, others] = await Promise.all([sourceKeys(source), candidateKeys(candidates)])
  const matched = candidates.flatMap((candidate) => {
    const match = matchOf(keys, others.get(candidate.id) ?? keysOf(candidate, []))
    return match ? [{ candidate, match }] : []
  })
  if (matched.length === 0) return []
  const sourceConversation = await conversation(source)
  const judged: Judged[] = []
  for (const { candidate, match } of matched) {
    const other = await conversation(candidate)
    const matchedOn = CLOSE_MATCH_WORD[match]
    const pair =
      source.channel === CLOSE_CHANNEL.SMS
        ? { sms: sourceConversation, email: other, matchedOn }
        : { sms: other, email: sourceConversation, matchedOn }
    const probability = await judge(pair)
    judged.push({
      candidate,
      match,
      sameRequest: Math.round(probability * 100),
      same: probability >= SAME_REQUEST_THRESHOLD,
    })
  }
  return judged
}

export type SyncSummary = {
  checked: number
  closed: number
  held: number
  different: number
  failed: number
}

async function syncOne(
  source: ClosedRequest,
  judge: SameRequestJudge,
  at: Date,
  summary: SyncSummary
): Promise<void> {
  const judged = await judgeMatches(source, judge)
  if (judged.length === 0) {
    await recordCloseCheck(
      source,
      { targetId: null, outcome: CLOSE_LINK_OUTCOME.NONE, matchedOn: null, sameRequest: null },
      at
    )
    return
  }
  for (const { candidate, match, sameRequest, same } of judged) {
    if (!same) {
      await recordCloseCheck(
        source,
        {
          targetId: candidate.id,
          outcome: CLOSE_LINK_OUTCOME.DIFFERENT,
          matchedOn: match,
          sameRequest,
        },
        at
      )
      summary.different += 1
      continue
    }
    const outcome = await closeLinked({
      source,
      target: candidate,
      matchedOn: match,
      sameRequest,
      adminSummary: summaryFor(source, match, sameRequest),
      by: SYNC_ACTOR,
      at,
    })
    if (outcome === CLOSE_LINK_OUTCOME.CLOSED) summary.closed += 1
    else summary.held += 1
  }
}

export async function syncClosedRequests(deps: {
  readonly now: () => Date
  readonly judge: SameRequestJudge
}): Promise<SyncSummary> {
  const at = deps.now()
  const closes = await listUncheckedCloses(new Date(at.getTime() - CLOSE_LOOKBACK_MS))
  const summary: SyncSummary = { checked: 0, closed: 0, held: 0, different: 0, failed: 0 }
  for (const source of closes) {
    try {
      await syncOne(source, deps.judge, at, summary)
      summary.checked += 1
    } catch (error) {
      summary.failed += 1
      console.error(`Close sync failed for ${source.channel} ${source.id}:`, error)
    }
  }
  return summary
}
