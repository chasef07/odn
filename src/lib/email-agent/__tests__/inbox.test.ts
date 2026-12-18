import { describe, expect, it } from 'vitest'
import type { InboxCase } from '@/db/support-inbox'
import type { SupportCaseMessage } from '@/db/types'
import {
  bucketActive,
  caseLine,
  caseTag,
  flaggedReply,
  handOffLabel,
  handOffReason,
  parseTab,
  plannedActions,
  requestChanges,
  storedOutcome,
  waitingOnJason,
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
    ...change,
  }
}

const handedOff = (reason: string) => ({ toJason: { reason } })

describe('bucketActive', () => {
  it('splits what needs Jason into decisions, flagged hand-offs and drafts, urgent first', () => {
    const cases = [
      found('decision', {
        status: 'WAITING_DOCTOR',
        decisions: 1,
        oldestDecisionAt: t(4),
        draftedAt: t(2),
      }),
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
      found('later-draft', { status: 'OPEN', draftedAt: t(1) }),
      found('asked', { status: 'WAITING_PATIENT', lastOutcome: handedOff('no workflow') }),
      found('held', { status: 'WAITING_DOCTOR', handOffs: 1, updatedAt: t(7) }),
      found('taken', { status: 'NEEDS_HUMAN' }),
      found('open', { status: 'OPEN' }),
    ]

    const buckets = bucketActive(cases)
    const ids = (tab: keyof typeof buckets) => buckets[tab].map((c) => c.id)

    expect(ids('decisions')).toEqual(['decision'])
    expect(ids('flagged')).toEqual(['urgent', 'handoff', 'held'])
    expect(ids('drafts')).toEqual(['later-draft', 'draft'])
    expect(ids('patient')).toEqual(['asked'])
    expect(ids('open')).toEqual(['taken', 'open'])
    expect(waitingOnJason(buckets).map((c) => c.id)).toEqual([
      'decision',
      'later-draft',
      'draft',
      'urgent',
      'handoff',
      'held',
    ])
  })

  it('waits from the oldest decision, else the draft, else the last update', () => {
    expect(waitingSince(found('a', { oldestDecisionAt: t(2), draftedAt: t(3) }))).toEqual(t(2))
    expect(waitingSince(found('a', { draftedAt: t(3) }))).toEqual(t(3))
    expect(waitingSince(found('a'))).toEqual(t(1))
  })
})

describe('handOffLabel', () => {
  it.each([
    ['emergency', 'Emergency'],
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
    ['something new', 'Needs a look'],
  ])('reads %s as %s', (reason, label) => {
    expect(handOffLabel(reason)).toBe(label)
  })

  it('never shows the raw reason in the case line', () => {
    expect(
      caseLine(found('a', { lastOutcome: { actions: [], ...handedOff('knowledge gap') } }))
    ).toBe('Needs a look: Not in knowledge base')
  })
})

const NO_DRAFT = { draftBody: null, draftTemplateId: null }

describe('flaggedReply', () => {
  const message = (id: string, change: Partial<SupportCaseMessage>): SupportCaseMessage => ({
    id,
    caseId: 'case',
    direction: 'OUTBOUND',
    from: 'OnlineDoctorNote Support',
    subject: 'Re: note',
    body: id,
    sentAt: t(0),
    outcome: null,
    writtenBy: null,
    templateId: null,
    createdAt: t(0),
    ...change,
  })
  const turn = { workflow: { tag: 'note_status' }, reply: { templateId: 'note_resent' } }
  const messages = [
    message('in', { direction: 'INBOUND', from: 'pat@example.com', outcome: turn }),
    message('sent', {}),
    message('team', { from: 'Jason (OnlineDoctorNote)' }),
    message('edited', { writtenBy: 'doc@example.com' }),
  ]

  it('reads a sent agent reply with the turn that wrote it', () => {
    expect(flaggedReply(NO_DRAFT, messages, 'sent')).toEqual({
      messageId: 'sent',
      replyBody: 'sent',
      tag: 'note_status',
      templateId: 'note_resent',
    })
  })

  it('reads the draft with the latest turn', () => {
    expect(
      flaggedReply({ draftBody: 'Draft text', draftTemplateId: null }, messages, null)
    ).toEqual({
      messageId: null,
      replyBody: 'Draft text',
      tag: 'note_status',
      templateId: 'note_resent',
    })
  })

  it('prefers the template stored on the draft or the sent message', () => {
    const draft = { draftBody: 'Draft text', draftTemplateId: 'decision_note_updated' }
    expect(flaggedReply(draft, messages, null)?.templateId).toBe('decision_note_updated')
    const stored = [...messages, message('decided', { templateId: 'decision_refund_issued' })]
    expect(flaggedReply(NO_DRAFT, stored, 'decided')?.templateId).toBe('decision_refund_issued')
  })

  it('refuses a team reply, a patient message, an unknown id and a missing draft', () => {
    expect(flaggedReply(NO_DRAFT, messages, 'team')).toBeNull()
    expect(flaggedReply(NO_DRAFT, messages, 'in')).toBeNull()
    expect(flaggedReply(NO_DRAFT, messages, 'nope')).toBeNull()
    expect(flaggedReply(NO_DRAFT, messages, 'edited')).toBeNull()
    expect(flaggedReply(NO_DRAFT, messages, null)).toBeNull()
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

  it('says in plain words what waits on the team or what the agent did', () => {
    expect(caseLine(found('a', { lastOutcome: outcome, decisions: 1 }))).toBe(
      'Waiting on your decision: date change'
    )
    expect(caseLine(found('a', { lastOutcome: { queue: { kind: 'REVIEW' } }, decisions: 1 }))).toBe(
      'Waiting on your decision'
    )
    expect(caseLine(found('a', { lastOutcome: outcome }))).toBe(
      'Needs a look: Order status needs a look'
    )
    expect(
      caseLine(found('a', { lastOutcome: outcome, status: 'WAITING_PATIENT', draftedAt: t(1) }))
    ).toBe('Draft ready')
    expect(
      caseLine(found('a', { draftedAt: t(1), draftTemplateId: 'ask_reference', lastOutcome: null }))
    ).toBe('Draft ready: asked for the reference number')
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
  it('defaults to Needs Jason', () => {
    expect(parseTab('gaps')).toBe('gaps')
    expect(parseTab('nope')).toBe('decisions')
    expect(parseTab(undefined)).toBe('decisions')
  })
})
