import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupportCase, SupportCaseMessage } from '@/db/types'
import { parseInstant, type Instant } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { AGENT_SENDER, handleCaseMessage, type CaseMessage } from '../cases'
import type { WorkflowDeps } from '../types'

const db = vi.hoisted(() => ({
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  addCaseMessage: vi.fn(),
  openSupportCase: vi.fn(),
  recordAgentTurn: vi.fn(),
}))

vi.mock('@/db/support-cases', () => ({
  findSupportCase: db.findSupportCase,
  listCaseMessages: db.listCaseMessages,
  addCaseMessage: db.addCaseMessage,
}))

vi.mock('@/db/support-case-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/support-case-lifecycle')>()),
  openSupportCase: db.openSupportCase,
  recordAgentTurn: db.recordAgentTurn,
}))

const SENDER = 'pat.example@example.com'
const NOW = '2026-12-07T15:05:00.000Z'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: ['note_status', 'refund'],
}

const MESSAGE: CaseMessage = {
  gmailMessageId: 'msg_2',
  threadId: 'thread_1',
  from: `Pat Example <${SENDER}>`,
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
  submissionId: null,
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
    extract: vi.fn(async () => ({
      reference: null,
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    findSubmissions: vi.fn(async () => []),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => at(NOW)),
  } satisfies WorkflowDeps
}

function expectNoWrites() {
  expect(db.openSupportCase).not.toHaveBeenCalled()
  expect(db.addCaseMessage).not.toHaveBeenCalled()
  expect(db.recordAgentTurn).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  db.findSupportCase.mockResolvedValue(CASE)
  db.listCaseMessages.mockResolvedValue(EARLIER)
  db.openSupportCase.mockResolvedValue({ ...CASE, id: 'case_new', status: 'OPEN' })
  db.addCaseMessage.mockImplementation(async (message) => ({ ...message, id: 'inbound_1' }))
  db.recordAgentTurn.mockImplementation(async () => ({
    ok: true,
    value: { supportCase: CASE, message: stored({}), request: null },
  }))
})

describe('handleCaseMessage: dry-run', () => {
  it('reads the case and returns the outcome but writes nothing', async () => {
    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps(), {
      mode: 'dry-run',
      gate: GATE,
    })

    expect(turn).toMatchObject({
      mode: 'dry-run',
      caseId: CASE.id,
      history: HISTORY,
      recorded: null,
    })
    expect(turn.outcome.reply?.templateId).toBe('ask_reference')
    expect(turn.outcome.patientCase).toEqual({ status: 'WAITING_PATIENT' })
    expectNoWrites()
  })

  it('opens no case for a first message', async () => {
    const turn = await handleCaseMessage(null, MESSAGE, fakeDeps('refund'), {
      mode: 'dry-run',
      gate: GATE,
    })

    expect(turn).toMatchObject({ caseId: null, history: [], recorded: null })
    expect(turn.outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'no workflow' })
    expect(db.findSupportCase).not.toHaveBeenCalled()
    expectNoWrites()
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

    expect(deps.extract).toHaveBeenCalledWith({ ...MESSAGE, history: HISTORY })
  })
})

describe('handleCaseMessage: live', () => {
  it('turns a hand-off into a REVIEW request and moves the case to WAITING_DOCTOR', async () => {
    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps('refund'), {
      mode: 'live',
      gate: GATE,
    })

    expect(db.addCaseMessage).toHaveBeenCalledWith({
      caseId: CASE.id,
      direction: 'INBOUND',
      from: MESSAGE.from,
      subject: MESSAGE.subject,
      body: MESSAGE.bodyText,
      sentAt: at(MESSAGE.receivedAt),
      outcome: null,
    })
    expect(db.recordAgentTurn).toHaveBeenCalledWith(CASE.id, {
      at: at(NOW),
      inboundId: 'inbound_1',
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
    })
    expect(turn.caseId).toBe(CASE.id)
    expect(turn.recorded).not.toBeNull()
  })

  it('opens a case for a first message and stores the reply with no request', async () => {
    await handleCaseMessage(null, MESSAGE, fakeDeps(), {
      mode: 'live',
      gate: GATE,
      channel: 'PLAYGROUND',
    })

    expect(db.openSupportCase).toHaveBeenCalledWith({
      channel: 'PLAYGROUND',
      submissionId: null,
      at: at(NOW),
    })
    expect(db.listCaseMessages).not.toHaveBeenCalled()
    expect(db.recordAgentTurn).toHaveBeenCalledWith('case_new', {
      at: at(NOW),
      inboundId: 'inbound_1',
      outcome: expect.objectContaining({ patientCase: { status: 'WAITING_PATIENT' } }),
      reply: {
        from: AGENT_SENDER,
        subject: MESSAGE.subject,
        body: expect.stringContaining("We couldn't match this email"),
        sentAt: at(NOW),
      },
      request: null,
      step: 'awaitPatient',
    })
  })

  it('fails loudly when the case refuses the turn', async () => {
    db.recordAgentTurn.mockResolvedValue({
      ok: false,
      refusal: { reason: 'status', status: 'CLOSED' },
    })

    await expect(
      handleCaseMessage(CASE.id, MESSAGE, fakeDeps(), { mode: 'live', gate: GATE })
    ).rejects.toThrow('the status is CLOSED')
  })
})

describe('handleCaseMessage: case checks', () => {
  it('refuses a case that does not exist', async () => {
    db.findSupportCase.mockResolvedValue(null)

    await expect(
      handleCaseMessage('missing', MESSAGE, fakeDeps(), { mode: 'live', gate: GATE })
    ).rejects.toThrow('does not exist')
    expectNoWrites()
  })

  it('refuses a closed case before running the agent', async () => {
    db.findSupportCase.mockResolvedValue({ ...CASE, status: 'CLOSED' })
    const deps = fakeDeps()

    await expect(
      handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
    ).rejects.toThrow('is closed')
    expect(deps.checkSafety).not.toHaveBeenCalled()
    expectNoWrites()
  })
})
