import { describe, expect, it } from 'vitest'
import type { InboxCase } from '@/db/support-inbox'
import {
  bucketActive,
  caseLine,
  handOffReason,
  needsALook,
  parseTab,
  plannedActions,
  requestChanges,
  storedOutcome,
  waitingOnJason,
  waitingSince,
} from '../inbox'
import { caseStatusLabel } from '../labels'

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
    draftTemplateId: null,
    closedAt: null,
    createdAt: t(0),
    updatedAt: t(1),
    lastFrom: null,
    lastDirection: null,
    lastBody: null,
    lastSentAt: null,
    lastOutcome: null,
    decisions: 0,
    oldestDecisionAt: null,
    handOffs: 0,
    reviewReason: null,
    ...change,
  }
}

const handedOff = (reason: string) => ({ toJason: { reason } })

describe('bucketActive', () => {
  it('flags hand-offs, held suggestions and taken-over cases, urgent first, and sorts the rest into Open and Waiting on patient', () => {
    const cases = [
      found('decision', { status: 'WAITING_DOCTOR', decisions: 1, oldestDecisionAt: t(4) }),
      found('handoff', {
        status: 'WAITING_DOCTOR',
        updatedAt: t(5),
        lastOutcome: handedOff('no workflow'),
      }),
      found('urgent', {
        status: 'WAITING_DOCTOR',
        updatedAt: t(30),
        lastOutcome: handedOff('emergency'),
      }),
      found('draft', { status: 'OPEN', draftedAt: t(3) }),
      found('asked', { status: 'WAITING_PATIENT', lastOutcome: handedOff('no workflow') }),
      found('held', { status: 'WAITING_DOCTOR', handOffs: 1, updatedAt: t(7) }),
      found('taken', { status: 'NEEDS_HUMAN', updatedAt: t(40) }),
      found('open', { status: 'OPEN' }),
    ]

    const buckets = bucketActive(cases)
    expect(buckets.flagged.map((c) => c.id)).toEqual([
      'urgent',
      'draft',
      'handoff',
      'held',
      'taken',
    ])
    expect(buckets.open.map((c) => c.id)).toEqual(['decision', 'open'])
    expect(buckets.patient.map((c) => c.id)).toEqual(['asked'])
    expect(waitingOnJason(cases).map((c) => c.id)).toEqual(['decision'])
  })

  it('keeps a case with a decision for Jason out of Flagged, unless it is an emergency', () => {
    const decided = { status: 'WAITING_DOCTOR' as const, decisions: 1, oldestDecisionAt: t(4) }
    const cases = [
      found('suggested', { ...decided, draftedAt: t(3) }),
      found('review', { ...decided, handOffs: 1 }),
      found('taken', { ...decided, status: 'NEEDS_HUMAN' }),
      found('handedOff', { ...decided, lastOutcome: handedOff('no workflow') }),
      found('urgent', { ...decided, lastOutcome: handedOff('emergency') }),
    ]

    const buckets = bucketActive(cases)
    expect(buckets.flagged.map((c) => c.id)).toEqual(['urgent'])
    expect(buckets.open.map((c) => c.id)).toEqual(['suggested', 'review', 'taken', 'handedOff'])
    expect(waitingOnJason(cases)).toHaveLength(5)
  })

  it("puts a closed case with Jason's unsent reply in Flagged, after urgent cases and before older flags", () => {
    const unsent = found('unsent', {
      status: 'CLOSED',
      closedAt: t(30),
      updatedAt: t(30),
      draftSubject: 'Re: dates',
      draftBody: 'Unfortunately the doctor is not able to change the dates.',
      draftedAt: t(30),
      draftTemplateId: 'decision_dates_declined',
    })
    const cases = [
      found('older', { draftedAt: t(2), draftTemplateId: 'ask_reference' }),
      unsent,
      found('urgent', { lastOutcome: handedOff('emergency') }),
      found('decisionToo', {
        ...unsent,
        id: 'decisionToo',
        status: 'WAITING_DOCTOR',
        closedAt: null,
        decisions: 1,
        oldestDecisionAt: t(40),
      }),
    ]

    expect(bucketActive(cases).flagged.map((c) => c.id)).toEqual([
      'urgent',
      'unsent',
      'decisionToo',
      'older',
    ])
    expect(caseLine(unsent)).toBe("Email not sent: Jason's reply (dates cannot change)")
    expect(caseLine(cases[3])).toBe("Email not sent: Jason's reply (dates cannot change)")
  })

  it('waits from the oldest decision, else the draft, else the last update', () => {
    expect(waitingSince(found('a', { oldestDecisionAt: t(2), draftedAt: t(3) }))).toEqual(t(2))
    expect(waitingSince(found('a', { draftedAt: t(3) }))).toEqual(t(3))
    expect(waitingSince(found('a'))).toEqual(t(1))
  })
})

describe('needsALook', () => {
  it('maps hand-off reasons to human-readable labels', () => {
    const cases = [
      ['emergency', 'Emergency'],
      [
        'import failed 3 times: extract: No output generated.',
        'The agent could not read this email',
      ],
      [
        'the import stopped part way; check the case before replying',
        'The agent stopped part way: check what was sent',
      ],
      ['unauthenticated sender: dmarc=fail', 'Sender not verified'],
      [
        'a@example.com wrote on a thread that belongs to another patient',
        'Someone else wrote on this thread',
      ],
      ['reply not delivered: Not sent', "The agent's reply was not delivered"],
      ['knowledge gap', 'Not in knowledge base'],
      ['knowledge base cannot answer', 'Not in knowledge base'],
      [
        'generated reply refused: forbidden phrase \\bapproved\\b',
        'Reply blocked: mentioned a status not on record',
      ],
      [
        'generated reply refused: number 30 is not in the sources',
        'Reply blocked: used a number not on record',
      ],
      ['generated reply refused: banned promise', "Reply blocked: promised something we can't"],
      ['note_status at 0.41 is below its threshold 0.6', 'Unsure what the patient wants'],
      ['still unclear after a clarifying question: no workflow', 'Still unclear after asking'],
      ['submission not found', 'Order not found on record'],
      ['agent reply held for review', 'Agent held its reply for you'],
      [
        'patient already answered ask_which_submission and is still not matched',
        'Patient answered, but no order matched',
      ],
      ['patient named 2 requests: #914645E0, #A1B2C3D4', 'Patient named several orders'],
      [
        'note email failed: resend the note from the order page',
        "The new note's email failed: resend it",
      ],
      [
        'patient gave a corrected email address: check the order is theirs before changing it',
        'Wrong email address',
      ],
      [
        'patient gave a corrected email address, but no order with another address was found',
        'Wrong email address, and no order found',
      ],
      [
        'already asked ask_extension_day and the answer is still missing',
        'Still unclear after asking',
      ],
      ['patient mentions a refund but is not asking for one', 'Mentions a refund'],
      ['patient is under 18', 'Patient is under 18'],
      ['submission DENIED', 'Check the order status'],
    ] as const
    for (const [reason, label] of cases) {
      expect(needsALook(reason)).toBe(`Needs a look: ${label}`)
    }
    expect(needsALook('something new')).toBe('Needs a look')
  })

  it('leads a flagged row with the reason of its open hand-off, not the last reply', () => {
    const sent = { actions: [], reply: { templateId: 'request_pending' } }
    expect(
      caseLine(
        found('a', {
          status: 'WAITING_DOCTOR',
          lastOutcome: sent,
          handOffs: 1,
          reviewReason: 'patient wrote while the case is WAITING_DOCTOR',
        })
      )
    ).toBe('Needs a look: Patient wrote while waiting on Jason')
    expect(
      caseLine(
        found('a', {
          status: 'WAITING_PATIENT',
          lastOutcome: { actions: [], ...handedOff('no workflow') },
          handOffs: 1,
          reviewReason: 'knowledge gap',
        })
      )
    ).toBe('Needs a look: Not in knowledge base')
    expect(
      caseLine(
        found('a', {
          lastOutcome: { actions: [], ...handedOff('emergency') },
          reviewReason: 'knowledge gap',
        })
      )
    ).toBe('Needs a look: Emergency')
    expect(caseLine(found('a', { status: 'NEEDS_HUMAN', lastOutcome: sent }))).toBe(
      'Needs a look: Taken over by the team'
    )
  })

  it("says Jason's decision email was not sent, not that the agent suggests it", () => {
    expect(
      caseLine(
        found('a', {
          status: 'CLOSED',
          draftedAt: t(1),
          draftTemplateId: 'decision_refund_declined',
          lastOutcome: { actions: [], ...handedOff('no workflow') },
        })
      )
    ).toBe("Email not sent: Jason's reply (refund declined)")
  })

  it('never shows the raw reason in the case line', () => {
    expect(
      caseLine(found('a', { lastOutcome: { actions: [], ...handedOff('knowledge gap') } }))
    ).toBe('Needs a look: Not in knowledge base')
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

  it('says in plain words what waits on the team or what the agent did', () => {
    expect(caseLine(found('a', { lastOutcome: outcome, decisions: 1 }))).toBe(
      'Waiting on your decision: date change'
    )
    expect(caseLine(found('a', { lastOutcome: { queue: { kind: 'REVIEW' } }, decisions: 1 }))).toBe(
      'Waiting on your decision'
    )
    expect(caseLine(found('a', { lastOutcome: outcome }))).toBe(
      'Needs a look: Check the order status'
    )
    expect(
      caseLine(found('a', { lastOutcome: outcome, status: 'WAITING_PATIENT', draftedAt: t(1) }))
    ).toBe('Not answered')
    expect(
      caseLine(found('a', { draftedAt: t(1), draftTemplateId: 'ask_reference', lastOutcome: null }))
    ).toBe('Not answered. Agent suggests: asked for the reference number')
    const sent = {
      actions: [
        { name: 'resendNote', executed: true },
        { name: 'reissueNote', executed: false },
        { name: 'resendNote', executed: true, error: 'failed' },
      ],
      reply: { templateId: 'note_resent' },
    }
    expect(caseLine(found('a', { lastOutcome: sent }))).toBe('Resent the note · Sent: note resent')
    expect(caseLine(found('a', { lastOutcome: { actions: [] } }))).toBe(
      'No reply from the agent yet'
    )
    expect(caseLine(found('a'))).toBe('No reply from the agent yet')
    expect(caseLine(found('a', { status: 'CLOSED' }))).toBe('Closed without an agent reply')
    expect(caseLine(found('a', { status: 'CLOSED', lastOutcome: { actions: [] } }))).toBe(
      'Closed without an agent reply'
    )
    expect(handOffReason(found('a', { lastOutcome: { toJason: null } }))).toBeNull()
  })

  it('warns about each action the reply promises but the agent did not run', () => {
    expect(
      plannedActions({
        actions: [
          { name: 'resendNote', executed: false },
          { name: 'reissueNote', executed: true },
          { name: 'unknown', executed: false },
        ],
      })
    ).toEqual([
      {
        name: 'resendNote',
        warning: 'This reply says the note was resent, but the agent did not resend it.',
      },
    ])
    expect(plannedActions(null)).toEqual([])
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
  it('defaults to Flagged', () => {
    expect(parseTab('gaps')).toBe('gaps')
    expect(parseTab('drafts')).toBe('flagged')
    expect(parseTab(undefined)).toBe('flagged')
  })
})

describe('caseStatusLabel', () => {
  it('says waiting on the doctor only while a decision is open for Jason', () => {
    expect(caseStatusLabel('WAITING_DOCTOR', 1)).toBe('Waiting on the doctor')
    expect(caseStatusLabel('WAITING_DOCTOR', 0)).toBe('Waiting on the team')
    expect(caseStatusLabel('OPEN', 0)).toBe('Open')
  })
})
