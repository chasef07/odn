import type { InboxCase } from '@/db/support-inbox'
import type { AgentReplyFlagReason, SupportCase, SupportCaseMessage } from '@/db/types'
import { AGENT_SENDER } from './senders'
import type { Outcome } from './types'

export const INBOX_TABS = [
  'decisions',
  'drafts',
  'flagged',
  'patient',
  'open',
  'closed',
  'gaps',
  'feedback',
] as const

export type InboxTab = (typeof INBOX_TABS)[number]

export const TAB_LABELS: Record<InboxTab, string> = {
  decisions: 'Decisions',
  drafts: 'Drafts to send',
  flagged: 'Flagged',
  patient: 'Waiting on patient',
  open: 'Open',
  closed: 'Closed',
  gaps: 'Knowledge gaps',
  feedback: 'Agent feedback',
}

export function parseTab(value: string | undefined): InboxTab {
  return INBOX_TABS.find((tab) => tab === value) ?? 'decisions'
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const HAND_OFF_LABELS: readonly [RegExp, string][] = [
  [/^emergency$/, 'Emergency'],
  [/^(knowledge base cannot answer|knowledge gap)$/, 'Not in knowledge base'],
  [/^generated reply refused: banned promise/, "Reply blocked: promised something we can't"],
  [/^generated reply refused: forbidden phrase/, 'Reply blocked: mentioned a status not on record'],
  [/^generated reply refused: number/, 'Reply blocked: used a number not on record'],
  [/^generated reply refused/, 'Reply blocked: draft was unusable'],
  [/^patient replied to a team member$/, 'Patient replied to Jason'],
  [/clarifying question/, 'Still unclear after asking'],
  [/is below its threshold|by less than/, 'Unsure what the patient wants'],
  [/is switched off$/, 'Topic switched off'],
  [/^no workflow$/, 'No workflow for this request'],
  [/^unverified sender$/, 'Sender not verified'],
  [
    /^(submission not found|duplicate not on record|maybe question not on record|no active verification)$/,
    'Order not found on record',
  ],
  [/^(resend|reissue) failed$/, 'Sending the note failed'],
  [/^not resending the note/, 'Note not resent'],
  [/^also asks for a /, 'Also asks for something else'],
  [/^patient wrote while the case is/, 'Patient wrote while waiting on Jason'],
  [/submission|denial reason|denied followup/, 'Order status needs a look'],
]

export const FLAG_REASON_LABELS: Record<AgentReplyFlagReason, string> = {
  WRONG_INFO: 'Wrong info',
  WRONG_TONE: 'Wrong tone',
  SHOULD_HAND_OFF: 'Should have handed off',
  OTHER: 'Other',
}

export function handOffLabel(reason: string): string {
  return HAND_OFF_LABELS.find(([pattern]) => pattern.test(reason))?.[1] ?? 'Needs a look'
}

export function handOffReason(found: Pick<InboxCase, 'lastOutcome'>): string | null {
  const reason = record(record(found.lastOutcome)?.toJason)?.reason
  return typeof reason === 'string' ? reason : null
}

export function isUrgent(found: Pick<InboxCase, 'lastOutcome'>): boolean {
  return handOffReason(found) === 'emergency'
}

export function caseTag(found: { lastOutcome: unknown }): string | null {
  const outcome = record(found.lastOutcome)
  const tag = record(outcome?.workflow)?.tag ?? record(outcome?.intent)?.tag
  return typeof tag === 'string' ? tag : null
}

export function lastAgentAction(found: Pick<InboxCase, 'lastOutcome' | 'draftedAt'>): string {
  const outcome = record(found.lastOutcome)
  if (!outcome) return 'No agent turn yet'
  const parts: string[] = []
  const actions = Array.isArray(outcome.actions) ? outcome.actions : []
  for (const action of actions) {
    const name = record(action)?.name
    if (typeof name === 'string') parts.push(name)
  }
  const queued = record(outcome.queue)?.kind
  if (typeof queued === 'string') parts.push(`queued ${queued}`)
  const reply = record(outcome.reply)?.templateId
  if (typeof reply === 'string')
    parts.push(found.draftedAt ? `drafted ${reply}` : `replied ${reply}`)
  const reason = handOffReason(found)
  if (reason) parts.push(`handed off: ${handOffLabel(reason)}`)
  return parts.length > 0 ? parts.join(' · ') : 'No action'
}

export function waitingSince(found: InboxCase): Date {
  return found.oldestDecisionAt ?? found.draftedAt ?? found.updatedAt
}

function byUrgencyThenWait(a: InboxCase, b: InboxCase): number {
  const urgent = Number(isUrgent(b)) - Number(isUrgent(a))
  return urgent !== 0 ? urgent : waitingSince(a).getTime() - waitingSince(b).getTime()
}

export type ActiveTab = Exclude<InboxTab, 'closed' | 'gaps' | 'feedback'>
export type ActiveBuckets = Record<ActiveTab, InboxCase[]>
export const JASON_TABS = ['decisions', 'drafts', 'flagged'] as const satisfies ActiveTab[]

export function activeTab(found: InboxCase): ActiveTab {
  if (found.decisions > 0) return 'decisions'
  if (found.handOffs > 0) return 'flagged'
  if (handOffReason(found) !== null && found.status !== 'WAITING_PATIENT') return 'flagged'
  if (found.draftedAt !== null) return 'drafts'
  if (found.status === 'WAITING_PATIENT') return 'patient'
  return 'open'
}

export function bucketActive(cases: InboxCase[]): ActiveBuckets {
  const buckets: ActiveBuckets = { decisions: [], drafts: [], flagged: [], patient: [], open: [] }
  for (const found of cases) buckets[activeTab(found)].push(found)
  for (const tab of JASON_TABS) buckets[tab].sort(byUrgencyThenWait)
  return buckets
}

export function waitingOnJason(buckets: ActiveBuckets): InboxCase[] {
  return JASON_TABS.flatMap((tab) => buckets[tab])
}

function outcomeAtOrBefore(
  messages: SupportCaseMessage[],
  index: number
): Record<string, unknown> | null {
  for (let at = index; at >= 0; at--) {
    const outcome = record(messages[at].outcome)
    if (outcome) return outcome
  }
  return null
}

export type FlaggedReply = {
  messageId: string | null
  replyBody: string
  tag: string | null
  templateId: string | null
}

export function flaggedReply(
  supportCase: Pick<SupportCase, 'draftBody'>,
  messages: SupportCaseMessage[],
  messageId: string | null
): FlaggedReply | null {
  const index =
    messageId === null
      ? messages.length - 1
      : messages.findIndex(
          (message) =>
            message.id === messageId &&
            message.direction === 'OUTBOUND' &&
            message.writtenBy === null &&
            message.from === AGENT_SENDER
        )
  const body = messageId === null ? supportCase.draftBody : messages[index]?.body
  if (body === null || body === undefined || (messageId !== null && index < 0)) return null
  const outcome = outcomeAtOrBefore(messages, index)
  const templateId = record(outcome?.reply)?.templateId
  return {
    messageId,
    replyBody: body,
    tag: caseTag({ lastOutcome: outcome }),
    templateId: typeof templateId === 'string' ? templateId : null,
  }
}

export function storedOutcome(value: unknown): Outcome | null {
  const outcome = record(value)
  if (!outcome || !Array.isArray(outcome.actions)) return null
  if (typeof record(outcome.safety)?.emergency !== 'number') return null
  if (outcome.intent !== null && !record(record(outcome.intent)?.probabilities)) return null
  return outcome as unknown as Outcome
}

export type BeforeAfter = { label: string; before: string; after: string }

export function requestChanges(
  proposed: unknown,
  order: { firstDayOff: string; lastDayOff: string } | null
): BeforeAfter[] {
  const values = record(proposed) ?? {}
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null)
  const changes: BeforeAfter[] = []
  const firstDay = text(values.firstDay)
  const lastDay = text(values.lastDay)
  if (firstDay) {
    changes.push({
      label: 'First day off',
      before: order?.firstDayOff ?? 'unknown',
      after: firstDay,
    })
  }
  if (lastDay) {
    changes.push({ label: 'Last day off', before: order?.lastDayOff ?? 'unknown', after: lastDay })
  }
  const diagnosis = text(values.diagnosis)
  if (diagnosis) changes.push({ label: 'Diagnosis', before: 'not on the note', after: diagnosis })
  return changes
}
