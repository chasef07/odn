import { beforeEach, describe, expect, it, vi } from 'vitest'
import { knowledgeFakes, reissueFakes } from './reissue-fakes'
import type { SupportCase, SupportCaseMessage } from '@/db/types'
import { parseInstant, type Instant } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import {
  AGENT_SENDER,
  RECORDED_SENDER,
  caseStep,
  draftsReply,
  handleCaseMessage,
  stepAfterDraft,
  toHistory,
  type CaseMessage,
} from '../cases'
import { NO_DETAILS } from '../extract-request'
import type { TemplateId } from '../templates'
import type { Outcome, WorkflowDeps } from '../types'

const db = vi.hoisted(() => ({
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  listCaseChangeRequests: vi.fn(),
  recordCaseTurn: vi.fn(),
  recordKnowledgeGap: vi.fn(),
  autoSendOverride: vi.fn(),
}))

vi.mock('@/db/support-cases', () => ({
  findSupportCase: db.findSupportCase,
  listCaseMessages: db.listCaseMessages,
  listCaseChangeRequests: db.listCaseChangeRequests,
}))

vi.mock('@/db/support-case-lifecycle', () => ({ recordCaseTurn: db.recordCaseTurn }))
vi.mock('@/db/knowledge-gaps', () => ({ recordKnowledgeGap: db.recordKnowledgeGap }))
vi.mock('@/db/email-agent-auto-send', () => ({ autoSendOverride: db.autoSendOverride }))

const SENDER = 'pat.example@example.com'
const NOW = '2026-12-07T15:05:00.000Z'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: ['note_status', 'technical_issue'],
}

const MESSAGE: CaseMessage = {
  gmailMessageId: 'msg_2',
  threadId: 'thread_1',
  from: `Pat Example <${SENDER.toUpperCase()}>`,
  subject: 'Re: Where is my note?',
  bodyText: 'My date of birth is 1990-01-01.',
  receivedAt: '2026-12-07T15:00:00.000Z',
  lastSystemEmail: null,
}

function at(value: string): Instant {
  const instant = parseInstant(value)
  if (!instant) throw new Error(`bad instant ${value}`)
  return instant
}

const CASE: SupportCase = {
  id: 'case_1',
  channel: 'EMAIL',
  status: 'WAITING_PATIENT',
  patientEmail: SENDER,
  submissionId: null,
  draftSubject: null,
  draftBody: null,
  draftedAt: null,
  closedAt: null,
  createdAt: at('2026-12-07T14:00:00.000Z'),
  updatedAt: at('2026-12-07T14:01:00.000Z'),
}

function stored(change: Partial<SupportCaseMessage>): SupportCaseMessage {
  return {
    id: 'm',
    caseId: CASE.id,
    direction: 'INBOUND',
    from: SENDER,
    subject: 'Where is my note? #914645E0',
    body: 'I have not received my note.',
    sentAt: at('2026-12-07T14:00:00.000Z'),
    outcome: null,
    writtenBy: null,
    createdAt: at('2026-12-07T14:00:00.000Z'),
    ...change,
  }
}

const EARLIER = [
  stored({ id: 'm1' }),
  stored({
    id: 'm2',
    direction: 'OUTBOUND',
    from: AGENT_SENDER,
    body: 'Could you send your date of birth?',
    sentAt: at('2026-12-07T14:01:00.000Z'),
  }),
]

const HISTORY = [
  {
    from: 'patient',
    text: 'Subject: Where is my note? #914645E0\n\nI have not received my note.',
    sentAt: '2026-12-07T14:00:00.000Z',
  },
  { from: 'us', text: 'Could you send your date of birth?', sentAt: '2026-12-07T14:01:00.000Z' },
]

const INBOUND = {
  from: MESSAGE.from,
  subject: MESSAGE.subject,
  body: MESSAGE.bodyText,
  sentAt: at(MESSAGE.receivedAt),
}

function verdict(tag: IntentTag) {
  const probabilities = Object.fromEntries(INTENT_TAGS.map((other) => [other, 0.01])) as Record<
    IntentTag,
    number
  >
  probabilities[tag] = 0.9
  return { tag, probabilities, model: 'telnyx/decision-flash' }
}

function fakeDeps(tag: IntentTag = 'note_status') {
  return {
    checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'telnyx/decision-flash' })),
    classifyIntent: vi.fn(async () => verdict(tag)),
    extractRequest: vi.fn(async () => NO_DETAILS),
    extract: vi.fn(async () => ({
      reference: null,
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractReplyDetails: vi.fn(async () => ({ followUp: null })),
    ...knowledgeFakes(),
    findSubmissions: vi.fn(async () => []),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => at(NOW)),
    ...reissueFakes(),
  } satisfies WorkflowDeps
}

const RECORDED = {
  supportCase: CASE,
  inbound: stored({}),
  reply: null,
  request: null,
  move: { kind: 'moved' },
}

beforeEach(() => {
  vi.clearAllMocks()
  db.findSupportCase.mockResolvedValue(CASE)
  db.listCaseMessages.mockResolvedValue(EARLIER)
  db.listCaseChangeRequests.mockResolvedValue([])
  db.recordCaseTurn.mockResolvedValue(RECORDED)
  db.autoSendOverride.mockResolvedValue(null)
})

describe('handleCaseMessage: dry-run', () => {
  it('reads the case and returns the outcome but writes nothing', async () => {
    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps(), {
      mode: 'dry-run',
      gate: GATE,
    })

    if (!turn.ok) throw new Error('refused')
    expect(turn).toMatchObject({
      mode: 'dry-run',
      caseId: CASE.id,
      history: HISTORY,
      recorded: null,
    })
    expect(turn.outcome.reply?.templateId).toBe('ask_reference')
    expect(turn.outcome.patientCase).toEqual({ status: 'WAITING_PATIENT' })
    expect(db.recordCaseTurn).not.toHaveBeenCalled()
  })

  it('reads no case for a first message', async () => {
    const turn = await handleCaseMessage(null, MESSAGE, fakeDeps('technical_issue'), {
      mode: 'dry-run',
      gate: GATE,
    })

    if (!turn.ok) throw new Error('refused')
    expect(turn).toMatchObject({ caseId: null, history: [], recorded: null })
    expect(turn.outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'no workflow' })
    expect(db.findSupportCase).not.toHaveBeenCalled()
    expect(db.recordCaseTurn).not.toHaveBeenCalled()
  })
})

describe('handleCaseMessage: history', () => {
  it('gives the classifier the earlier messages before the new one', async () => {
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    const messages = [
      ...HISTORY,
      {
        from: 'patient',
        text: `Subject: ${MESSAGE.subject}\n\n${MESSAGE.bodyText}`,
        sentAt: MESSAGE.receivedAt,
      },
    ]
    expect(deps.checkSafety).toHaveBeenCalledWith({ messages, lastSystemEmail: null })
    expect(deps.classifyIntent).toHaveBeenCalledWith({ messages, lastSystemEmail: null })
  })

  it('gives the extractor the earlier messages', async () => {
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(deps.extract).toHaveBeenCalledWith({
      ...MESSAGE,
      snapshot: expect.anything(),
      history: HISTORY,
      requests: [],
      caseState: { status: 'WAITING_PATIENT', tag: null, lastReply: null },
    })
  })

  it('reads the workflow and reply of the latest stored outcome into the case state', async () => {
    db.listCaseMessages.mockResolvedValue([
      stored({ id: 'm1', outcome: { workflow: { tag: 'refund' }, reply: null } }),
      stored({
        id: 'm2',
        direction: 'OUTBOUND',
        from: AGENT_SENDER,
        outcome: {
          workflow: { tag: 'note_status', by: 'model' },
          reply: { templateId: 'ask_reference' },
        },
      }),
      stored({ id: 'm3', direction: 'OUTBOUND', from: AGENT_SENDER, outcome: null }),
    ])
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(deps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        caseState: { status: 'WAITING_PATIENT', tag: 'note_status', lastReply: 'ask_reference' },
      })
    )
  })

  it('ignores a stored tag or template id that no longer exists', async () => {
    db.listCaseMessages.mockResolvedValue([
      stored({ outcome: { workflow: { tag: 'retired_tag' }, reply: { templateId: 'gone' } } }),
    ])
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(deps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        caseState: { status: 'WAITING_PATIENT', tag: null, lastReply: null },
      })
    )
  })

  it("gives the workflow the case's earlier requests with their status", async () => {
    db.listCaseChangeRequests.mockResolvedValue([
      {
        id: 'req_1',
        caseId: CASE.id,
        submissionId: null,
        kind: 'REFUND',
        proposed: { reason: 'duplicate_charge', details: null },
        summary: 'Refund request: duplicate_charge',
        reason: 'patient asked for a refund',
        status: 'APPROVED',
        decidedBy: 'admin@example.com',
        decidedAt: new Date(0),
        createdAt: new Date(0),
      },
    ])
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(db.listCaseChangeRequests).toHaveBeenCalledWith(CASE.id)
    expect(deps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        requests: [
          {
            kind: 'REFUND',
            proposed: { reason: 'duplicate_charge', details: null },
            status: 'APPROVED',
          },
        ],
      })
    )
  })
})

describe('handleCaseMessage: live', () => {
  it('records a hand-off as a REVIEW request in one write after the models run', async () => {
    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps('technical_issue'), {
      mode: 'live',
      gate: GATE,
    })

    expect(db.recordCaseTurn).toHaveBeenCalledTimes(1)
    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      { caseId: CASE.id },
      {
        at: at(NOW),
        inbound: INBOUND,
        outcome: expect.objectContaining({ toJason: { reason: 'no workflow' } }),
        reply: null,
        request: {
          kind: 'REVIEW',
          submissionId: null,
          proposed: {},
          summary: MESSAGE.subject,
          reason: 'no workflow',
        },
        step: 'awaitDoctor',
        draft: false,
      }
    )
    expect(turn).toMatchObject({ ok: true, caseId: CASE.id, recorded: RECORDED })
  })

  it('opens a case for the sender of a first message and stores the reply', async () => {
    const turn = await handleCaseMessage(null, MESSAGE, fakeDeps(), {
      mode: 'live',
      gate: GATE,
      channel: 'PLAYGROUND',
    })

    expect(db.listCaseMessages).not.toHaveBeenCalled()
    expect(db.listCaseChangeRequests).not.toHaveBeenCalled()
    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      { open: { channel: 'PLAYGROUND', patientEmail: SENDER, submissionId: null } },
      {
        at: at(NOW),
        inbound: INBOUND,
        outcome: expect.objectContaining({ patientCase: { status: 'WAITING_PATIENT' } }),
        reply: {
          from: AGENT_SENDER,
          subject: MESSAGE.subject,
          body: expect.stringContaining("We couldn't match this email"),
          sentAt: at(NOW),
        },
        request: null,
        step: 'awaitPatient',
        draft: false,
      }
    )
    expect(turn).toMatchObject({ ok: true, caseId: CASE.id })
  })

  describe('drafts', () => {
    async function draftFor(opts: { drafts?: boolean } = {}, found: SupportCase = CASE) {
      db.findSupportCase.mockResolvedValue(found)
      await handleCaseMessage(found.id, MESSAGE, fakeDeps(), { mode: 'live', gate: GATE, ...opts })
      return db.recordCaseTurn.mock.calls.at(-1)?.[1].draft
    }

    it('sends a note_status reply at once unless Jason set the tag to drafts', async () => {
      expect(await draftFor()).toBe(false)
      expect(db.autoSendOverride).toHaveBeenCalledWith('note_status')
      db.autoSendOverride.mockResolvedValue(false)
      expect(await draftFor()).toBe(true)
    })

    it('never drafts when the caller turns drafts off', async () => {
      db.autoSendOverride.mockResolvedValue(false)
      expect(await draftFor({ drafts: false })).toBe(false)
      expect(db.autoSendOverride).not.toHaveBeenCalled()
    })

    it('drafts every reply on a case Jason took over, even an auto-send tag', async () => {
      db.autoSendOverride.mockResolvedValue(true)
      expect(await draftFor({}, { ...CASE, status: 'NEEDS_HUMAN' })).toBe(true)
    })

    it('sends the emergency reply at once', async () => {
      const deps = {
        ...fakeDeps(),
        checkSafety: vi.fn(async () => ({ emergency: 0.99, model: 'm' })),
      }
      await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1]).toMatchObject({
        draft: false,
        outcome: expect.objectContaining({ toJason: { reason: 'emergency' } }),
      })
    })
  })

  it('records a knowledge gap on the case only in live mode', async () => {
    const deps = { ...fakeDeps('general_question'), judgeKnowledge: vi.fn(async () => 0.1) }
    const gate = { ...GATE, enabled: ['general_question' as const] }

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate })
    expect(db.recordKnowledgeGap).not.toHaveBeenCalled()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate })
    expect(db.recordKnowledgeGap).toHaveBeenCalledExactlyOnceWith({
      caseId: CASE.id,
      question: MESSAGE.bodyText,
      at: at(NOW),
    })
  })

  it('records no knowledge gap for a turn without one', async () => {
    await handleCaseMessage(CASE.id, MESSAGE, fakeDeps(), { mode: 'live', gate: GATE })
    expect(db.recordKnowledgeGap).not.toHaveBeenCalled()
  })

  it('writes nothing when a model call fails, so a retry starts clean', async () => {
    const deps = fakeDeps()
    deps.classifyIntent.mockRejectedValue(new Error('model down'))

    await expect(
      handleCaseMessage(null, MESSAGE, deps, { mode: 'live', gate: GATE })
    ).rejects.toThrow('model down')
    expect(db.recordCaseTurn).not.toHaveBeenCalled()
  })

  it('records the executed actions and surfaces a refused status move', async () => {
    const refused = {
      ...RECORDED,
      move: { kind: 'refused', refusal: { reason: 'status', status: 'CLOSED' } },
    }
    db.recordCaseTurn.mockResolvedValue(refused)

    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps(), {
      mode: 'live',
      gate: GATE,
    })

    expect(turn).toMatchObject({ ok: true, recorded: refused })
  })
})

describe('handleCaseMessage: refusals before the agent runs', () => {
  it.each([
    ['missing', null, { reason: 'missing', caseId: CASE.id }],
    [
      'sender',
      { ...CASE, patientEmail: 'someone.else@example.com' },
      { reason: 'sender', caseId: CASE.id, sender: SENDER },
    ],
  ])('refuses a %s case without running the agent', async (_name, found, refusal) => {
    db.findSupportCase.mockResolvedValue(found)
    const deps = fakeDeps()

    for (const mode of ['live', 'dry-run'] as const) {
      expect(await handleCaseMessage(CASE.id, MESSAGE, deps, { mode, gate: GATE })).toEqual({
        ok: false,
        refusal,
      })
    }
    expect(deps.checkSafety).not.toHaveBeenCalled()
    expect(deps.resendNote).not.toHaveBeenCalled()
    expect(db.recordCaseTurn).not.toHaveBeenCalled()
  })
})

describe('toHistory', () => {
  it.each([
    [AGENT_SENDER, 'us'],
    [RECORDED_SENDER, 'us'],
    ['Jason (OnlineDoctorNote)', 'team'],
  ])('reads an outbound message from %s as %s', (from, who) => {
    const [message] = toHistory([stored({ direction: 'OUTBOUND', from })])
    expect(message.from).toBe(who)
  })
})

describe('caseStep and draftsReply', () => {
  const sent = (templateId: TemplateId, change: Partial<Outcome> = {}): Outcome =>
    ({
      reply: { templateId, slots: {}, text: 'x' },
      queue: null,
      toJason: null,
      workflow: { tag: 'note_status', by: 'model' },
      patientCase: { status: 'OPEN' },
      ...change,
    }) as Outcome
  const queue = {
    kind: 'DATES',
    submissionId: null,
    proposed: {},
    summary: 's',
    reason: 'r',
  } as const

  it('closes on a resolving reply, waits on the patient after a question, on Jason after a queue', () => {
    expect(caseStep(sent('note_resent'), false)).toBe('close')
    expect(caseStep(sent('clarify'), false)).toBe('awaitPatient')
    expect(caseStep(sent('queued_dates', { queue }), false)).toBe('awaitDoctor')
    expect(caseStep(sent('note_resent', { queue }), false)).toBe('awaitDoctor')
  })

  it('keeps a drafted reply’s case where the pipeline put it until Jason sends it', () => {
    expect(caseStep(sent('note_resent'), true)).toBe('reopen')
    expect(caseStep({ ...sent('note_resent'), reply: null }, false)).toBe('reopen')
  })

  it('drafts anything queued for Jason or handed off, and the tags that change a note', async () => {
    expect(await draftsReply(sent('queued_dates', { queue }), null, true)).toBe(true)
    expect(
      await draftsReply(sent('clarify', { toJason: { reason: 'knowledge gap' } }), null, true)
    ).toBe(true)
    expect(
      await draftsReply(
        sent('note_reissued', { workflow: { tag: 'change_dob', by: 'model' } }),
        null,
        true
      )
    ).toBe(true)
    expect(await draftsReply(sent('note_resent'), null, true)).toBe(false)
    expect(await draftsReply(sent('kb_answer', { workflow: null }), null, true)).toBe(true)
  })

  it('sends the step the drafted reply implies when Jason sends it', () => {
    const turn = (outcome: unknown): SupportCaseMessage =>
      ({ ...EARLIER[0], outcome }) as SupportCaseMessage
    expect(stepAfterDraft([turn({ reply: { templateId: 'note_resent' } })])).toBe('close')
    expect(stepAfterDraft([turn({ reply: { templateId: 'clarify' } }), turn(null)])).toBe(
      'awaitPatient'
    )
    expect(stepAfterDraft([turn({ reply: { templateId: 'queued_dates' }, queue: {} })])).toBeNull()
    expect(stepAfterDraft([turn({ reply: { templateId: 'nope' } })])).toBeNull()
  })
})
