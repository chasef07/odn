import { describe, expect, it } from 'vitest'
import type { SnapshotOrder } from '@/db/patient-snapshot'
import {
  CONTEXT_MS,
  lastOrderEmail,
  withPatientContext,
  type EarlierCase,
} from '../patient-context'

const received = new Date('2026-12-20T15:00:00.000Z')
const before = (ms: number) => new Date(received.getTime() - ms)

function order(change: Partial<SnapshotOrder> = {}): SnapshotOrder {
  return {
    id: '914645e0-0000-4000-8000-000000000001',
    email: 'pat@example.com',
    status: 'APPROVED',
    createdAt: before(CONTEXT_MS),
    notePurpose: 'work',
    state: 'CA',
    firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
    reviewedAt: null,
    maybeReason: null,
    maybeApprovedDays: null,
    maybeEmailSentAt: null,
    approvalEmailSentAt: null,
    denialReason: null,
    denialEmailSentAt: null,
    refundedAt: null,
    ...change,
  }
}

function context(orders: SnapshotOrder[], earlier: EarlierCase[] = []) {
  const snapshot = { email: 'pat@example.com', orders, openCases: [] }
  return {
    history: withPatientContext([], snapshot, earlier, received),
    last: lastOrderEmail(snapshot, received),
  }
}

describe('order emails in the history', () => {
  it('lists every email of every order, oldest first, without a reference number', () => {
    const { history, last } = context([
      order({
        maybeReason: 'UNDER_18',
        maybeEmailSentAt: before(5000),
        approvalEmailSentAt: before(1000),
      }),
      order({ denialReason: 'Other', denialEmailSentAt: before(3000) }),
      order({ maybeReason: 'INTERNAL_ONLY', maybeEmailSentAt: before(4000) }),
    ])

    expect(history.map((message) => message.text)).toEqual([
      expect.stringContaining('authorization from a parent or guardian'),
      expect.stringContaining('the doctor is still reviewing the request for'),
      expect.stringMatching(/was denied\. Reason on record: Other\.\]$/),
      expect.stringContaining('we emailed the current note, covering'),
    ])
    expect(history.every((message) => message.from === 'us')).toBe(true)
    expect(history.some((message) => message.text.includes('#'))).toBe(false)
    expect(last).toBe('approval')
  })

  it('leaves out an email older than the window or sent after the patient wrote', () => {
    expect(context([order({ approvalEmailSentAt: before(CONTEXT_MS + 1) })])).toEqual({
      history: [],
      last: null,
    })
    expect(context([order({ approvalEmailSentAt: before(-1) })]).history).toEqual([])
    expect(context([order({ approvalEmailSentAt: before(CONTEXT_MS) })]).history).toHaveLength(1)
    expect(context([order({ denialEmailSentAt: before(0) })]).last).toBe('denial')
  })
})

describe('earlier cases in the history', () => {
  const earlier: EarlierCase = {
    createdAt: before(9000),
    status: 'CLOSED',
    topic: 'dates_wrong',
    requests: [
      { kind: 'DATES', status: 'APPROVED' },
      { kind: 'REVIEW', status: 'APPROVED' },
      { kind: 'REFUND', status: 'PENDING' },
    ],
    lastReply: { templateId: null, byTeam: true },
  }

  it('says what was asked, decided and answered', () => {
    expect(context([], [earlier]).history).toEqual([
      {
        from: 'us',
        sentAt: before(9000).toISOString(),
        text: '[Our record, not a message: another email conversation with this patient, closed. Topic: Dates on the note are wrong. Requests: date change approved, refund waiting on the doctor. Our last reply: written by a person on our team.]',
      },
    ])
  })

  it('says only what is known', () => {
    const bare = { ...earlier, status: 'OPEN' as const, topic: null, requests: [], lastReply: null }
    expect(context([], [bare]).history[0].text).toBe(
      '[Our record, not a message: another email conversation with this patient, still open. Topic: unknown.]'
    )
  })
})
