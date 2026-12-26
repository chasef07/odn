import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SnapshotOrder } from '@/db/patient-snapshot'
import { knowledgeFakes, noCorrection, reissueFakes } from './reissue-fakes'
import type { SupportCase, SupportCaseMessage } from '@/db/types'
import { instantOf, parseInstant, type DateOnly, type Instant } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { REFUND_UNREAD_REASON } from '../keep-refund'
import {
  AGENT_SENDER,
  PATIENT_ANSWERED_TEAM_REASON,
  RECORDED_SENDER,
  answersTeam,
  asksPatient,
  caseStep,
  draftsReply,
  handleCaseMessage,
  humanReplied,
  replyToSend,
  toHistory,
  type CaseMessage,
} from '../cases'
import { NO_DETAILS } from '../extract-request'
import { renderTemplate, withAfterHoursNotice, type TemplateId } from '../templates'
import { patientMessagesAfter, timesSent } from '../workflows/queue'
import type { CorrectionSubmission } from '../workflows/reissue'
import type { Outcome, WorkflowDeps } from '../types'

const db = vi.hoisted(() => ({
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  listCaseChangeRequests: vi.fn(),
  listEarlierCases: vi.fn(),
  recordCaseTurn: vi.fn(),
  recordKnowledgeGap: vi.fn(),
  agentPause: vi.fn(),
}))

vi.mock('@/db/support-cases', () => ({
  findSupportCase: db.findSupportCase,
  listCaseMessages: db.listCaseMessages,
  listCaseChangeRequests: db.listCaseChangeRequests,
  listEarlierCases: db.listEarlierCases,
}))

vi.mock('@/db/support-case-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/support-case-lifecycle')>()),
  recordCaseTurn: db.recordCaseTurn,
}))
vi.mock('@/db/knowledge-gaps', () => ({ recordKnowledgeGap: db.recordKnowledgeGap }))
vi.mock('@/db/email-agent-pause', () => ({ agentPause: db.agentPause }))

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
  draftTemplateId: null,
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
    templateId: null,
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

function resending() {
  const deps = fakeDeps()
  deps.findSubmissions.mockResolvedValue([
    {
      id: '914645e0-0000-4000-8000-000000000001',
      email: SENDER,
      status: 'APPROVED',
      maybeReason: null,
      maybeApprovedDays: null,
      maybeEmailSentAt: null,
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
      denialReason: null,
      stripeRefundId: null,
      state: 'CA',
      notePurpose: 'work',
      createdAt: instantOf(at('2026-12-01T15:00:00.000Z')),
    },
  ] as never)
  deps.getActiveVerification.mockResolvedValue({
    id: 'ver_1',
    medicalRecordNumber: 'TESTMRN1',
    verificationSlug: 'v_test',
    issueDate: new Date(0),
  } as never)
  return deps
}

const RECORDED = {
  supportCase: CASE,
  inbound: stored({}),
  reply: null,
  request: null,
  move: { kind: 'moved' },
}

const APPROVED_NOTE: CorrectionSubmission = {
  id: '914645e0-0000-4000-8000-000000000001',
  recipient: 'myself',
  patientFirstName: 'Pat',
  patientLastName: 'Exampell',
  patientDateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
  guardianFirstName: null,
  guardianLastName: null,
  notePurpose: 'work',
}

const MAYBE_ORDER: SnapshotOrder = {
  id: '914645e0-0000-4000-8000-000000000001',
  email: SENDER,
  status: 'MAYBE',
  createdAt: at('2026-12-05T15:00:00.000Z'),
  notePurpose: 'work',
  state: 'CA',
  firstDayOff: new Date('2026-12-05T00:00:00.000Z'),
  lastDayOff: new Date('2026-12-09T00:00:00.000Z'),
  reviewedAt: null,
  maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
  maybeApprovedDays: 2,
  maybeEmailSentAt: at('2026-12-06T15:00:00.000Z'),
  approvalEmailSentAt: null,
  denialReason: null,
  denialEmailSentAt: null,
  refundedAt: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  db.findSupportCase.mockResolvedValue(CASE)
  db.listCaseMessages.mockResolvedValue(EARLIER)
  db.listCaseChangeRequests.mockResolvedValue([])
  db.listEarlierCases.mockResolvedValue([])
  db.recordCaseTurn.mockResolvedValue(RECORDED)
  db.agentPause.mockResolvedValue(null)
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
      caseState: { status: 'WAITING_PATIENT', tag: null, lastReply: null, clarified: false },
    })
  })

  it('keeps the case state of the turn before a thank-you that asked for nothing', async () => {
    const quiet = {
      workflow: null,
      reply: null,
      toJason: null,
      queue: null,
      patientCase: { status: 'CLOSED' },
    }
    db.listCaseMessages.mockResolvedValue([
      stored({ id: 'm1', outcome: { workflow: { tag: 'refund' }, reply: null } }),
      stored({ id: 'm2', outcome: quiet }),
    ])
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(deps.extract).toHaveBeenCalledWith(
      expect.objectContaining({ caseState: expect.objectContaining({ tag: 'refund' }) })
    )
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
        caseState: {
          status: 'WAITING_PATIENT',
          tag: 'note_status',
          lastReply: 'ask_reference',
          clarified: false,
        },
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
        caseState: { status: 'WAITING_PATIENT', tag: null, lastReply: null, clarified: false },
      })
    )
  })

  it('remembers a clarifying question asked earlier in the case', async () => {
    db.listCaseMessages.mockResolvedValue([
      stored({ id: 'm1', outcome: { workflow: null, reply: { templateId: 'clarify' } } }),
      stored({ id: 'm2', outcome: { workflow: null, reply: null } }),
    ])
    const deps = fakeDeps()

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'dry-run', gate: GATE })

    expect(deps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        caseState: { status: 'WAITING_PATIENT', tag: null, lastReply: null, clarified: true },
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
            submissionId: null,
            proposed: { reason: 'duplicate_charge', details: null },
            status: 'APPROVED',
          },
        ],
      })
    )
  })
})

describe('handleCaseMessage: live', () => {
  it.each([
    ['answers', '2026-12-07T14:59:00.000Z', true],
    ['does not answer', '2026-12-07T15:00:00.400Z', false],
  ])('says the message %s our email sent at %s', async (_, sentAt, answers) => {
    db.listCaseMessages.mockResolvedValue([
      stored({ id: 'm1' }),
      stored({ id: 'm2', direction: 'OUTBOUND', from: AGENT_SENDER, sentAt: at(sentAt) }),
    ])
    await handleCaseMessage(CASE.id, MESSAGE, fakeDeps('technical_issue'), {
      mode: 'live',
      gate: GATE,
    })
    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ answers })
    )
  })

  it('records a hand-off as a REVIEW request in one write after the models run', async () => {
    const turn = await handleCaseMessage(CASE.id, MESSAGE, fakeDeps('technical_issue'), {
      mode: 'live',
      gate: GATE,
    })

    expect(db.recordCaseTurn).toHaveBeenCalledTimes(1)
    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      { caseId: CASE.id, seen: { status: expect.any(String), updatedAt: expect.any(Date) } },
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
        reopen: true,
        answers: true,
        submissionId: null,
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
          templateId: 'ask_reference',
        },
        request: null,
        step: 'awaitPatient',
        draft: false,
        reopen: true,
        answers: true,
        submissionId: null,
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

    it('sends confident replies and emergencies at once, and runs actions when drafts are off or resumed', async () => {
      expect(await draftFor()).toBe(false)
      expect(await draftFor({ drafts: false })).toBe(false)

      db.agentPause.mockResolvedValue({ paused: false, setBy: 'doc', setAt: at(NOW) })
      const deps = resending()
      await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1].draft).toBe(false)
      expect(deps.resendNote).toHaveBeenCalled()

      const emergencyDeps = {
        ...fakeDeps(),
        checkSafety: vi.fn(async () => ({ emergency: 0.99, model: 'm' })),
      }
      await handleCaseMessage(CASE.id, MESSAGE, emergencyDeps, { mode: 'live', gate: GATE })
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1]).toMatchObject({
        draft: false,
        outcome: expect.objectContaining({ toJason: { reason: 'emergency' } }),
      })
    })

    it('drafts every reply including emergencies and acts on nothing while paused, even with drafts off', async () => {
      db.agentPause.mockResolvedValue({ paused: true, setBy: 'doc', setAt: at(NOW) })
      const deps = resending()
      await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE, drafts: false })
      const turn = db.recordCaseTurn.mock.calls.at(-1)?.[1]
      expect(turn.draft).toBe(true)
      expect(deps.resendNote).not.toHaveBeenCalled()
      expect(turn.outcome.actions).toMatchObject([{ name: 'resendNote', executed: false }])

      const emergencyDeps = {
        ...fakeDeps(),
        checkSafety: vi.fn(async () => ({ emergency: 0.99, model: 'm' })),
      }
      await handleCaseMessage(CASE.id, MESSAGE, emergencyDeps, { mode: 'live', gate: GATE })
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1].draft).toBe(true)
    })

    it('drafts replies on a case the team has taken over, and acts on nothing there', async () => {
      const taken = { ...CASE, status: 'NEEDS_HUMAN' as const }
      expect(await draftFor({}, taken)).toBe(true)

      const deps = resending()
      await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
      expect(deps.resendNote).not.toHaveBeenCalled()
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1]).toMatchObject({
        draft: true,
        request: { kind: 'REVIEW', reason: 'agent reply held for review' },
      })
    })

    describe('after a person on the team wrote', () => {
      const MAYBE_ID = '914645e0-0000-4000-8000-000000000001'

      function wrote(body: string, change: Partial<SupportCaseMessage> = {}) {
        db.findSupportCase.mockResolvedValue({ ...CASE, status: 'OPEN' })
        db.listCaseMessages.mockResolvedValue([
          stored({ id: 'm1' }),
          stored({
            id: 'jason',
            direction: 'OUTBOUND',
            from: 'Jason (OnlineDoctorNote)',
            writtenBy: 'doc@example.com',
            sentAt: at('2026-12-07T14:30:00.000Z'),
            body,
            ...change,
          }),
        ])
      }

      async function turn(deps = resending()) {
        await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
        return db.recordCaseTurn.mock.calls.at(-1)?.[1]
      }

      it('answers a status question and resends the note when Jason asked nothing', async () => {
        wrote('Hi, Jason here. Your note went out this morning.')
        const deps = resending()

        const recorded = await turn(deps)

        expect(deps.resendNote).toHaveBeenCalledOnce()
        expect(recorded).toMatchObject({
          draft: false,
          request: null,
          submissionId: MAYBE_ID,
          reply: { templateId: 'note_resent' },
        })
      })

      it.each([
        ['his own message', {}],
        [
          'his typed answer to a request',
          { from: AGENT_SENDER, writtenBy: null, templateId: 'decision_doctor_answer' },
        ],
        ['an agent draft he edited', { from: AGENT_SENDER, templateId: 'kb_answer' }],
      ])('holds the reply and queues the answer when %s asked something', async (_name, change) => {
        wrote('Please send the name of your clinic.', change)
        const deps = resending()

        const recorded = await turn(deps)

        expect(deps.resendNote).not.toHaveBeenCalled()
        expect(recorded).toMatchObject({
          draft: true,
          reopen: true,
          step: 'awaitDoctor',
          request: {
            kind: 'REVIEW',
            submissionId: MAYBE_ID,
            summary: MESSAGE.subject,
            reason: PATIENT_ANSWERED_TEAM_REASON,
          },
        })
      })

      it.each([
        ['Yes, confirmed. Thank you', true],
        ['Ok, thank you so much!', false],
        ['No problem, thanks', false],
        ['Thank you\n\nSent from Yahoo Mail for iPhone', false],
        ['Thank youSent from my iPhone', false],
        ['Muchas gracias\n\nEnviado desde mi iPhone', false],
        ['Thanks\nSent from my T-Mobile 5G Device', false],
        ['Thank you, sent from work for four days', true],
        ['Thanks, sent from my doctor', true],
        ['Sí, gracias', true],
        ['Ok, go ahead, thank you', true],
      ])('after a question from Jason, "%s" reaches him: %s', async (bodyText, reaches) => {
        wrote('Please confirm you want the refund.')
        const deps = resending()
        deps.acknowledgesOnly.mockResolvedValue(0.99)

        await handleCaseMessage(CASE.id, { ...MESSAGE, bodyText }, deps, {
          mode: 'live',
          gate: GATE,
        })
        expect(db.recordCaseTurn.mock.calls.at(-1)?.[1]).toMatchObject({
          reopen: reaches,
          reply: null,
          request: reaches ? { kind: 'REVIEW', reason: PATIENT_ANSWERED_TEAM_REASON } : null,
        })
      })

      it('sends the emergency reply even when Jason asked something', async () => {
        wrote('What are your symptoms?')
        const deps = {
          ...resending(),
          checkSafety: vi.fn(async () => ({ emergency: 0.99, model: 'm' })),
        }
        expect(await turn(deps)).toMatchObject({ draft: false, request: { reason: 'emergency' } })
      })

      it('passes on the refund inside an emergency when Jason asked something', async () => {
        wrote('What are your symptoms?')
        const deps = {
          ...resending(),
          checkSafety: vi.fn(async () => ({ emergency: 0.99, model: 'm' })),
          extractRequest: vi.fn(async () => ({
            ...NO_DETAILS,
            refundRequest: 'asks' as const,
            newestAsksRefund: true,
          })),
        }
        expect(await turn(deps)).toMatchObject({
          request: { reason: 'emergency' },
          also: { kind: 'REFUND' },
        })
      })

      it.each([
        ['change_dob', false],
        ['change_purpose', false],
        ['name_correction', true],
      ] as const)('%s runs by itself: %s', async (tag, runs) => {
        wrote('Hi, Jason here. Your note went out this morning.')
        const deps = {
          ...resending(),
          classifyIntent: vi.fn(async () => verdict(tag)),
          extractCorrection: vi.fn(async () => ({
            ...noCorrection(),
            newDateOfBirth: '1991-01-01' as DateOnly,
            newPurpose: 'school' as const,
            correctedLastName: 'Exampel',
          })),
          getSubmission: vi.fn(async () => APPROVED_NOTE),
        }
        await handleCaseMessage(CASE.id, MESSAGE, deps, {
          mode: 'live',
          gate: { ...GATE, enabled: [tag] },
        })
        const recorded = db.recordCaseTurn.mock.calls.at(-1)?.[1]
        expect(deps.reissueNote).toHaveBeenCalledTimes(runs ? 1 : 0)
        expect(recorded.draft).toBe(!runs)
        expect(recorded.request?.kind ?? null).toBe(runs ? null : 'REVIEW')
      })
    })

    it('attaches the best-guess order to the hand-off for a held reply', async () => {
      db.findSupportCase.mockResolvedValue({ ...CASE, status: 'NEEDS_HUMAN' })
      const deps = fakeDeps()
      deps.loadSnapshot.mockResolvedValue({
        email: SENDER,
        orders: [
          {
            id: '914645e0-0000-4000-8000-000000000001',
            email: SENDER,
            status: 'PENDING_REVIEW',
            createdAt: at('2026-12-06T15:00:00.000Z'),
            notePurpose: 'work',
            state: 'CA',
            firstDayOff: new Date('2026-12-06T00:00:00.000Z'),
            lastDayOff: new Date('2026-12-07T00:00:00.000Z'),
            reviewedAt: null,
            maybeReason: null,
            maybeApprovedDays: null,
            maybeEmailSentAt: null,
            approvalEmailSentAt: null,
            denialReason: null,
            denialEmailSentAt: null,
            refundedAt: null,
          },
        ],
        openCases: [],
      })
      await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1].request).toMatchObject({
        kind: 'REVIEW',
        submissionId: '914645e0-0000-4000-8000-000000000001',
        reason: 'agent reply held for review',
      })
    })
    it.each<[string, Partial<SupportCase>, boolean, SupportCaseMessage[]]>([
      ['Jason took the case over', { status: 'NEEDS_HUMAN' }, false, []],
      ['the agent is paused', {}, true, []],
      ['a decision email is unsent', { draftTemplateId: 'decision_refund_approved' }, false, []],
      [
        'a person asked the patient something',
        {},
        false,
        [
          stored({ id: 'm1' }),
          stored({
            id: 'm2',
            direction: 'OUTBOUND',
            from: 'Jason <hello@onlinedoctornote.com>',
            body: 'Which employer is this for?',
            writtenBy: 'doc',
          }),
        ],
      ],
    ])('names the refund when we may not ask why and %s', async (_name, change, paused, sent) => {
      db.findSupportCase.mockResolvedValue({ ...CASE, ...change })
      db.agentPause.mockResolvedValue({ paused, setBy: 'doc', setAt: at(NOW) })
      if (sent.length > 0) db.listCaseMessages.mockResolvedValue(sent)
      const deps = {
        ...resending(),
        classifyIntent: vi.fn(async () => verdict('refund')),
        extractRequest: vi.fn(async () => ({
          ...NO_DETAILS,
          refundRequest: 'asks' as const,
          newestAsksRefund: true,
        })),
      }
      if (sent.length > 0) deps.findSubmissions.mockResolvedValue([])
      const message = { ...MESSAGE, bodyText: 'I want a refund.' }
      const gate = { ...GATE, enabled: ['refund' as const] }
      await handleCaseMessage(CASE.id, message, deps, { mode: 'live', gate })
      const { request } = db.recordCaseTurn.mock.calls.at(-1)?.[1]
      expect(`${request?.kind} ${request?.summary}`).toMatch(/refund/i)
    })

    it('names a refund wanted only if we cannot help when our question is held', async () => {
      db.findSupportCase.mockResolvedValue({ ...CASE, status: 'NEEDS_HUMAN' })
      const deps = {
        ...resending(),
        classifyIntent: vi.fn(async () => verdict('employer_declined')),
        extractRequest: vi.fn(async () => ({
          ...NO_DETAILS,
          refundRequest: 'not_asking' as const,
          newestAsksRefund: false,
        })),
      }
      const bodyText = 'My job did not take the note. Fix it, or refund me if you cannot.'
      const gate = { ...GATE, enabled: ['employer_declined' as const] }
      await handleCaseMessage(CASE.id, { ...MESSAGE, bodyText }, deps, { mode: 'live', gate })
      const { request } = db.recordCaseTurn.mock.calls.at(-1)?.[1]
      expect(request?.summary).toContain('mentions a refund')
    })

    it('queues nothing for Jason for a reply it sends, or holds while paused', async () => {
      await draftFor()
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1].request).toBeNull()
      db.agentPause.mockResolvedValue({ paused: true, setBy: 'doc', setAt: at(NOW) })
      expect(await draftFor()).toBe(true)
      expect(db.recordCaseTurn.mock.calls.at(-1)?.[1].request).toBeNull()
    })
  })

  it('records a thank-you on a closed case without reopening it or replying', async () => {
    db.findSupportCase.mockResolvedValue({ ...CASE, status: 'CLOSED', closedAt: at(NOW) })
    const deps = fakeDeps()
    deps.acknowledgesOnly.mockResolvedValue(0.9)

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })

    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      { caseId: CASE.id, seen: { status: expect.any(String), updatedAt: expect.any(Date) } },
      expect.objectContaining({ reply: null, request: null, reopen: false })
    )
  })

  it('reopens a closed case when the patient asks for something', async () => {
    db.findSupportCase.mockResolvedValue({ ...CASE, status: 'CLOSED', closedAt: at(NOW) })
    const deps = fakeDeps()
    deps.acknowledgesOnly.mockResolvedValue(0.1)

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })

    expect(db.recordCaseTurn).toHaveBeenCalledWith(
      { caseId: CASE.id, seen: { status: expect.any(String), updatedAt: expect.any(Date) } },
      expect.objectContaining({ reopen: true })
    )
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

describe('after-hours notice', () => {
  const NIGHT = '2026-12-07T08:00:00.000Z'
  const ANSWERED =
    "Thank you for your email. You have reached us outside of our regular business hours, but we're happy to help right away."
  const QUEUED =
    'Thank you for your email. You have reached us outside of our regular business hours. Your message has been received and will be addressed as soon as our team is available.\n\nWe appreciate your patience and understanding.'

  function opened(text: string, notice: string): string {
    return text.replace('Hello,\n\n', `Hello,\n\n${notice}\n\n`)
  }

  it('opens a reply the agent sends at 3am ET with the notice and still sends the full answer', async () => {
    const deps = fakeDeps()
    deps.now.mockReturnValue(at(NIGHT))
    await handleCaseMessage(null, MESSAGE, deps, { mode: 'live', gate: GATE })

    const write = db.recordCaseTurn.mock.calls.at(-1)?.[1]
    expect(write).toMatchObject({ draft: false, step: 'awaitPatient' })
    expect(write.reply.body).toBe(opened(renderTemplate('ask_reference').text, ANSWERED))
    expect(write.outcome.reply.text).toBe(renderTemplate('ask_reference').text)
  })

  it('tells a patient whose request waits on Jason that the team follows up when back', () => {
    const night = at(NIGHT)
    const queued = renderTemplate('queued_refund')
    expect(replyToSend(queued, { at: night, draft: false, queued: false }).text).toBe(
      opened(queued.text, QUEUED)
    )
    const asked = renderTemplate('ask_reference')
    expect(replyToSend(asked, { at: night, draft: false, queued: true }).text).toBe(
      opened(asked.text, QUEUED)
    )
    const answered = renderTemplate('note_resent', { email: SENDER })
    expect(replyToSend(answered, { at: night, draft: false, queued: false }).text).toBe(
      opened(answered.text, ANSWERED)
    )
  })

  it('leaves daytime replies, drafts a person sends later, and the emergency reply unchanged', () => {
    const reply = renderTemplate('note_resent', { email: SENDER })
    const emergency = renderTemplate('emergency')
    expect(
      replyToSend(reply, { at: at('2026-12-07T12:00:00.000Z'), draft: false, queued: false })
    ).toBe(reply)
    expect(replyToSend(reply, { at: at(NIGHT), draft: true, queued: false })).toBe(reply)
    expect(replyToSend(emergency, { at: at(NIGHT), draft: false, queued: true })).toBe(emergency)
  })
})

describe('handleCaseMessage: refusals before the agent runs', () => {
  it('refuses a missing or mismatched-sender case without running the agent', async () => {
    const cases = [
      [null, { reason: 'missing', caseId: CASE.id }],
      [
        { ...CASE, patientEmail: 'someone.else@example.com' },
        { reason: 'sender', caseId: CASE.id, sender: SENDER },
      ],
    ] as const
    for (const [found, refusal] of cases) {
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
    }
  })
})

describe('toHistory', () => {
  it('maps outbound sender labels to us or team', () => {
    for (const [from, who] of [
      [AGENT_SENDER, 'us'],
      [RECORDED_SENDER, 'us'],
      ['Jason (OnlineDoctorNote)', 'team'],
    ] as const) {
      const [message] = toHistory([stored({ direction: 'OUTBOUND', from })])
      expect(message.from).toBe(who)
    }
  })
  it('reads an agent reply sent after hours as the plain template, so the workflows still find it', () => {
    const asked = renderTemplate('diagnosis_privacy')
    const history = toHistory([
      stored({
        id: 'm2',
        direction: 'OUTBOUND',
        from: AGENT_SENDER,
        body: withAfterHoursNotice(asked, 'answered').text,
        sentAt: at('2026-12-07T08:00:00.000Z'),
      }),
      stored({ id: 'm3', body: 'Yes, please add it.', sentAt: at('2026-12-07T15:00:00.000Z') }),
    ])
    expect(history[0].text).toBe(asked.text)

    const email = { ...MESSAGE, history }
    expect(timesSent(email, 'diagnosis_privacy')).toBe(1)
    expect(patientMessagesAfter(email, 'diagnosis_privacy')).toEqual([
      { text: 'Yes, please add it.', sentAt: '2026-12-07T15:00:00.000Z' },
      { text: MESSAGE.bodyText, sentAt: MESSAGE.receivedAt },
    ])
  })
})

describe('caseStep and draftsReply', () => {
  const sent = (templateId: TemplateId, change: Partial<Outcome> = {}): Outcome =>
    ({
      reply: { templateId, slots: {}, text: 'x' },
      actions: [],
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

  it.each([
    ['note_resent', {}, null, false],
    ['cannot_modify', {}, null, true],
    ['note_resent', { paused: true }, null, true],
    ['note_resent', { teamAsked: true }, null, true],
    ['note_resent', {}, 'NEEDS_HUMAN', true],
  ] as const)(
    'when the refund check failed, holds %s with %o and case %s: %s',
    (templateId, hold, status, held) => {
      const unread = { ...queue, kind: 'REVIEW' as const, reason: REFUND_UNREAD_REASON }
      const run = { paused: false, teamAsked: false, ...hold }
      const existing = status && ({ status } as SupportCase)
      expect(draftsReply(sent(templateId, { queue: unread }), existing, true, run)).toBe(held)
    }
  )

  it('sends every confident reply, and drafts only what is unsure or handed off', () => {
    const run = { paused: false, teamAsked: false }
    expect(draftsReply(sent('queued_dates', { queue }), null, true, run)).toBe(false)
    expect(
      draftsReply(
        sent('queued_extension', { queue: { ...queue, kind: 'EXTENSION' } }),
        null,
        true,
        run
      )
    ).toBe(false)
    expect(
      draftsReply(
        sent('note_reissued', { workflow: { tag: 'change_dob', by: 'model' } }),
        null,
        true,
        run
      )
    ).toBe(false)
    expect(draftsReply(sent('note_resent'), null, true, run)).toBe(false)
    expect(draftsReply(sent('kb_answer', { workflow: null }), null, true, run)).toBe(false)
    expect(
      draftsReply(sent('queued_review', { queue: { ...queue, kind: 'REVIEW' } }), null, true, run)
    ).toBe(true)
    expect(
      draftsReply(
        sent('queued_while_reviewing', {
          queue: { ...queue, kind: 'REVIEW', reason: PATIENT_WROTE_AGAIN_REASON },
        }),
        null,
        true,
        run
      )
    ).toBe(false)
    expect(
      draftsReply(sent('kb_answer', { toJason: { reason: 'knowledge gap' } }), null, true, run)
    ).toBe(true)
    expect(draftsReply(sent('clarify'), null, true, run)).toBe(true)
    expect(
      draftsReply(
        {
          ...sent('note_resent'),
          actions: [{ name: 'resendNote', input: {}, executed: false }],
        } as Outcome,
        null,
        true,
        run
      )
    ).toBe(true)
  })

  it('drafts everything while paused or when a person asked, but sends an emergency when a person asked', () => {
    const emergency = sent('emergency', { toJason: { reason: 'emergency' } })
    const paused = { paused: true, teamAsked: false }
    const asked = { paused: false, teamAsked: true }
    expect(draftsReply(sent('note_resent'), null, true, paused)).toBe(true)
    expect(draftsReply(emergency, null, true, paused)).toBe(true)
    expect(draftsReply(sent('note_resent'), null, true, asked)).toBe(true)
    expect(draftsReply(emergency, null, true, asked)).toBe(false)
    expect(draftsReply(sent('note_resent'), null, false, paused)).toBe(true)
    expect(draftsReply({ ...sent('note_resent'), reply: null }, null, true, paused)).toBe(false)
  })
})

describe('answersTeam', () => {
  const ask = (change: Partial<SupportCaseMessage> = {}) =>
    stored({
      direction: 'OUTBOUND',
      from: 'Jason (OnlineDoctorNote)',
      body: 'Which days do you need?',
      sentAt: at('2026-12-07T14:30:00.000Z'),
      ...change,
    })
  const received = at(MESSAGE.receivedAt)

  it('is the first message after a person asked', () => {
    expect(answersTeam([stored({}), ask()], [], received)).toBe(true)
    expect(answersTeam([stored({}), ask(), ask({ body: 'Thank you.' })], [], received)).toBe(true)
    expect(answersTeam([], [], received)).toBe(false)
    expect(answersTeam([stored({})], [], received)).toBe(false)
    expect(answersTeam(EARLIER, [], received)).toBe(false)
  })

  it('is not a message that crossed the question', () => {
    const crossed = ask({ sentAt: at('2026-12-07T15:01:00.000Z') })
    expect(answersTeam([stored({}), crossed], [], received)).toBe(false)
  })

  it('keeps later messages with Jason only while an item waits on him', () => {
    const thread = [ask(), stored({ sentAt: at('2026-12-07T14:40:00.000Z') })]
    expect(answersTeam(thread, [{ status: 'PENDING' }], received)).toBe(true)
    expect(answersTeam(thread, [{ status: 'APPROVED' }], received)).toBe(false)
  })

  it('leaves the answer to a question the agent can follow up on to the agent', () => {
    for (const templateId of ['decision_needs_info', 'ask_reference']) {
      expect(answersTeam([ask({ from: AGENT_SENDER, templateId })], [], received)).toBe(false)
    }
  })
})

describe('asksPatient', () => {
  it.each([
    'Which days do you need?',
    'Please send the form as a PDF.',
    'We just need the name of your clinic.',
    'Let me know which day works.',
    'Hi Pat. Send me a copy of the letter',
    'You will need to confirm the dates first.',
    'Let us know if you want the refund.',
    'Please reply with more details about your symptoms.',
    'Let us know if you have any fever or other symptoms.',
    'Let me know if you need anything else, and what day did symptoms start?',
    'What dates do you want on the note',
    'Once I have your employer name I can finish the note.',
    'We are waiting on your date of birth.',
    'Envíe su fecha de nacimiento.',
  ])('reads a request, question mark or not: %s', (text) => {
    expect(asksPatient(text)).toBe(true)
  })

  it.each([
    'Your note was sent this morning.',
    'We will send your note today.',
    'Your refund went out. Please let us know if you have any other questions.',
    'All set! Feel free to reach out if you need anything else.',
    'Your note is attached. If you have any questions, please let us know.',
  ])('reads a statement as no request: %s', (text) => {
    expect(asksPatient(text)).toBe(false)
  })
})

describe('what the agent knows about the patient', () => {
  it('reads the Maybe email and an earlier case as history, and names the last order email', async () => {
    const deps = fakeDeps()
    deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders: [MAYBE_ORDER], openCases: [] })
    db.listEarlierCases.mockResolvedValue([
      { ...CASE, id: 'case_0', status: 'CLOSED', createdAt: at('2026-12-02T15:00:00.000Z') },
    ])
    db.listCaseMessages.mockImplementation(async (id: string) =>
      id === 'case_0'
        ? [
            stored({
              body: 'I feel awful, order #914645E0',
              outcome: { workflow: { tag: 'refund' }, reply: { templateId: 'queued_refund' } },
            }),
            stored({ direction: 'OUTBOUND', from: AGENT_SENDER, templateId: 'queued_refund' }),
          ]
        : EARLIER
    )
    db.listCaseChangeRequests.mockImplementation(async (id: string) =>
      id === 'case_0' ? [{ kind: 'REFUND', status: 'DECLINED', proposed: {} }] : []
    )

    await handleCaseMessage(CASE.id, MESSAGE, deps, { mode: 'live', gate: GATE })

    const [input] = deps.classifyIntent.mock.calls[0] as unknown as [
      { lastSystemEmail: string | null; messages: { from: string; text: string }[] },
    ]
    expect(input.lastSystemEmail).toBe('maybe')
    expect(input.messages.map(({ from, text }) => [from, text])).toEqual([
      [
        'us',
        '[Our record, not a message: another email conversation with this patient, closed. Topic: Refund. Requests: refund declined. Our last reply: refund request passed to the doctor.]',
      ],
      ['us', expect.stringContaining('up to 2 consecutive days')],
      ...HISTORY.map(({ from, text }) => [from, text]),
      ['patient', `Subject: ${MESSAGE.subject}\n\n${MESSAGE.bodyText}`],
    ])
    expect(deps.loadSnapshot).toHaveBeenCalledOnce()
    expect(db.listEarlierCases).toHaveBeenCalledWith({
      patientEmail: SENDER,
      exceptCaseId: CASE.id,
      channel: 'EMAIL',
      since: at('2026-11-07T15:00:00.000Z'),
      before: at(MESSAGE.receivedAt),
      limit: 3,
    })
  })
})

describe('humanReplied', () => {
  it('counts a team reply, not an agent draft the team edited and sent, nor the patient', () => {
    expect(humanReplied(EARLIER)).toBe(false)
    expect(
      humanReplied([stored({ direction: 'OUTBOUND', from: 'Jason (OnlineDoctorNote)' })])
    ).toBe(true)
    expect(
      humanReplied([stored({ direction: 'OUTBOUND', from: AGENT_SENDER, writtenBy: 'doc' })])
    ).toBe(false)
    expect(humanReplied([stored({ direction: 'INBOUND', writtenBy: null })])).toBe(false)
  })
})
