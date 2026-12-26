import { describe, expect, it, vi } from 'vitest'
import type { EmailAgentSubmission } from '@/db/email-agent'
import type { PatientSnapshot } from '@/db/patient-snapshot'
import { instantOf, parseDateOnly, parseInstant, type DateOnly } from '@/lib/dates'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import { NO_DETAILS, type RequestDetails } from '../extract-request'
import type { EmailChange } from '../extract-email-change'
import { KNOWLEDGE_BASE } from '../knowledge-base'
import {
  processEmail,
  type CaseRequest,
  type CaseState,
  type HistoryMessage,
  type InboundEmail,
  type Outcome,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'
import { renderTemplate, type TemplateId } from '../templates'
import { knowledgeFakes, reissueFakes } from './reissue-fakes'

const SENDER = 'robin.river@example.com'
const NOW = '2026-12-07T15:00:00.000Z'
const ORDER_ID = 'c0ffee00-0000-4000-8000-000000000001'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.7])) as Record<IntentTag, number>,
  margin: 0.2,
  enabled: INTENT_TAGS,
}

function at(value: string) {
  const instant = parseInstant(value)
  if (!instant) throw new Error(`bad instant ${value}`)
  return instant
}

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`bad day ${value}`)
  return parsed
}

function order(overrides: Partial<EmailAgentSubmission> = {}): EmailAgentSubmission {
  return {
    id: ORDER_ID,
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
    patientFirstName: 'Robin',
    createdAt: instantOf(at('2026-12-01T15:00:00.000Z')),
    ...overrides,
  }
}

type Given = {
  tag: IntentTag
  probability?: number
  body: string
  subject?: string
  orders?: EmailAgentSubmission[]
  elsewhere?: EmailAgentSubmission[]
  details?: Partial<RequestDetails>
  change?: Partial<EmailChange>
  history?: HistoryMessage[]
  requests?: CaseRequest[]
  caseState?: Partial<CaseState>
  addsNothing?: number
  noteUnwanted?: number
  openRequests?: string[]
  emergency?: number
  failsReading?: boolean
  failsResend?: boolean
  failsNewAddress?: boolean
  mode?: 'live' | 'dry-run'
}

function verdict(tag: IntentTag, top: number) {
  const rest = (1 - top) / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? top : rest])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

async function run(given: Given): Promise<Outcome> {
  let reads = 0
  const orders = given.orders ?? [order()]
  const snapshot: PatientSnapshot = {
    email: SENDER,
    orders: orders.map((row) => ({
      ...row,
      notePurpose: 'work',
      reviewedAt: null,
      approvalEmailSentAt: null,
      denialEmailSentAt: null,
      refundedAt: row.stripeRefundId ? new Date(NOW) : null,
    })) as PatientSnapshot['orders'],
    openCases: given.openRequests ? [{ id: 'case_2', openRequests: given.openRequests }] : [],
  } as unknown as PatientSnapshot
  const deps = {
    checkSafety: vi.fn(async () => ({
      emergency: given.emergency ?? 0.01,
      model: 'fake-safety',
    })),
    classifyIntent: vi.fn(async () => verdict(given.tag, given.probability ?? 0.95)),
    extract: vi.fn(async () => ({
      reference: null,
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractRequest: vi.fn(async () => {
      if (given.failsReading) throw new Error('model is down')
      return { ...NO_DETAILS, ...given.details }
    }),
    extractReplyDetails: vi.fn(async () => ({ followUp: null })),
    findSubmissions: vi.fn(async (query: SubmissionQuery) =>
      query.by === 'email' && query.email !== SENDER ? (given.elsewhere ?? []) : orders
    ),
    getActiveVerification: vi.fn(async () => ({ id: 'ver_1' })),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => {
      if (given.failsResend) throw new Error('mail is down')
      return input
    }),
    now: vi.fn(() => at(NOW)),
    ...knowledgeFakes(),
    extractEmailChange: vi.fn(async () => {
      if (given.failsNewAddress && reads++ > 0) throw new Error('model is down')
      return { correctEmail: null, wrongEmail: null, ...given.change }
    }),
    emptyReply: vi.fn(async () => 0.1),
    acknowledgesOnly: vi.fn(async () => 0.1),
    addsNothing: vi.fn(async () => given.addsNothing ?? 0.9),
    noteUnwanted: vi.fn(async () => given.noteUnwanted ?? 0.1),
    knowledgeEntries: vi.fn(async () => KNOWLEDGE_BASE),
    ...reissueFakes(),
    loadSnapshot: vi.fn(async () => snapshot),
  } as unknown as WorkflowDeps
  const email: InboundEmail = {
    gmailMessageId: 'msg_1',
    threadId: 'thread_1',
    from: `Robin River <${SENDER}>`,
    subject: given.subject ?? 'My note',
    bodyText: given.body,
    receivedAt: NOW,
    lastSystemEmail: null,
    history: given.history,
    requests: given.requests,
    ...(given.caseState && {
      caseState: {
        status: 'OPEN',
        tag: null,
        lastReply: null,
        clarified: false,
        ...given.caseState,
      },
    }),
  }
  return processEmail(email, deps, { mode: given.mode ?? 'dry-run', gate: GATE })
}

function sent(templateId: TemplateId, slots = {}, sentAt = '2026-12-07T14:00:00.000Z') {
  return { from: 'us' as const, text: renderTemplate(templateId, slots).text, sentAt, templateId }
}

function wrote(text: string, sentAt = '2026-12-07T13:00:00.000Z') {
  return { from: 'patient' as const, text: `Subject: My note\n\n${text}`, sentAt }
}

function sees(outcome: Outcome) {
  return { reply: outcome.reply?.templateId ?? null, queue: outcome.queue?.kind ?? null }
}

describe('refund reasons the patient already gave', () => {
  it.each([
    ['a named reason', { refundReason: 'no_longer_needed' as const }],
    ['a reason only in the details', { refundDetails: 'work made me come in anyway' }],
  ])('queues at once on %s', async (_name, details) => {
    const outcome = await run({
      tag: 'refund',
      body: 'Please refund me, work made me come in anyway.',
      details: { refundRequest: 'asks', ...details },
    })
    expect(sees(outcome)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
  })

  it('asks only when no reason is given, and not when they just want the money back', async () => {
    const bare = await run({
      tag: 'refund',
      body: 'I want a refund.',
      details: { refundRequest: 'asks' },
    })
    expect(sees(bare)).toEqual({ reply: 'ask_refund_reason', queue: null })
    const final = await run({
      tag: 'refund',
      body: 'Just give me my money back.',
      details: { refundRequest: 'insists' },
    })
    expect(sees(final)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
  })
})

describe('a message that is not asking for a refund', () => {
  const body = "I'm not asking for a refund, I want to know why it is only 3 days."
  const maybe = order({
    status: 'MAYBE',
    maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
    maybeApprovedDays: 3,
    maybeEmailSentAt: new Date('2026-12-06T15:00:00.000Z'),
  })

  it.each(['maybe_reply', 'refund'] as const)(
    'never queues a refund on a Maybe order, tagged %s',
    async (tag) => {
      for (const refundRequest of ['not_asking', 'asks'] as const) {
        const outcome = await run({ tag, body, orders: [maybe], details: { refundRequest } })
        expect(sees(outcome)).toEqual({ reply: 'queued_maybe_reply', queue: 'MAYBE_REPLY' })
      }
    }
  )

  it('keeps a refund the patient only wants if we cannot help on the answer for Jason', async () => {
    const outcome = await run({
      tag: 'maybe_reply',
      body: 'Can it cover 3 days? If not possible, please refund me.',
      orders: [maybe],
      details: { refundRequest: 'not_asking', maybeAnswerSummary: 'Asks for 3 days' },
    })
    expect(outcome.queue?.kind).toBe('MAYBE_REPLY')
    expect(outcome.queue?.summary).toContain('mentions a refund')
  })

  it('hands it to Jason on an approved order', async () => {
    const outcome = await run({ tag: 'refund', body, details: { refundRequest: 'not_asking' } })
    expect(sees(outcome)).toEqual({ reply: 'queued_review', queue: 'REVIEW' })
  })

  it.each([
    "I still don't have the note. I want a refund.",
    'Still no refund? I asked yesterday.',
    "I don't need the note, refund please.",
  ])('still reads a real request: %s', async (text) => {
    const outcome = await run({
      tag: 'refund',
      body: text,
      details: { refundRequest: 'asks', refundReason: 'other' },
    })
    expect(outcome.queue?.kind).toBe('REFUND')
  })
})

describe('a refund because the note was not accepted', () => {
  const asks = { refundRequest: 'asks', refundReason: 'not_accepted' } as const

  it('offers help once, then queues the refund if they still want it', async () => {
    const body = "My job didn't accept the note, so I need a refund."
    const first = await run({ tag: 'refund', body, details: asks })
    expect(sees(first)).toEqual({ reply: 'employer_feedback', queue: null })
    expect(first.reply?.text).toContain('We can certainly issue a refund')
    const still = await run({
      tag: 'refund',
      body: 'They gave no reason. Please refund me.',
      details: asks,
      history: [wrote(body), sent('employer_feedback')],
      caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'employer_feedback' },
    })
    expect(sees(still)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
    expect(still.queue?.proposed).toMatchObject({ reason: 'not_accepted' })
  })

  it.each([true, false])(
    'queues it when "not accepted" answers our question about the reason (asks again: %s)',
    async (newestAsksRefund) => {
      const outcome = await run({
        tag: 'refund',
        body: 'It is not going to be accepted by my job.',
        details: { ...asks, newestAsksRefund, employerFeedback: 'will not accept it' },
        history: [wrote('I need a refund'), sent('ask_refund_reason')],
        caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'ask_refund_reason' },
      })
      expect(sees(outcome)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
    }
  )

  it('does not ask what the employer said when the patient already told us', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'HR says it needs a clinic address, so I want a refund.',
      details: { ...asks, employerFeedback: 'needs a clinic address' },
    })
    expect(sees(outcome)).toEqual({ reply: 'offer_note_help', queue: null })
  })

  it('queues at once when they only want the money back, or a team member already answered', async () => {
    const insists = await run({
      tag: 'employer_declined',
      body: "They didn't accept it. I don't want another note, just my money back.",
      details: { ...asks, refundRequest: 'insists' },
    })
    expect(sees(insists)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
    const answered = await run({
      tag: 'refund',
      body: 'They rejected it, refund please.',
      details: asks,
      history: [{ from: 'team', text: 'Did they say why?', sentAt: '2026-12-07T14:00:00.000Z' }],
    })
    expect(answered.queue?.kind).toBe('REFUND')
  })

  it.each(['asks', 'not_asking'] as const)('takes the help (%s)', async (refundRequest) => {
    const outcome = await run({
      tag: 'refund',
      body: 'They need it to say December 1 to December 4.',
      details: {
        ...asks,
        refundRequest,
        employerNextStep: 'change_dates',
        firstDay: day('2026-12-01'),
        lastDay: day('2026-12-04'),
      },
      history: [wrote('Not accepted, refund please'), sent('employer_feedback')],
      caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'employer_feedback' },
    })
    expect(sees(outcome)).toEqual({ reply: 'queued_dates', queue: 'DATES' })
  })
})

describe('a refund and other days in one message about a note that was not accepted', () => {
  const asked = {
    refundRequest: 'asks',
    newestAsksRefund: true,
    refundReason: 'not_accepted',
    firstDay: day('2026-12-02'),
    lastDay: day('2026-12-02'),
  } as const

  it('is about the refund when no change is asked', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: 'I was out sick today and my job did not take the note. Could I get a refund?',
      details: { ...asked, employerNextStep: 'refund' },
    })
    expect(sees(outcome)).toEqual({ reply: 'employer_feedback', queue: null })
  })

  it('tells Jason about the refund when the patient also asks for other days', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: 'My job did not take it. Change it to December 2 only, or refund me.',
      details: { ...asked, employerNextStep: 'change_dates' },
    })
    expect(outcome.queue?.kind).toBe('DATES')
    expect(outcome.queue?.summary).toContain('also asked for a refund')
  })
})

describe('a request inside an emergency email', () => {
  const emergency = 0.9
  const body = 'I am in the hospital and cannot breathe well. Cancel this and refund me please.'
  const refund = { refundRequest: 'asks', newestAsksRefund: true } as const

  it.each([
    ['no reason', {}],
    ['a note that was not accepted', { refundReason: 'not_accepted' as const }],
  ])('queues a refund with %s beside the emergency, without asking first', async (_n, extra) => {
    const outcome = await run({ tag: 'refund', body, emergency, details: { ...refund, ...extra } })
    expect(outcome.reply?.templateId).toBe('emergency')
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'emergency' })
    expect(outcome.also).toMatchObject({ kind: 'REFUND', submissionId: order().id })
  })

  it('names the other days when the refund gets the item', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'I am in the ER. Extend it to December 10 or refund me.',
      emergency,
      details: { ...refund, lastDay: day('2026-12-10') },
    })
    expect(outcome.also?.kind).toBe('REFUND')
    expect(outcome.queue?.summary).toContain('other dates')
  })

  it('queues other days beside the emergency', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'I fainted and I am in the ER. The note should say December 2 to 4.',
      emergency,
      details: {
        dateChange: 'correction',
        firstDay: day('2026-12-02'),
        lastDay: day('2026-12-04'),
      },
    })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'emergency' })
    expect(outcome.also?.kind).toBe('DATES')
  })

  it.each([
    ['no order matches', { orders: [] }, 'mentions a refund'],
    ['the refund is only conditional', { details: {} }, 'mentions a refund'],
    [
      'an extension misses its last day',
      { tag: 'extension', body: 'I fainted. Extend it', details: {} },
      'Extend',
    ],
    ['reading it fails', { failsReading: true }, 'other requests. Also mentions a refund'],
  ])('still sends the emergency reply and tells Jason when %s', async (_n, extra, note) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const given: Given = { tag: 'refund', body, emergency, details: refund }
    const outcome = await run({ ...given, ...(extra as Partial<Given>) })
    expect(outcome.reply?.templateId).toBe('emergency')
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'emergency' })
    expect(outcome.queue?.summary).toContain(note)
    expect(outcome.also ?? null).toBeNull()
  })
})

describe('an emergency email while something already waits', () => {
  const emergency = 0.9

  it.each([
    ['PENDING', 'asks'],
    ['PENDING', 'insists'],
    ['NEEDS_INFO', 'insists'],
  ] as const)(
    'leaves a %s refund as it is when the patient %s, so its reason is not lost',
    async (status, refundRequest) => {
      const outcome = await run({
        tag: 'refund',
        body: 'I have chest pain. I still want my refund.',
        emergency,
        details: { refundRequest, newestAsksRefund: true },
        requests: [
          {
            kind: 'REFUND',
            status,
            submissionId: order().id,
            proposed: { reason: 'not_accepted', details: 'HR rejected it' },
          },
        ] as unknown as CaseRequest[],
      })
      expect(outcome.also).toBeNull()
      expect(outcome.queue?.summary).toContain('mentions a refund')
    }
  )

  it('does not turn a cry for help into an answer for the doctor', async () => {
    const outcome = await run({
      tag: 'other',
      body: 'I have crushing chest pain right now, I think it is a heart attack.',
      emergency,
      orders: [
        order({
          status: 'MAYBE',
          maybeReason: 'MORE_INFO_NEEDED',
          maybeEmailSentAt: new Date('2026-12-06T15:00:00.000Z'),
        }),
      ],
    })
    expect(outcome.also).toBeNull()
    expect(outcome.queue).toMatchObject({ reason: 'emergency', summary: 'My note' })
  })
})

describe('a refund for a note that never arrived', () => {
  const body = 'I never received my note. I want a refund.'
  const details = { refundRequest: 'asks', refundReason: 'other' } as const

  it('sends the note when they would take either the note or the money', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'Either send me the note I paid for or refund me.',
      details: { refundRequest: 'not_asking' },
    })
    expect(outcome.reply?.templateId).toBe('note_resent')
  })

  it('resends once and queues the refund, then only queues the refund', async () => {
    const first = await run({ tag: 'refund', body, details })
    expect(sees(first)).toEqual({ reply: 'queued_refund_resent', queue: 'REFUND' })
    expect(first.actions.map(({ name }) => name)).toEqual(['resendNote'])
    const again = await run({
      tag: 'refund',
      body,
      details,
      history: [wrote(body), sent('queued_refund_resent', { email: SENDER })],
    })
    expect(sees(again)).toEqual({ reply: 'queued_refund', queue: 'REFUND' })
    expect(again.actions).toEqual([])
  })

  it.each(['PENDING_REVIEW', 'MAYBE'] as const)(
    'queues the refund when no note was issued: %s',
    async (status) => {
      const outcome = await run({ tag: 'refund', body, details, orders: [order({ status })] })
      expect(outcome.queue?.kind).toBe('REFUND')
    }
  )
})

describe('a trusted refund request while we wait on the patient', () => {
  const details = { refundRequest: 'asks', refundReason: 'other' } as const

  it("is not taken as the answer to the doctor's or our own question", async () => {
    const needsInfo = await run({
      tag: 'refund',
      body: 'Please just refund me.',
      details,
      requests: [{ kind: 'DATES', proposed: {}, status: 'NEEDS_INFO' }],
      caseState: { status: 'WAITING_PATIENT', tag: 'dates_wrong', lastReply: null },
    })
    expect(needsInfo.queue?.kind).toBe('REFUND')
    const asked = await run({
      tag: 'refund',
      body: 'Please just refund me.',
      details,
      history: [wrote('Extend it'), sent('ask_extension_reason')],
      caseState: {
        status: 'WAITING_PATIENT',
        tag: 'extension',
        lastReply: 'ask_extension_reason',
      },
    })
    expect(asked.queue?.kind).toBe('REFUND')
  })

  it('answers a status question instead of asking for the refund reason again', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Never mind the refund, when will the note be ready?',
      orders: [order({ status: 'PENDING_REVIEW' })],
      history: [wrote('Refund?'), sent('ask_refund_reason')],
      caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'ask_refund_reason' },
    })
    expect(sees(outcome)).toEqual({ reply: 'awaiting_review', queue: null })
  })
})

describe('a real refund request is never traded for a note', () => {
  it.each([
    [
      'Please do not send me the note again, I no longer need it. I would like a refund.',
      { refundReason: 'no_longer_needed' as const },
      'REFUND',
    ],
    [
      'You did send me the note but my job rejected it. Please refund me.',
      { refundReason: 'not_accepted' as const },
      undefined,
    ],
  ])('%s', async (body, reason, kind) => {
    const outcome = await run({
      tag: 'refund',
      body,
      details: { refundRequest: 'asks', newestAsksRefund: true, ...reason },
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.queue?.kind).toBe(kind)
    if (!kind) expect(outcome.reply?.templateId).toBe('employer_feedback')
  })

  it.each(['PENDING_REVIEW', 'APPROVED'] as const)(
    'takes "I still do not have it" as the reason we asked for, order %s',
    async (status) => {
      const outcome = await run({
        tag: 'note_status',
        body: "Because it has been two days and I still don't have the note.",
        orders: [order({ status })],
        details: { refundRequest: 'asks', newestAsksRefund: false, refundReason: 'other' },
        caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'ask_refund_reason' },
        history: [
          { from: 'patient', text: 'Refund please', sentAt: '2026-12-07T10:00:00.000Z' },
          {
            from: 'us',
            text: 'Why?',
            sentAt: '2026-12-07T11:00:00.000Z',
            templateId: 'ask_refund_reason',
          },
        ],
      })
      expect(outcome.queue?.kind).toBe('REFUND')
    }
  )

  it('is not hidden by a request open on another case', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'I never received my note. I want a refund.',
      openRequests: ['DATES'],
      details: { refundRequest: 'asks', newestAsksRefund: true, refundReason: 'other' },
    })
    expect(outcome.queue?.kind).toBe('REFUND')
  })

  it('counts when they say they had not asked before', async () => {
    const outcome = await run({
      tag: 'refund',
      body: "I didn't ask for a refund before, but now I need my money back.",
      details: { refundRequest: 'insists', newestAsksRefund: true, refundReason: 'other' },
    })
    expect(outcome.queue?.kind).toBe('REFUND')
  })
})

describe('an earlier refund request does not carry over', () => {
  it('to the answer about what the employer said', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: "They said it needs the doctor's license number.",
      details: {
        refundRequest: 'asks',
        newestAsksRefund: false,
        refundReason: 'not_accepted',
        employerFeedback: "needs the doctor's license number",
      },
      caseState: {
        status: 'WAITING_PATIENT',
        tag: 'employer_declined',
        lastReply: 'employer_feedback',
      },
    })
    expect(outcome.queue?.kind).not.toBe('REFUND')
  })

  it('to the answer about a Maybe order', async () => {
    const outcome = await run({
      tag: 'maybe_reply',
      body: 'OK, 3 days from December 1 is fine.',
      orders: [
        order({
          status: 'MAYBE',
          maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
          maybeApprovedDays: 3,
          maybeEmailSentAt: new Date('2026-12-06T15:00:00.000Z'),
        }),
      ],
      details: {
        refundRequest: 'asks',
        newestAsksRefund: false,
        firstDay: day('2026-12-01'),
        lastDay: day('2026-12-03'),
        maybeAnswerSummary: 'Accepts 3 days from December 1',
      },
      requests: [
        {
          kind: 'REFUND',
          submissionId: ORDER_ID,
          proposed: { reason: 'other' },
          status: 'DECLINED',
        },
      ],
    })
    expect(outcome.queue).toMatchObject({
      kind: 'MAYBE_REPLY',
      proposed: { firstDay: '2026-12-01', lastDay: '2026-12-03' },
    })
  })
})

describe('date corrections', () => {
  const both = { firstDay: day('2026-12-01'), lastDay: day('2026-12-05') }

  it.each(['dates_wrong', 'extension'] as const)(
    'queues DATES with old and new days, no question, tagged %s',
    async (tag) => {
      const outcome = await run({
        tag,
        body: 'I entered the wrong dates. It should be December 1 to December 5.',
        details: { ...both, dateChange: 'correction' },
      })
      expect(sees(outcome)).toEqual({ reply: 'queued_dates', queue: 'DATES' })
      expect(outcome.queue?.proposed).toEqual(both)
      expect(outcome.queue?.summary).toBe(
        'Change the dates from 2026-12-01 through 2026-12-03 (3 days) to 2026-12-01 through 2026-12-05 (5 days), 2 days longer'
      )
    }
  )

  it('asks why once when more days are asked with no reason', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'Can the note be December 1 to December 5?',
      details: both,
    })
    expect(sees(outcome)).toEqual({ reply: 'ask_extension_reason', queue: null })
  })

  it('keeps the day the patient did not change', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'I put the wrong last day, it should be December 4.',
      details: { lastDay: day('2026-12-04'), dateChange: 'correction' },
    })
    expect(outcome.queue?.proposed).toEqual({
      firstDay: '2026-12-01',
      lastDay: '2026-12-04',
    })
    expect(outcome.queue?.summary).toContain('patient named only the last day')
  })

  it('does not send a correction away to buy a new note', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'The dates are wrong, I meant December 8 to December 9.',
      details: {
        firstDay: day('2026-12-08'),
        lastDay: day('2026-12-09'),
        dateChange: 'correction',
      },
    })
    expect(sees(outcome)).toEqual({ reply: 'queued_dates', queue: 'DATES' })
  })

  it.each(['dates_wrong', 'extension'] as const)(
    'keeps more time for ongoing symptoms an extension, tagged %s',
    async (tag) => {
      const outcome = await run({
        tag,
        body: 'I still have a fever and need the note through December 5.',
        details: {
          lastDay: day('2026-12-05'),
          dateChange: 'more_time',
          symptomsContinue: true,
        },
      })
      expect(sees(outcome)).toEqual({ reply: 'queued_extension', queue: 'EXTENSION' })
      expect(outcome.queue?.summary).toContain('2 days longer')
    }
  )

  it('still asks why when more time is asked with no reason', async () => {
    const outcome = await run({
      tag: 'extension',
      body: 'Can you extend my note to December 5?',
      details: { lastDay: day('2026-12-05'), dateChange: 'more_time' },
    })
    expect(sees(outcome)).toEqual({ reply: 'ask_extension_reason', queue: null })
  })

  it('passes a note change that is not about excused days to Jason instead of asking for dates', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'Can the note say my symptoms began on November 28?',
      details: { requestedChange: 'state that symptoms began on November 28' },
    })
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      proposed: { requestedChange: 'state that symptoms began on November 28' },
    })
  })
})

describe('a refund asked for while an answer waits with Jason, read as a status question', () => {
  const answer: CaseRequest = {
    kind: 'MAYBE_REPLY',
    submissionId: ORDER_ID,
    proposed: { summary: 'December 1 to 3' },
    status: 'PENDING',
  }
  const refund: CaseRequest = { ...answer, kind: 'REFUND', proposed: { reason: 'other' } }
  const given = {
    tag: 'note_status' as const,
    probability: 0.44,
    body: 'Can I please get my refund back',
    details: {
      refundRequest: 'asks' as const,
      newestAsksRefund: true,
      refundReason: 'other' as const,
    },
    caseState: { status: 'WAITING_DOCTOR' as const, tag: 'maybe_reply' as const },
    addsNothing: 0.95,
  }

  it('queues the refund', async () => {
    const outcome = await run({ ...given, requests: [answer] })
    expect(outcome.queue?.kind).toBe('REFUND')
  })

  it('adds nothing when the refund already waits', async () => {
    const outcome = await run({ ...given, requests: [answer, refund] })
    expect(outcome.queue).toBeNull()
  })
})

describe('a refund the patient asks for is never lost', () => {
  const ASKS = { refundRequest: 'asks' as const, newestAsksRefund: true }
  const NOTE_DAYS = { firstDay: day('2026-12-01'), lastDay: day('2026-12-03') }
  const pending = (kind: CaseRequest['kind']): CaseRequest => ({
    kind,
    submissionId: ORDER_ID,
    proposed: { firstDay: '2026-12-02', lastDay: '2026-12-03' },
    status: 'PENDING',
  })
  const asked = (tag: IntentTag, lastReply: TemplateId, slots = {}): Partial<Given> => ({
    history: [
      { from: 'patient', text: 'I want a refund.', sentAt: '2026-12-06T15:00:00.000Z' },
      {
        from: 'us',
        text: renderTemplate(lastReply, slots).text,
        sentAt: '2026-12-06T15:01:00.000Z',
        templateId: lastReply,
      },
    ],
    caseState: { status: 'WAITING_PATIENT', tag, lastReply },
  })
  const seen = (outcome: Outcome) =>
    outcome.queue?.kind === 'REFUND' ||
    (outcome.queue?.summary ?? '').includes('also asked for a refund')

  const WITH_REFUND = 'It has been two days. Please refund me.'
  it.each<[string, Given]>([
    [
      'status question after we asked why',
      {
        tag: 'note_status',
        body: 'Any update?',
        details: { refundRequest: 'asks', newestAsksRefund: false },
        ...asked('refund', 'ask_refund_reason'),
      },
    ],
    [
      'status question after we asked what the employer said',
      {
        tag: 'note_status',
        body: 'Any update?',
        details: { refundRequest: 'asks', newestAsksRefund: false, refundReason: 'not_accepted' },
        ...asked('employer_declined', 'employer_feedback'),
      },
    ],
    ['note_status', { tag: 'note_status', body: WITH_REFUND, details: ASKS }],
    [
      'days the note already covers',
      { tag: 'dates_wrong', body: WITH_REFUND, details: { ...ASKS, ...NOTE_DAYS } },
    ],
    [
      'days too long ago',
      {
        tag: 'dates_wrong',
        body: WITH_REFUND,
        details: { ...ASKS, firstDay: day('2026-09-01'), lastDay: day('2026-09-02') },
      },
    ],
    [
      'new days on an order under review',
      {
        tag: 'dates_wrong',
        body: WITH_REFUND,
        orders: [order({ status: 'PENDING_REVIEW' })],
        details: { ...ASKS, firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
      },
    ],
    ['unclear days', { tag: 'dates_wrong', body: WITH_REFUND, details: ASKS }],
    ['extension', { tag: 'extension', body: WITH_REFUND, details: ASKS }],
    ['diagnosis_change', { tag: 'diagnosis_change', body: WITH_REFUND, details: ASKS }],
    ['form', { tag: 'form', body: WITH_REFUND, details: ASKS }],
    ['general_question', { tag: 'general_question', body: WITH_REFUND, details: ASKS }],
    ['name_correction', { tag: 'name_correction', body: WITH_REFUND, details: ASKS }],
    ['accommodations', { tag: 'accommodations', body: WITH_REFUND, details: ASKS }],
    ['duplicate_submission', { tag: 'duplicate_submission', body: WITH_REFUND, details: ASKS }],
    ['denied_followup', { tag: 'denied_followup', body: WITH_REFUND, details: ASKS }],
    ['unclear message', { tag: 'other', probability: 0.3, body: WITH_REFUND, details: ASKS }],
    [
      'a corrected email address',
      {
        tag: 'refund',
        body: 'I never received my note. I want a refund. My email is robin.new@example.com',
        details: ASKS,
        change: { correctEmail: 'robin.new@example.com', wrongEmail: SENDER },
      },
    ],
    [
      'a bare refund request while a date change waits',
      {
        tag: 'refund',
        body: 'Please refund me',
        details: ASKS,
        requests: [pending('DATES')],
        caseState: { status: 'WAITING_DOCTOR', tag: 'dates_wrong', lastReply: 'queued_dates' },
      },
    ],
    [
      'an order we cannot find',
      { tag: 'note_status', body: WITH_REFUND, details: ASKS, orders: [] },
    ],
  ])('%s', async (_name, given) => {
    expect(seen(await run(given))).toBe(true)
  })

  it.each([
    'No he recibido mi nota. Quiero un reembolso.',
    'Still no note. Cancel my order and return my money',
    'Quiero que me devuelvan mi dinero',
  ])('hears a refund in "%s"', async (body) => {
    expect(seen(await run({ tag: 'note_status', body, details: ASKS }))).toBe(true)
  })

  it('does not guess the order when the wanted days match another one', async () => {
    const newer = order({
      id: 'c0ffee00-0000-4000-8000-000000000002',
      firstDayOff: new Date('2026-12-06T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-08T00:00:00.000Z'),
      createdAt: instantOf(at('2026-12-06T15:00:00.000Z')),
    })
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'My note is wrong, it should say December 1 to 3. Please refund me.',
      orders: [newer, order()],
      details: { ...ASKS, ...NOTE_DAYS },
    })
    expect(outcome.reply?.templateId).toBe('ask_which_submission')
    expect(outcome.queue?.kind).toBe('REVIEW')
    expect(seen(outcome)).toBe(true)
  })

  it('still queues the refund when the note could not be resent', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'I never received my note. I want a refund.',
      details: ASKS,
      noteUnwanted: 0.9,
    })
    expect(outcome.queue?.kind).toBe('REFUND')
    expect(outcome.reply?.templateId).toBe('queued_refund')
  })

  it('does not tell a patient to wait when their refund waits on an answer from them', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'Also, I do not need the note any more, please refund me.',
      details: { ...ASKS, refundReason: 'no_longer_needed' },
      history: [
        {
          from: 'us',
          text: 'Which card did you pay with?',
          sentAt: '2026-12-07T15:00:30.000Z',
          templateId: 'decision_needs_info',
        },
      ],
      requests: [{ ...pending('REFUND'), proposed: { reason: 'other' }, status: 'NEEDS_INFO' }],
      caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'decision_needs_info' },
    })
    expect(outcome.reply).toBeNull()
    expect(outcome.queue?.kind).toBe('REVIEW')
  })

  it('keeps the waiting refund and its reason when the patient asks how long it takes', async () => {
    const outcome = await run({
      tag: 'general_question',
      body: 'How long will it take for the refund to process?',
      orders: [
        order({
          status: 'MAYBE',
          maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
          maybeApprovedDays: 3,
          maybeEmailSentAt: new Date('2026-12-06T15:00:00.000Z'),
        }),
      ],
      details: ASKS,
      requests: [{ ...pending('REFUND'), proposed: { reason: 'not_accepted' } }],
      caseState: { status: 'WAITING_DOCTOR', tag: 'refund', lastReply: 'queued_refund' },
      addsNothing: 0.1,
    })
    expect(outcome.queue?.kind).toBe('REVIEW')
  })

  it('does not fail after resending the note, so a retry cannot send it twice', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'I never got my note, please refund me. My manager is boss@example.org',
      details: ASKS,
      failsNewAddress: true,
      mode: 'live',
    })
    expect(outcome.reply?.templateId).toBe('queued_refund_resent')
    expect(outcome.queue?.kind).toBe('REFUND')
  })

  it('tells the patient about the refund when the resend itself fails', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'I never received my note. I want a refund.',
      details: ASKS,
      failsResend: true,
      mode: 'live',
    })
    expect(outcome.queue?.kind).toBe('REFUND')
    expect(outcome.reply?.templateId).toBe('queued_refund')
  })

  it.each<[string, Partial<Given>]>([
    ['names two orders', { body: 'Where are #C0FFEE00 and #BEEF0000? Please refund both.' }],
    [
      'still did not say which order',
      {
        body: 'The one that is still being reviewed. I want a refund.',
        ...asked('note_status', 'ask_which_submission', { submissions: 'two orders' }),
      },
    ],
  ])('names the refund, on no order, when the patient %s', async (_name, given) => {
    const outcome = await run({
      tag: 'note_status',
      body: '',
      details: ASKS,
      orders: [
        order({
          id: 'beef0000-0000-4000-8000-000000000002',
          createdAt: instantOf(at('2026-12-05T15:00:00.000Z')),
        }),
        order({ status: 'PENDING_REVIEW' }),
      ],
      ...given,
    })
    expect(outcome.queue?.kind).toBe('REVIEW')
    expect(seen(outcome)).toBe(true)
  })

  it('names a refund asked for earlier on the change the patient then explained', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: 'It should say remote employee.',
      details: {
        refundRequest: 'asks',
        newestAsksRefund: false,
        employerNextStep: 'other_change',
        requestedChange: 'Say remote employee',
      },
      ...asked('employer_declined', 'ask_employer_change'),
    })
    expect(outcome.queue).not.toBeNull()
    expect(seen(outcome)).toBe(true)
  })

  it.each([
    'Give me my $39 back',
    'Quiero un rembolso',
    'I want a refound',
    'Please return my payment',
  ])('hears "%s" without a word list', async (body) => {
    expect(seen(await run({ tag: 'note_status', body, details: ASKS }))).toBe(true)
  })

  it('hands over a double charge the model reads as a status question', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'You charged me twice',
      details: { refundReason: 'duplicate_charge', newestAsksRefund: true },
    })
    expect(outcome.queue?.proposed).toMatchObject({ reason: 'duplicate_charge' })
  })

  describe('with two orders, one of them refunded or waiting for it', () => {
    const OTHER = 'beef0000-0000-4000-8000-000000000002'
    const older = order({
      id: OTHER,
      firstDayOff: new Date('2026-08-03T00:00:00.000Z'),
      lastDayOff: new Date('2026-08-04T00:00:00.000Z'),
      createdAt: instantOf(at('2026-08-03T15:00:00.000Z')),
    })
    const waitsOnOther = [{ kind: 'REFUND', submissionId: OTHER }] as never

    it.each<[string, Partial<Given>]>([
      ['the other order waits on another case', { openRequests: waitsOnOther }],
      [
        'the newest order was refunded and the tag is about something else',
        {
          orders: [
            order({ stripeRefundId: 're_1', createdAt: instantOf(at('2026-12-06T15:00:00.000Z')) }),
            older,
          ],
          tag: 'general_question',
        },
      ],
      [
        'the newest order was refunded',
        {
          orders: [
            order({ stripeRefundId: 're_1', createdAt: instantOf(at('2026-12-06T15:00:00.000Z')) }),
            older,
          ],
          tag: 'refund',
        },
      ],
    ])('names the refund and picks no order when %s', async (_name, given) => {
      const outcome = await run({
        tag: 'note_status',
        body: 'I also want a refund for my other order',
        orders: [order(), older],
        details: { ...ASKS, refundReason: 'other', refundForAnotherOrder: true },
        ...given,
      })
      expect(outcome.queue?.kind).toBe('REVIEW')
      expect(seen(outcome)).toBe(true)
      expect(outcome.reply?.templateId).not.toBe('refund_already_started')
      if (given.orders) expect(outcome.queue?.submissionId).toBeNull()
    })
  })

  it.each<[string, Partial<Given>]>([
    [
      'names another order',
      { body: 'Can I get my money back for order #BEEF0000?', details: ASKS },
    ],
    [
      'was charged twice',
      {
        body: 'You charged me twice!',
        details: { refundReason: 'duplicate_charge', newestAsksRefund: true },
      },
    ],
    [
      'no longer wants it',
      {
        tag: 'dates_wrong',
        body: "I don't want a refund anymore. #C0FFEE00 should say December 2 to 4.",
        details: {
          refundRequest: 'not_asking',
          newestAsksRefund: false,
          firstDay: day('2026-12-02'),
          lastDay: day('2026-12-04'),
        },
      },
    ],
  ])('tells Jason about the refund when one waits and the patient %s', async (_name, given) => {
    const outcome = await run({
      tag: 'general_question',
      body: '',
      orders: [
        order(),
        order({
          id: 'beef0000-0000-4000-8000-000000000002',
          createdAt: instantOf(at('2026-08-03T15:00:00.000Z')),
        }),
      ],
      openRequests: [{ kind: 'REFUND', submissionId: ORDER_ID }] as never,
      ...given,
    })
    expect(outcome.queue?.summary).toContain('refund')
  })

  it.each<[string, Partial<Given>, TemplateId]>([
    [
      'waits',
      {
        orders: [order(), order({ id: 'beef0000-0000-4000-8000-000000000002' })],
        openRequests: [{ kind: 'REFUND', submissionId: ORDER_ID }] as never,
        requests: [
          {
            kind: 'REFUND',
            submissionId: ORDER_ID,
            proposed: { reason: 'no_longer_needed', details: null },
            status: 'PENDING',
          },
        ],
        caseState: { status: 'WAITING_DOCTOR', tag: 'refund', lastReply: 'queued_refund' },
      },
      'request_pending',
    ],
    [
      'was paid',
      {
        orders: [
          order({ stripeRefundId: 're_1', createdAt: instantOf(at('2026-12-06T15:00:00.000Z')) }),
          order({
            id: 'beef0000-0000-4000-8000-000000000002',
            createdAt: instantOf(at('2026-08-03T15:00:00.000Z')),
          }),
        ],
      },
      'refund_already_started',
    ],
  ])('answers "when will I get my refund?" when it %s, with no new item', async (_n, given, id) => {
    const outcome = await run({
      tag: 'refund',
      body: 'When will I get my refund?',
      details: { ...ASKS, refundForAnotherOrder: false },
      ...given,
    })
    expect(outcome.reply?.templateId).toBe(id)
    expect(outcome.queue).toBeNull()
  })

  it.each([
    "I can't request a refund on your website. Please cancel my order.",
    "I don't want a refund as store credit, I want my money.",
    "I didn't ask for a refund before. Please cancel my order now.",
    "I don't need a refund for the first one, just for the second one.",
  ])('does not take "%s" for a patient who wants none', async (body) => {
    const details = { ...ASKS, refundReason: 'no_longer_needed' as const }
    const outcome = await run({ tag: 'refund', body, details })
    expect(outcome.queue?.kind).toBe('REFUND')
  })

  it('queues the refund when the same dates were approved before', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'It should say December 2 to 4. I also want a refund.',
      details: {
        ...ASKS,
        refundReason: 'no_longer_needed',
        firstDay: day('2026-12-02'),
        lastDay: day('2026-12-04'),
      },
      requests: [
        {
          kind: 'DATES',
          submissionId: ORDER_ID,
          proposed: { firstDay: '2026-12-02', lastDay: '2026-12-04' },
          status: 'APPROVED',
        },
      ],
    })
    expect(outcome.queue?.kind).toBe('REFUND')
  })

  it('notes that no refund is wanted for this order', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: "I'm not asking for a refund for this order, just make it December 2 to 4.",
      details: {
        refundRequest: 'not_asking',
        newestAsksRefund: false,
        firstDay: day('2026-12-02'),
        lastDay: day('2026-12-04'),
      },
    })
    expect(outcome.queue?.summary).toContain('do not want a refund')
  })

  it('adds no refund when the patient only asks not to void the note', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: "Please don't void my note. It should say December 2 to 3.",
      details: { ...NOTE_DAYS, refundRequest: 'not_asking', newestAsksRefund: false },
    })
    expect(outcome.queue?.summary ?? '').not.toContain('refund')
    expect(outcome.queue?.reason ?? '').not.toContain('refund')
  })

  it('does not say a paid refund was asked for again on an item for the same order', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: "I still haven't received my refund. How long will it take?",
      orders: [
        order({
          status: 'DENIED',
          stripeRefundId: 're_1',
          createdAt: instantOf(at('2026-12-06T15:00:00.000Z')),
        }),
        order({
          id: 'beef0000-0000-4000-8000-000000000002',
          createdAt: instantOf(at('2026-08-03T15:00:00.000Z')),
        }),
      ],
      details: { ...ASKS, refundForAnotherOrder: false },
    })
    expect(outcome.queue?.kind).toBe('REVIEW')
    expect(outcome.queue?.summary).not.toContain('refund')
  })

  it('names a refund wanted only if we cannot help beside an unsure reply', async () => {
    const outcome = await run({
      tag: 'refund',
      probability: 0.4,
      body: "I'd like a refund if I am unable to receive the note.",
      details: { refundRequest: 'not_asking', newestAsksRefund: false },
    })
    expect(outcome.reply?.templateId).toBe('clarify')
    expect(outcome.queue?.summary).toContain('mentions a refund')
  })

  it('does not resend a note that was refunded', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Where is my note?',
      orders: [order({ stripeRefundId: 're_1' })],
    })
    expect(outcome.reply?.templateId).toBe('refund_already_started')
    expect(outcome.queue).toBeNull()
  })

  it('names a refund for one order while a refund for another waits', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'It should be December 2 to 3. I want a refund for this one too.',
      details: { ...ASKS, firstDay: day('2026-12-02'), lastDay: day('2026-12-03') },
      requests: [{ ...pending('REFUND'), submissionId: 'c0ffee00-0000-4000-8000-000000000009' }],
    })
    expect(outcome.queue?.kind).toBe('DATES')
    expect(seen(outcome)).toBe(true)
  })

  it('tells Jason when a declined refund is asked for again', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Where is my note? I still want my refund.',
      details: ASKS,
      requests: [{ ...pending('REFUND'), proposed: { reason: 'other' }, status: 'DECLINED' }],
    })
    expect(seen(outcome)).toBe(true)
  })

  it('keeps a new address given with a refund while another request waits', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Please refund me. My email is now robin.new@example.com',
      details: ASKS,
      change: { correctEmail: 'robin.new@example.com' },
      requests: [pending('DATES')],
      caseState: { status: 'WAITING_DOCTOR', tag: 'dates_wrong', lastReply: 'queued_dates' },
    })
    expect(outcome.queue).toMatchObject({
      kind: 'REFUND',
      proposed: { correctEmail: 'robin.new@example.com' },
    })
  })

  it('notes a refund wanted only if we cannot help, on the refusal and on a later item', async () => {
    const only = { refundRequest: 'not_asking' as const, newestAsksRefund: false }
    const body = 'It must say December 1 to 3. If you cannot fix it, refund me.'
    const refused = await run({ tag: 'dates_wrong', body, details: { ...only, ...NOTE_DAYS } })
    expect(refused.queue?.summary).toContain('mentions a refund')
    const later = await run({
      tag: 'dates_wrong',
      body: 'December 2 to 4',
      details: { ...only, firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
      history: [{ from: 'patient', text: body, sentAt: '2026-12-06T15:00:00.000Z' }],
    })
    expect(later.queue?.kind).toBe('DATES')
    expect(later.queue?.summary).toContain('mentions a refund')
  })

  it('does not queue one when the patient chose a change to the note', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: 'No, leave the diagnosis off.',
      details: { refundRequest: 'asks', newestAsksRefund: false },
      ...asked('employer_declined', 'diagnosis_privacy'),
    })
    expect(outcome.queue?.kind).not.toBe('REFUND')
  })

  it('resends the missing note and queues the refund in one reply', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Where is my note? I want a refund',
      details: ASKS,
    })
    expect(outcome.reply?.templateId).toBe('queued_refund_resent')
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  })

  it('tells Jason when it could not check, and keeps the note it resent', async () => {
    const outcome = await run({ tag: 'note_status', body: WITH_REFUND, failsReading: true })
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.queue?.reason).toContain('could not check')
  })

  it.each<[string, Partial<Given>]>([
    [
      'the patient is not asking',
      { body: "I'm not asking for a refund. Where is my note?", details: ASKS },
    ],
    [
      'the patient took it back',
      {
        body: 'Forget it, I will keep the note. Any update?',
        details: { refundRequest: 'not_asking', newestAsksRefund: false },
        ...asked('refund', 'ask_refund_reason'),
      },
    ],
    [
      'one already waits on another case',
      { body: WITH_REFUND, details: ASKS, openRequests: [{ kind: 'REFUND' }] as never },
    ],
    [
      'the order was already refunded',
      { body: WITH_REFUND, details: ASKS, orders: [order({ stripeRefundId: 're_1' })] },
    ],
  ])('adds nothing when %s', async (_name, given) => {
    const outcome = await run({ tag: 'note_status', body: '', ...given })
    expect(seen(outcome)).toBe(false)
  })
})

describe('a request like one already made', () => {
  const PENDING_DATES: CaseRequest = {
    kind: 'DATES',
    submissionId: ORDER_ID,
    proposed: { firstDay: '2026-12-02', lastDay: '2026-12-03' },
    status: 'PENDING',
  }

  it('sends Jason the corrected dates while the first ones still wait', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'Sorry, it should be December 2 to December 4.',
      details: {
        dateChange: 'correction',
        firstDay: day('2026-12-02'),
        lastDay: day('2026-12-04'),
      },
      requests: [PENDING_DATES],
      caseState: { status: 'WAITING_DOCTOR', tag: 'dates_wrong', lastReply: 'queued_dates' },
      addsNothing: 0.1,
    })
    expect(outcome.queue).toMatchObject({
      kind: 'DATES',
      proposed: { firstDay: '2026-12-02', lastDay: '2026-12-04' },
    })
  })

  it.each(['APPROVED', 'PENDING'] as const)(
    'queues the same refund for a second order while the first is %s',
    async (status) => {
      const made: CaseRequest = {
        kind: 'REFUND',
        submissionId: 'c0ffee00-0000-4000-8000-000000000009',
        proposed: { reason: 'no_longer_needed', details: null },
        status,
      }
      const outcome = await run({
        tag: 'refund',
        body: 'Please refund this one too, I do not need it.',
        details: { refundRequest: 'asks', refundReason: 'no_longer_needed' },
        requests: [made],
        ...(status === 'PENDING' && {
          caseState: {
            status: 'WAITING_DOCTOR' as const,
            tag: 'refund' as const,
            lastReply: 'queued_refund' as const,
          },
          addsNothing: 0.1,
        }),
      })
      expect(outcome.queue).toMatchObject({ kind: 'REFUND', submissionId: ORDER_ID })
    }
  )
})

describe('an answer to how many days the doctor can approve', () => {
  const limited = order({
    status: 'MAYBE',
    maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
    maybeApprovedDays: 3,
    maybeEmailSentAt: at('2026-12-01T16:00:00.000Z'),
  })

  it.each([
    ['2026-12-05', 'queued_maybe_over_limit'],
    ['2026-12-03', 'queued_maybe_reply'],
  ])(
    'keeps the answer for Jason, and names the limit only when it is passed: %s',
    async (last, reply) => {
      const outcome = await run({
        tag: 'maybe_reply',
        body: 'Can we do these days?',
        orders: [limited],
        details: {
          firstDay: day('2026-12-01'),
          lastDay: day(last),
          maybeAnswerSummary: 'Asks for these days',
        },
      })
      expect(sees(outcome)).toEqual({ reply, queue: 'MAYBE_REPLY' })
      expect(outcome.reply?.text.includes('up to 3 days in a row')).toBe(last === '2026-12-05')
    }
  )

  it('does not count days when the patient names only one date', async () => {
    const outcome = await run({
      tag: 'maybe_reply',
      body: 'Three days, but the final day needs to be December 9.',
      orders: [limited],
      details: { lastDay: day('2026-12-09'), maybeAnswerSummary: 'Three days, ending December 9' },
    })
    expect(sees(outcome)).toEqual({ reply: 'queued_maybe_reply', queue: 'MAYBE_REPLY' })
    expect(outcome.queue?.summary).toBe('Three days, ending December 9')
  })
})

describe('the date the doctor saw the patient', () => {
  it('explains it cannot change when the excused days stay the same', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'Make the date of service December 1. My days off, December 1 to 3, are right.',
      details: {
        aboutIssueDate: true,
        firstDay: day('2026-12-01'),
        lastDay: day('2026-12-03'),
      },
    })
    expect(sees(outcome)).toEqual({ reply: 'cannot_modify', queue: null })
  })

  it.each([null, day('2026-12-01')])(
    'still queues new days off asked for with it, first day %s',
    async (firstDay) => {
      const outcome = await run({
        tag: 'issue_or_eval_date',
        body: 'It should say I was seen on December 1, and I can go back after December 2.',
        details: { aboutIssueDate: true, firstDay, lastDay: day('2026-12-02') },
      })
      expect(sees(outcome)).toEqual({ reply: 'queued_dates', queue: 'DATES' })
    }
  )
})

describe('days the note already covers', () => {
  it('asks how long when the patient is still sick, instead of saying it is covered', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'I am still pretty sick, still need some rest.',
      details: {
        dateChange: 'correction',
        firstDay: day('2026-12-01'),
        lastDay: day('2026-12-03'),
        extensionReason: 'still sick',
        symptomsContinue: true,
      },
    })
    expect(sees(outcome)).toEqual({ reply: 'ask_extension_dates', queue: null })
  })
})

describe('where is my note', () => {
  const pending = order({ status: 'PENDING_REVIEW' })

  it('answers the first two chasers, then stays quiet while nothing is new', async () => {
    const first = await run({ tag: 'note_status', body: 'Any update?', orders: [pending] })
    expect(sees(first)).toEqual({ reply: 'awaiting_review', queue: null })
    const second = await run({
      tag: 'note_status',
      body: 'Hello? Any update?',
      orders: [pending],
      history: [wrote('Any update?'), sent('awaiting_review')],
    })
    expect(sees(second)).toEqual({ reply: 'still_reviewing', queue: null })
    const history = [
      wrote('Any update?'),
      sent('awaiting_review'),
      wrote('Hello?'),
      sent('still_reviewing'),
    ]
    const third = await run({ tag: 'note_status', body: '??', orders: [pending], history })
    expect(sees(third)).toEqual({ reply: null, queue: null })
    expect(third.toJason).toBeNull()
    expect(third.patientCase.status).toBe('CLOSED')
  })

  it('answers a bare nudge the classifier cannot place, instead of asking what they mean', async () => {
    const outcome = await run({
      tag: 'note_status',
      probability: 0.47,
      body: '??',
      orders: [pending],
      history: [wrote('Any update?'), sent('awaiting_review')],
      caseState: { status: 'OPEN', tag: 'note_status', lastReply: 'awaiting_review' },
    })
    expect(sees(outcome)).toEqual({ reply: 'still_reviewing', queue: null })
  })

  it('still tells Jason when a repeated chaser says something new', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Any update? I also need it to say December 9.',
      orders: [pending],
      history: [sent('awaiting_review'), sent('still_reviewing')],
      addsNothing: 0.1,
    })
    expect(sees(outcome)).toEqual({ reply: 'queued_while_reviewing', queue: 'REVIEW' })
  })

  it.each([
    ['another request is open', { openRequests: ['DATES'] }],
    ['the order is under review', { orders: [order({ status: 'PENDING_REVIEW' })] }],
  ])('tells Jason about something new when %s', async (_name, given) => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Any update? I also need it to cover December 9, my fever is back.',
      history: [
        { from: 'patient', text: 'Any update?', sentAt: '2026-12-05T10:00:00.000Z' },
        {
          from: 'us',
          text: 'Still in review.',
          sentAt: '2026-12-05T11:00:00.000Z',
          templateId: 'awaiting_review',
        },
      ],
      addsNothing: 0.1,
      ...given,
    })
    expect(outcome.queue?.kind).toBe('REVIEW')
  })

  it('reads an employer who wants the note as a status question while it is under review', async () => {
    const outcome = await run({
      tag: 'employer_declined',
      body: 'My manager wants the note right now.',
      orders: [pending],
    })
    expect(sees(outcome)).toEqual({ reply: 'awaiting_review', queue: null })
  })

  it('sends no note to a patient who does not want it sent', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'I need the visit summary, not the note again.',
      noteUnwanted: 0.9,
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).not.toBeNull()
  })

  it('answers when the note will come after a patient takes the refund back', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'Do not void the note. When will I get it?',
      orders: [order({ status: 'PENDING_REVIEW' })],
      details: { refundRequest: 'not_asking', newestAsksRefund: false, refundReason: 'other' },
      history: [wrote('Refund please, this is slow'), sent('ask_refund_reason')],
      caseState: { status: 'WAITING_PATIENT', tag: 'refund', lastReply: 'ask_refund_reason' },
    })
    expect(sees(outcome)).toEqual({ reply: 'awaiting_review', queue: null })
  })

  it('resends the one approved note when the other orders were denied', async () => {
    const approved = order()
    const denied = order({
      id: 'c0ffee00-0000-4000-8000-000000000002',
      status: 'DENIED',
      createdAt: instantOf(at('2026-12-01T15:20:00.000Z')),
    })
    const outcome = await run({
      tag: 'note_status',
      body: 'I never got it.',
      orders: [denied, approved],
    })
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.submissionId).toBe(approved.id)
  })
})

describe('a corrected email address', () => {
  it('becomes an item for Jason with the order found under the old address', async () => {
    const mistyped = order({ email: 'robin.river@exmaple.com' })
    const outcome = await run({
      tag: 'wrong_email',
      body: 'I typed robin.river@exmaple.com by mistake. This address is right.',
      orders: [],
      elsewhere: [mistyped],
      change: { correctEmail: SENDER, wrongEmail: mistyped.email },
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.reply?.text).not.toContain('exmaple')
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      submissionId: ORDER_ID,
      proposed: {
        correctEmail: SENDER,
        emailOnOrder: 'robin.river@exmaple.com',
        orderGuess: true,
      },
    })
    expect(outcome.queue?.summary).toContain(`to ${SENDER}`)
  })

  it('never resends the note to the old address when a status question names a new one', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'I never got my note. My email is robin.new@example.com',
      change: { correctEmail: 'robin.new@example.com' },
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      submissionId: ORDER_ID,
      proposed: { correctEmail: 'robin.new@example.com', emailOnOrder: SENDER },
    })
    expect(outcome.workflow).toEqual({ tag: 'wrong_email', by: 'rule' })
  })

  it('resends as usual when the address named is not theirs', async () => {
    const outcome = await run({
      tag: 'note_status',
      body: 'I never got my note, and hr@example.org wants it.',
    })
    expect(outcome.reply?.templateId).toBe('note_resent')
  })
})

describe('a new address inside another request', () => {
  const change = { correctEmail: 'robin.new@example.com' }

  it('stops the resend a refund for a missing note would make', async () => {
    const outcome = await run({
      tag: 'refund',
      body: 'I never received my note. My email is robin.new@example.com, I typed the wrong one. Otherwise refund me.',
      details: { refundRequest: 'asks', newestAsksRefund: true, refundReason: 'other' },
      change,
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.queue?.summary).toContain('robin.new@example.com')
  })

  it('is on the item for new dates', async () => {
    const outcome = await run({
      tag: 'dates_wrong',
      body: 'Dates should be December 1 to 4, and send it to robin.new@example.com, my email was wrong.',
      details: {
        dateChange: 'correction',
        firstDay: day('2026-12-01'),
        lastDay: day('2026-12-04'),
      },
      change,
    })
    expect(outcome.queue).toMatchObject({
      kind: 'DATES',
      proposed: { correctEmail: 'robin.new@example.com' },
    })
  })
})

describe('mail that is not from a patient', () => {
  const body = 'Grow your clinic with our marketing package. Reply for a quote.'

  it('gets no reply, no draft and no item', async () => {
    const outcome = await run({ tag: 'not_patient', body, orders: [] })
    expect(sees(outcome)).toEqual({ reply: null, queue: null })
    expect(outcome.toJason).toBeNull()
    expect(outcome.patientCase.status).toBe('CLOSED')
  })

  it('goes to Jason with no draft when the model is less sure', async () => {
    const outcome = await run({ tag: 'not_patient', probability: 0.8, body, orders: [] })
    expect(sees(outcome)).toEqual({ reply: null, queue: 'REVIEW' })
  })

  it('is never dropped when the sender has an order or wrote before', async () => {
    const patient = await run({ tag: 'not_patient', body })
    expect(patient.patientCase.status).not.toBe('CLOSED')
    const known = await run({ tag: 'not_patient', body, orders: [], history: [wrote('Hello')] })
    expect(known.patientCase.status).not.toBe('CLOSED')
  })
})
