import { DECISION_REPLY_PREFIX } from '@/db/support-case-lifecycle'
import type { InboxCase } from '@/db/support-inbox'
import { ACTION_LABELS, REQUEST_KIND_LABELS, templateLabel } from './labels'
import type { Outcome } from './types'

export const INBOX_TABS = ['flagged', 'open', 'patient', 'closed', 'gaps'] as const

export type InboxTab = (typeof INBOX_TABS)[number]

export const TAB_LABELS: Record<InboxTab, string> = {
  flagged: 'Flagged',
  open: 'Open',
  patient: 'Waiting on patient',
  closed: 'Closed',
  gaps: 'Knowledge gaps',
}

export function parseTab(value: string | undefined): InboxTab {
  return INBOX_TABS.find((tab) => tab === value) ?? 'flagged'
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const HAND_OFF_LABELS: readonly [RegExp, string][] = [
  [/^import failed \d+ times: /, 'The agent could not read this email'],
  [/^the import stopped part way/, 'The agent stopped part way: check what was sent'],
  [/^unauthenticated sender: /, 'Sender not verified'],
  [/wrote on a thread that belongs to another patient$/, 'Someone else wrote on this thread'],
  [/^reply not delivered: /, "The agent's reply was not delivered"],
  [/^emergency$/, 'Emergency'],
  [/^(knowledge base cannot answer|knowledge gap)$/, 'Not in knowledge base'],
  [/^generated reply refused: banned promise/, "Reply blocked: promised something we can't"],
  [/^generated reply refused: forbidden phrase/, 'Reply blocked: mentioned a status not on record'],
  [/^generated reply refused: number/, 'Reply blocked: used a number not on record'],
  [/^generated reply refused/, 'Reply blocked: the written reply was unusable'],
  [/^patient replied to a team member$/, 'Patient replied to Jason'],
  [/^agent reply held for review$/, 'Agent held its reply for you'],
  [/clarifying question/, 'Still unclear after asking'],
  [
    /^patient already answered .+ and is still not matched$/,
    'Patient answered, but no order matched',
  ],
  [/^patient named \d+ requests: /, 'Patient named several orders'],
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
  [/^patient wrote again while the request waits$/, 'New message from the patient'],
  [/^duplicate charge/, 'Charged twice: check the payments'],
  [
    /^patient wrote while a decision email is unsent$/,
    "Patient wrote while Jason's email is unsent",
  ],
  [/^the case changed while the agent read it$/, 'Case changed while the agent was reading it'],
  [/^note email failed/, "The new note's email failed: resend it"],
  [
    /^patient gave a corrected email address, but no order/,
    'Wrong email address, and no order found',
  ],
  [/^patient gave a corrected email address/, 'Wrong email address'],
  [/^says the email address is wrong/, 'Wrong email address, no new one given'],
  [/^already asked .+ and the answer is still missing$/, 'Still unclear after asking'],
  [/^patient wrote while the doctor waits on their answer$/, 'New message from the patient'],
  [/^patient asked for a refund$/, 'Asked for a refund'],
  [/^patient mentions a refund/, 'Mentions a refund'],
  [/^patient no longer asks for the refund$/, 'No longer wants the refund'],
  [/^the note was not accepted/, 'Note not accepted'],
  [/after we could not include accommodations$/, 'Answered about accommodations'],
  [
    /^patient asks the note to state there are no restrictions$/,
    'Wants "no restrictions" on the note',
  ],
  [/^patient asks for a change that is not about the excused days$/, 'Wants a change to the note'],
  [/^extension asked, but symptoms have stopped$/, 'Wants more days, but symptoms have stopped'],
  [/^patient is under 18$/, 'Patient is under 18'],
  [/^patient has the note already/, 'Has the note, but wants something else'],
  [/^may not be from a patient$/, 'May not be from a patient'],
  [/^reads like an ad or alert/, 'Looks like an ad, but we know the sender'],
  [/^forwarded by Platinum Health/, "Forwarded email: the patient's address could not be read"],
  [/submission|denial reason|denied followup/, 'Check the order status'],
]

export function handOffLabel(reason: string): string | null {
  return HAND_OFF_LABELS.find(([pattern]) => pattern.test(reason))?.[1] ?? null
}

export function needsALook(reason: string): string {
  const label = handOffLabel(reason)
  return label ? `Needs a look: ${label}` : 'Needs a look'
}

export function handOffReason(found: Pick<InboxCase, 'lastOutcome'>): string | null {
  const reason = record(record(found.lastOutcome)?.toJason)?.reason
  return typeof reason === 'string' ? reason : null
}

export function isUrgent(found: Pick<InboxCase, 'lastOutcome'>): boolean {
  return handOffReason(found) === 'emergency'
}

function kindLabel(kind: unknown): string | null {
  return typeof kind === 'string' && Object.hasOwn(REQUEST_KIND_LABELS, kind)
    ? REQUEST_KIND_LABELS[kind as keyof typeof REQUEST_KIND_LABELS]
    : null
}

export function caseLine(
  found: Pick<
    InboxCase,
    'lastOutcome' | 'draftedAt' | 'draftTemplateId' | 'decisions' | 'status' | 'reviewReason'
  >
): string {
  const outcome = record(found.lastOutcome)
  if (holdsUnsentDecision(found)) {
    const label = templateLabel(found.draftTemplateId)
    return label ? `Email not sent: Jason's reply (${label})` : "Email not sent: Jason's reply"
  }
  if (found.decisions > 0) {
    const kind = kindLabel(record(outcome?.queue)?.kind)
    return kind && kind !== REQUEST_KIND_LABELS.REVIEW
      ? `Waiting on your decision: ${kind}`
      : 'Waiting on your decision'
  }
  const reason =
    (found.status === 'WAITING_PATIENT' ? null : handOffReason(found)) ?? found.reviewReason
  if (reason) return needsALook(reason)
  if (found.draftedAt) {
    const label = templateLabel(found.draftTemplateId)
    return label ? `Not answered. Agent suggests: ${label}` : 'Not answered'
  }
  if (found.status === 'NEEDS_HUMAN') return 'Needs a look: Taken over by the team'
  const nothing =
    found.status === 'CLOSED' ? 'Closed without an agent reply' : 'No reply from the agent yet'
  if (!outcome) return nothing
  const done = (Array.isArray(outcome.actions) ? outcome.actions : []).flatMap((action) => {
    const ran = record(action)
    const label = typeof ran?.name === 'string' ? ACTION_LABELS[ran.name] : undefined
    return label && ran?.executed === true && !ran.error ? [label.done] : []
  })
  const templateId = record(outcome.reply)?.templateId
  const label = templateLabel(typeof templateId === 'string' ? templateId : null)
  const sent = label ? [`Sent: ${label}`] : []
  const parts = [...done, ...sent]
  return parts.length > 0 ? parts.join(' · ') : nothing
}

export type PlannedAction = { name: string; warning: string }

export function plannedActions(outcome: unknown): PlannedAction[] {
  const actions = record(outcome)?.actions
  return (Array.isArray(actions) ? actions : []).flatMap((action) => {
    const found = record(action)
    const name = found?.name
    if (typeof name !== 'string' || found?.executed !== false) return []
    const label = ACTION_LABELS[name]
    return label ? [{ name, warning: label.planned }] : []
  })
}

export function waitingSince(found: InboxCase): Date {
  return found.oldestDecisionAt ?? found.draftedAt ?? found.updatedAt
}

export function holdsUnsentDecision(
  found: Pick<InboxCase, 'draftedAt' | 'draftTemplateId'>
): boolean {
  return (
    found.draftedAt !== null && found.draftTemplateId?.startsWith(DECISION_REPLY_PREFIX) === true
  )
}

function byUrgencyThenWait(a: InboxCase, b: InboxCase): number {
  const urgent = Number(isUrgent(b)) - Number(isUrgent(a))
  if (urgent !== 0) return urgent
  const unsent = Number(holdsUnsentDecision(b)) - Number(holdsUnsentDecision(a))
  return unsent !== 0 ? unsent : waitingSince(a).getTime() - waitingSince(b).getTime()
}

export function isFlagged(found: InboxCase): boolean {
  if (isUrgent(found) || holdsUnsentDecision(found)) return true
  if (found.decisions > 0) return false
  if (found.handOffs > 0 || found.draftedAt !== null) return true
  if (found.status === 'NEEDS_HUMAN') return true
  return handOffReason(found) !== null && found.status !== 'WAITING_PATIENT'
}

export type ActiveTab = Exclude<InboxTab, 'closed' | 'gaps'>

export function activeTab(found: InboxCase): ActiveTab {
  if (isFlagged(found)) return 'flagged'
  return found.status === 'WAITING_PATIENT' ? 'patient' : 'open'
}

export function bucketActive(cases: InboxCase[]): Record<ActiveTab, InboxCase[]> {
  const buckets: Record<ActiveTab, InboxCase[]> = { flagged: [], open: [], patient: [] }
  for (const found of cases) buckets[activeTab(found)].push(found)
  buckets.flagged.sort(byUrgencyThenWait)
  return buckets
}

export function waitingOnJason(cases: InboxCase[]): InboxCase[] {
  return cases.filter((found) => found.decisions > 0)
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

export function guessedOrder(proposed: unknown): boolean {
  return record(proposed)?.orderGuess === true
}
