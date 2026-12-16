import type { InboxCase } from '@/db/support-inbox'
import type { Outcome } from './types'

export const INBOX_TABS = ['jason', 'flagged', 'patient', 'open', 'closed', 'gaps'] as const

export type InboxTab = (typeof INBOX_TABS)[number]

export const TAB_LABELS: Record<InboxTab, string> = {
  jason: 'Needs Jason',
  flagged: 'Flagged',
  patient: 'Waiting on patient',
  open: 'Open',
  closed: 'Closed',
  gaps: 'Knowledge gaps',
}

export function parseTab(value: string | undefined): InboxTab {
  return INBOX_TABS.find((tab) => tab === value) ?? 'jason'
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function handOffReason(found: Pick<InboxCase, 'lastOutcome'>): string | null {
  const reason = record(record(found.lastOutcome)?.toJason)?.reason
  return typeof reason === 'string' ? reason : null
}

export function isUrgent(found: Pick<InboxCase, 'lastOutcome'>): boolean {
  return handOffReason(found) === 'emergency'
}

export function caseTag(found: Pick<InboxCase, 'lastOutcome'>): string | null {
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
  if (reason) parts.push(`handed off: ${reason}`)
  return parts.length > 0 ? parts.join(' · ') : 'No action'
}

export function needsJason(found: InboxCase): boolean {
  return (
    found.status === 'WAITING_DOCTOR' || found.status === 'NEEDS_HUMAN' || found.draftedAt !== null
  )
}

export function waitingSince(found: InboxCase): Date {
  return found.oldestUndecidedAt ?? found.draftedAt ?? found.updatedAt
}

function byUrgencyThenWait(a: InboxCase, b: InboxCase): number {
  const urgent = Number(isUrgent(b)) - Number(isUrgent(a))
  return urgent !== 0 ? urgent : waitingSince(a).getTime() - waitingSince(b).getTime()
}

export type ActiveBuckets = Record<Exclude<InboxTab, 'closed' | 'gaps'>, InboxCase[]>

export function bucketActive(cases: InboxCase[]): ActiveBuckets {
  const jason = cases.filter(needsJason).sort(byUrgencyThenWait)
  return {
    jason,
    flagged: cases.filter((found) => handOffReason(found) !== null).sort(byUrgencyThenWait),
    patient: cases.filter((found) => !needsJason(found) && found.status === 'WAITING_PATIENT'),
    open: cases.filter((found) => !needsJason(found) && found.status === 'OPEN'),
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
