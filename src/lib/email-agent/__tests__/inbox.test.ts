import { describe, expect, it } from 'vitest'
import type { InboxCase } from '@/db/support-inbox'
import {
  bucketActive,
  caseTag,
  handOffReason,
  lastAgentAction,
  parseTab,
  requestChanges,
  storedOutcome,
  waitingSince,
} from '../inbox'

const base = new Date('2026-12-01T15:00:00.000Z')
const t = (minute: number) => new Date(base.getTime() + minute * 60000)

function found(id: string, change: Partial<InboxCase> = {}): InboxCase {
  return {
    id,
    channel: 'EMAIL',
    status: 'OPEN',
    patientEmail: `${id}@example.com`,
    submissionId: null,
    draftSubject: null,
    draftBody: null,
    draftedAt: null,
    closedAt: null,
    createdAt: t(0),
    updatedAt: t(1),
    lastFrom: null,
    lastDirection: null,
    lastBody: null,
    lastSentAt: null,
    lastOutcome: null,
    undecided: 0,
    oldestUndecidedAt: null,
    ...change,
  }
}

const handedOff = (reason: string) => ({ toJason: { reason } })

describe('bucketActive', () => {
  it('puts doctor waits, take-overs and drafts in Needs Jason, urgent first then longest waiting', () => {
    const cases = [
      found('doctor', {
        status: 'WAITING_DOCTOR',
        updatedAt: t(5),
        lastOutcome: handedOff('no workflow'),
      }),
      found('draft', { status: 'WAITING_PATIENT', draftedAt: t(3) }),
      found('taken', { status: 'NEEDS_HUMAN', updatedAt: t(9), oldestUndecidedAt: t(2) }),
      found('urgent', {
        status: 'WAITING_DOCTOR',
        updatedAt: t(30),
        lastOutcome: handedOff('emergency'),
      }),
      found('patient', { status: 'WAITING_PATIENT' }),
      found('open', { status: 'OPEN' }),
    ]

    const buckets = bucketActive(cases)

    expect(buckets.jason.map((c) => c.id)).toEqual(['urgent', 'taken', 'draft', 'doctor'])
    expect(buckets.flagged.map((c) => c.id)).toEqual(['urgent', 'doctor'])
    expect(buckets.patient.map((c) => c.id)).toEqual(['patient'])
    expect(buckets.open.map((c) => c.id)).toEqual(['open'])
  })

  it('waits from the oldest undecided request, else the draft, else the last update', () => {
    expect(waitingSince(found('a', { oldestUndecidedAt: t(2), draftedAt: t(3) }))).toEqual(t(2))
    expect(waitingSince(found('a', { draftedAt: t(3) }))).toEqual(t(3))
    expect(waitingSince(found('a'))).toEqual(t(1))
  })
})

describe('reading the last agent turn', () => {
  const outcome = {
    intent: { tag: 'refund_request' },
    workflow: { tag: 'note_status' },
    actions: [{ name: 'resend_note' }],
    queue: { kind: 'DATES' },
    reply: { templateId: 'note_resent' },
    toJason: { reason: 'submission MANUAL' },
  }

  it('names the workflow tag, falling back to the classified tag', () => {
    expect(caseTag(found('a', { lastOutcome: outcome }))).toBe('note_status')
    expect(caseTag(found('a', { lastOutcome: { intent: { tag: 'refund_request' } } }))).toBe(
      'refund_request'
    )
    expect(caseTag(found('a'))).toBeNull()
  })

  it('summarises the actions, queue item, reply or draft and hand-off', () => {
    expect(lastAgentAction(found('a', { lastOutcome: outcome }))).toBe(
      'resend_note · queued DATES · replied note_resent · handed off: submission MANUAL'
    )
    expect(lastAgentAction(found('a', { lastOutcome: outcome, draftedAt: t(1) }))).toContain(
      'drafted note_resent'
    )
    expect(lastAgentAction(found('a', { lastOutcome: { actions: [] } }))).toBe('No action')
    expect(lastAgentAction(found('a'))).toBe('No agent turn yet')
    expect(handOffReason(found('a', { lastOutcome: { toJason: null } }))).toBeNull()
  })

  it('accepts only a stored outcome with a safety score, an intent verdict and actions', () => {
    const intent = { tag: 'note_status', probabilities: { note_status: 0.9 } }
    expect(storedOutcome({ safety: { emergency: 0 }, intent, actions: [] })).not.toBeNull()
    expect(storedOutcome({ safety: { emergency: 0 }, intent: null, actions: [] })).not.toBeNull()
    expect(storedOutcome({ safety: {}, intent: null, actions: [] })).toBeNull()
    expect(
      storedOutcome({ safety: { emergency: 0 }, intent: { tag: 'x' }, actions: [] })
    ).toBeNull()
    expect(storedOutcome({ safety: { emergency: 0 }, actions: [] })).toBeNull()
    expect(storedOutcome({ reply: 'x' })).toBeNull()
    expect(storedOutcome(null)).toBeNull()
  })
})

describe('requestChanges', () => {
  it('shows the note dates and diagnosis before and after', () => {
    const order = { firstDayOff: '2026-12-01', lastDayOff: '2026-12-02' }

    expect(
      requestChanges({ firstDay: '2026-12-01', lastDay: '2026-12-05', diagnosis: 'Flu' }, order)
    ).toEqual([
      { label: 'First day off', before: '2026-12-01', after: '2026-12-01' },
      { label: 'Last day off', before: '2026-12-02', after: '2026-12-05' },
      { label: 'Diagnosis', before: 'not on the note', after: 'Flu' },
    ])
    expect(requestChanges({ lastDay: '2026-12-05' }, null)).toEqual([
      { label: 'Last day off', before: 'unknown', after: '2026-12-05' },
    ])
    expect(requestChanges({ reason: 'x' }, order)).toEqual([])
  })
})

describe('parseTab', () => {
  it('defaults to Needs Jason', () => {
    expect(parseTab('gaps')).toBe('gaps')
    expect(parseTab('nope')).toBe('jason')
    expect(parseTab(undefined)).toBe('jason')
  })
})
