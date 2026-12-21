import { describe, expect, it, vi } from 'vitest'
import { knowledgeFakes, reissueFakes } from './reissue-fakes'
import type { EmailAgentSubmission } from '@/db/email-agent'
import type { SnapshotOrder } from '@/db/patient-snapshot'
import { instantOf, parseDateOnly, parseInstant, type DateOnly, type Instant } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import { NO_DETAILS } from '../extract-request'
import { AGENT_SENDER } from '../senders'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import { renderTemplate, wrapEmailBody } from '../templates'
import {
  ACKNOWLEDGES_THRESHOLD,
  EMERGENCY_THRESHOLD,
  STATUS_REPLY_HOURS,
  ADDS_NOTHING_THRESHOLD,
  processEmail,
  type InboundEmail,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'

const SENDER = 'pat.example@example.com'
const SUBMISSION_ID = '914645e0-0000-4000-8000-000000000001'
const OTHER_ID = 'a1b2c3d4-0000-4000-8000-000000000002'
const IN_HOURS = '2026-12-07T15:00:00.000Z'
const AFTER_MIDNIGHT = '2026-12-06T07:00:00.000Z'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: ['note_status', 'technical_issue'],
}

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: `Pat Example <${SENDER}>`,
  subject: 'Where is my note? #914645E0',
  bodyText: 'Hi, I paid yesterday and have not received my note.',
  receivedAt: IN_HOURS,
  lastSystemEmail: 'payment',
}

const NOTHING_EXTRACTED: NoteStatusExtraction = {
  reference: null,
  firstName: null,
  lastName: null,
  dateOfBirth: null,
}

function at(value: string): Instant {
  const instant = parseInstant(value)
  if (!instant) throw new Error(`bad instant ${value}`)
  return instant
}

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`bad day ${value}`)
  return parsed
}

function verdict(tag: IntentTag, top = 0.9): IntentVerdict {
  const rest = (1 - top) / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(INTENT_TAGS.map((other) => [other, rest])) as Record<
    IntentTag,
    number
  >
  probabilities[tag] = top
  return { tag, probabilities, model: 'telnyx/decision-flash' }
}

function submission(overrides: Partial<EmailAgentSubmission> = {}): EmailAgentSubmission {
  return {
    id: SUBMISSION_ID,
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
    patientFirstName: 'Pat',
    createdAt: instantOf(at('2026-12-01T15:00:00.000Z')),
    ...overrides,
  }
}

type Rows = Partial<Record<SubmissionQuery['by'], EmailAgentSubmission[]>>

function fakeDeps(
  options: {
    emergency?: number
    intent?: IntentVerdict
    extracted?: Partial<NoteStatusExtraction>
    rows?: Rows
    verification?: { id: string } | null
    resendError?: Error
    now?: string
  } = {}
) {
  const deps = {
    checkSafety: vi.fn(async () => ({
      emergency: options.emergency ?? 0.01,
      model: 'telnyx/decision-flash',
    })),
    classifyIntent: vi.fn(async () => options.intent ?? verdict('note_status')),
    extract: vi.fn(async () => ({ ...NOTHING_EXTRACTED, ...options.extracted })),
    extractRequest: vi.fn(async () => NO_DETAILS),
    extractReplyDetails: vi.fn(async () => ({ followUp: null })),
    ...knowledgeFakes(),
    findSubmissions: vi.fn(async (query: SubmissionQuery) => options.rows?.[query.by] ?? []),
    getActiveVerification: vi.fn(async () =>
      options.verification === undefined
        ? {
            id: 'ver_1',
            medicalRecordNumber: 'TESTMRN1',
            verificationSlug: 'v_test',
            issueDate: new Date(0),
          }
        : options.verification && {
            ...options.verification,
            medicalRecordNumber: 'TESTMRN1',
            verificationSlug: 'v_test',
            issueDate: new Date(0),
          }
    ),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => {
      if (options.resendError) throw options.resendError
      return input
    }),
    now: vi.fn(() => at(options.now ?? IN_HOURS)),
    ...reissueFakes(),
  } satisfies WorkflowDeps
  return deps
}

const dryRun = { mode: 'dry-run' as const, gate: GATE }
const live = { mode: 'live' as const, gate: GATE }

describe('processEmail: safety, classify, gate', () => {
  it('sends an emergency to Jason with the safety reply and stops', async () => {
    const deps = fakeDeps({ emergency: EMERGENCY_THRESHOLD })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.toJason).toEqual({ reason: 'emergency' })
    expect(outcome.reply?.templateId).toBe('emergency')
    expect(outcome.reply?.text).toContain('call 911')
    expect(outcome.reply?.text).toContain('closest Emergency Room')
    expect(outcome.reply?.text).toContain(
      'Dial 988 from your phone or visit https://988lifeline.org'
    )
    expect(outcome.intent).toBeNull()
    expect(deps.classifyIntent).not.toHaveBeenCalled()
  })

  it('treats a score just under the threshold as no emergency', async () => {
    const deps = fakeDeps({ emergency: EMERGENCY_THRESHOLD - 0.01, rows: { email: [] } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.toJason).toBeNull()
    expect(deps.classifyIntent).toHaveBeenCalledOnce()
  })

  it('passes the subject, body, time and last system email to both models', async () => {
    const deps = fakeDeps()
    await processEmail(EMAIL, deps, dryRun)
    const input = {
      messages: [
        {
          from: 'patient',
          text: `Subject: ${EMAIL.subject}\n\n${EMAIL.bodyText}`,
          sentAt: IN_HOURS,
        },
      ],
      lastSystemEmail: 'payment',
    }
    expect(deps.checkSafety).toHaveBeenCalledWith(input)
    expect(deps.classifyIntent).toHaveBeenCalledWith(input)
  })

  it('asks one clarifying question when the gate is unsure, and waits on the patient', async () => {
    const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.gate).toEqual({
      pass: false,
      unsure: true,
      reason: expect.stringContaining('threshold'),
    })
    expect(outcome.workflow).toBeNull()
    expect(outcome.reply?.templateId).toBe('clarify')
    expect(outcome.reply?.text).toContain('Could you tell us what you need help with?')
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toBeNull()
    expect(outcome.patientCase.status).toBe('WAITING_PATIENT')
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('greets and signs a Spanish clarifying question in Spanish', async () => {
    const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
    deps.clarify.mockResolvedValue({ question: '¿En qué le podemos ayudar?', language: 'es' })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.text).toBe(wrapEmailBody('¿En qué le podemos ayudar?', 'es'))
  })

  it('never asks a second clarifying question once the case has had one', async () => {
    for (const caseState of [
      {
        status: 'WAITING_PATIENT' as const,
        tag: null,
        lastReply: 'clarify' as const,
        clarified: true,
      },
      { status: 'WAITING_DOCTOR' as const, tag: null, lastReply: null, clarified: true },
    ]) {
      const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
      const outcome = await processEmail({ ...EMAIL, caseState }, deps, dryRun)
      expect(outcome.reply).toBeNull()
      expect(outcome.toJason?.reason).toMatch(/^still unclear after a clarifying question: /)
      expect(outcome.queue?.kind).toBe('REVIEW')
      expect(deps.clarify).not.toHaveBeenCalled()
    }
  })

  it('hands off instead of sending a clarifying question that fails guardrails', async () => {
    const refused = [
      ['Your note will be approved, is that what you need?', 'banned promise'],
      ['Is it about your note? Or a refund?', 'not exactly one question'],
      ['Is this about your note from 3 days ago?', 'number 3 is not in the sources'],
      ['Do you want a refund?', 'forbidden phrase'],
      [`${'Could you tell us more '.repeat(20)}?`, 'question too long'],
    ] as const
    for (const [question, why] of refused) {
      const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
      deps.clarify.mockResolvedValue({ question, language: 'en' })
      const outcome = await processEmail(EMAIL, deps, dryRun)
      expect(outcome.reply).toBeNull()
      expect(outcome.toJason?.reason).toContain(`clarifying question refused: ${why}`)
    }
  })

  it('sends a switched-off tag to Jason without a clarifying question', async () => {
    const deps = fakeDeps({ intent: verdict('refund') })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.toJason).toEqual({ reason: 'refund is switched off' })
    expect(deps.clarify).not.toHaveBeenCalled()
    expect(deps.judgeKnowledge).not.toHaveBeenCalled()
  })

  it('sends a passing tag without a workflow to Jason', async () => {
    const deps = fakeDeps({ intent: verdict('technical_issue') })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.gate).toEqual({ pass: true, tag: 'technical_issue' })
    expect(outcome.toJason).toEqual({ reason: 'no workflow' })
    expect(deps.extract).not.toHaveBeenCalled()
  })
})

describe('processEmail: a message on a closed case', () => {
  const closed = {
    ...EMAIL,
    bodyText: 'Thank you so much!',
    caseState: {
      status: 'CLOSED' as const,
      tag: 'refund' as const,
      lastReply: 'decision_refund_issued' as const,
      clarified: false,
    },
  }

  it('keeps the case closed and sends nothing when the decision model reads only thanks', async () => {
    const deps = fakeDeps()
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)

    const outcome = await processEmail(closed, deps, live)

    expect(deps.acknowledgesOnly).toHaveBeenCalledWith(expect.objectContaining(closed))
    expect(outcome.patientCase).toEqual({ status: 'CLOSED' })
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toBeNull()
    expect(outcome).not.toHaveProperty('staysClosed')
    expect(deps.classifyIntent).not.toHaveBeenCalled()
  })

  it('reopens and handles the message when the patient asks for something', async () => {
    const deps = fakeDeps({ rows: { email: [] } })
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD - 0.01)

    const outcome = await processEmail(
      { ...closed, bodyText: 'I am still waiting for my refund.' },
      deps,
      live
    )

    expect(outcome.patientCase.status).not.toBe('CLOSED')
    expect(deps.classifyIntent).toHaveBeenCalledOnce()
  })

  it('checks safety before asking whether the message only thanks us', async () => {
    const deps = fakeDeps({ emergency: EMERGENCY_THRESHOLD })
    deps.acknowledgesOnly.mockResolvedValue(1)

    const emergency = await processEmail(closed, deps, live)
    expect(emergency.toJason).toEqual({ reason: 'emergency' })
    expect(deps.acknowledgesOnly).not.toHaveBeenCalled()
  })
})

describe('processEmail: a thank-you asks for nothing', () => {
  const THANKS: InboundEmail = { ...EMAIL, subject: 'Re: Your note', bodyText: 'Ok, thank you!' }
  const pending = { kind: 'DATES' as const, proposed: {}, status: 'PENDING' as const }
  const queuedReply = renderTemplate('queued_dates').text

  function thanking() {
    const deps = fakeDeps({ rows: { email: [submission()] } })
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)
    return deps
  }

  function quiet(outcome: Awaited<ReturnType<typeof processEmail>>) {
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toBeNull()
    expect(outcome.actions).toEqual([])
    expect(outcome.patientCase).toEqual({ status: 'CLOSED' })
  }

  it('sends nothing, and no request_pending, when a request is already with the doctor', async () => {
    const deps = thanking()
    const email: InboundEmail = {
      ...THANKS,
      history: [
        { from: 'patient', text: 'Subject: Dates\n\nPlease change them.', sentAt: IN_HOURS },
        { from: 'us', text: queuedReply, sentAt: IN_HOURS },
      ],
      requests: [pending],
      caseState: {
        status: 'WAITING_DOCTOR',
        tag: 'dates_wrong',
        lastReply: 'queued_dates',
        clarified: false,
      },
    }
    quiet(await processEmail(email, deps, live))
    expect(deps.classifyIntent).not.toHaveBeenCalled()
  })

  it('does not repeat the doctor question once the answer to it is queued', async () => {
    const deps = thanking()
    const maybe = {
      ...submission({
        status: 'MAYBE',
        maybeReason: 'MORE_INFO_NEEDED',
        maybeEmailSentAt: instantOf(at('2026-12-05T15:00:00.000Z')),
      }),
      reviewedAt: null,
      approvalEmailSentAt: null,
      denialEmailSentAt: null,
      refundedAt: null,
    }
    deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders: [maybe], openCases: [] })
    const email: InboundEmail = {
      ...THANKS,
      history: [{ from: 'us', text: renderTemplate('queued_maybe_reply').text, sentAt: IN_HOURS }],
      requests: [{ kind: 'MAYBE_REPLY', proposed: {}, status: 'PENDING' }],
      caseState: {
        status: 'WAITING_DOCTOR',
        tag: 'maybe_reply',
        lastReply: 'queued_maybe_reply',
        clarified: false,
      },
    }
    quiet(await processEmail(email, deps, live))
    quiet(
      await processEmail(
        { ...email, requests: [{ kind: 'REVIEW', proposed: {}, status: 'PENDING' }] },
        deps,
        live
      )
    )
  })

  it('sends nothing for a thank-you that starts a thread or follows a team member', async () => {
    quiet(await processEmail(THANKS, thanking(), live))
    const afterJason: InboundEmail = {
      ...THANKS,
      history: [{ from: 'team', text: 'Here is your updated note. Jason', sentAt: IN_HOURS }],
      caseState: { status: 'NEEDS_HUMAN', tag: null, lastReply: null, clarified: false },
    }
    quiet(await processEmail(afterJason, thanking(), live))
  })

  it('handles the message as usual when it asks for something', async () => {
    const deps = thanking()
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD - 0.01)
    const outcome = await processEmail(
      { ...THANKS, bodyText: 'Thanks, but can you resend it?' },
      deps,
      live
    )
    expect(outcome.reply?.templateId).toBe('note_resent')
  })

  it('reads a short reply as an answer while we wait on the patient', async () => {
    const asked = thanking()
    const waiting: InboundEmail = {
      ...THANKS,
      bodyText: 'Ok',
      caseState: {
        status: 'WAITING_PATIENT',
        tag: 'note_status',
        lastReply: 'ask_reference',
        clarified: false,
      },
    }
    await processEmail(waiting, asked, live)
    expect(asked.acknowledgesOnly).not.toHaveBeenCalled()

    const moreInfo = thanking()
    const answered = await processEmail(
      { ...THANKS, requests: [{ ...pending, status: 'NEEDS_INFO' }] },
      moreInfo,
      live
    )
    expect(moreInfo.acknowledgesOnly).not.toHaveBeenCalled()
    expect(answered.reply?.templateId).toBe('info_received')
  })

  it('still repeats the doctor question when the thank-you leaves it unanswered', async () => {
    const deps = thanking()
    const maybe = {
      ...submission({
        status: 'MAYBE',
        maybeReason: 'MORE_INFO_NEEDED',
        maybeEmailSentAt: instantOf(at('2026-12-05T15:00:00.000Z')),
      }),
      reviewedAt: null,
      approvalEmailSentAt: null,
      denialEmailSentAt: null,
      refundedAt: null,
    }
    deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders: [maybe], openCases: [] })
    deps.findSubmissions.mockResolvedValue([maybe])
    deps.emptyReply.mockResolvedValue(0.9)
    const outcome = await processEmail(THANKS, deps, {
      ...live,
      gate: { ...GATE, enabled: [...GATE.enabled, 'maybe_reply'] },
    })
    expect(deps.acknowledgesOnly).not.toHaveBeenCalled()
    expect(outcome.reply?.templateId).toBe('maybe_repeat')
  })
})

describe('processEmail: other is checked against the knowledge base', () => {
  const withKb = {
    ...dryRun,
    gate: { ...GATE, enabled: [...GATE.enabled, 'general_question' as const] },
  }

  it('answers an other email from the knowledge base without the follow-up check', async () => {
    const deps = fakeDeps({ intent: verdict('other', 0.65) })
    const outcome = await processEmail(EMAIL, deps, withKb)
    expect(outcome.workflow).toEqual({ tag: 'general_question', by: 'knowledge' })
    expect(outcome.reply?.templateId).toBe('kb_answer')
    expect(deps.extractReplyDetails).not.toHaveBeenCalled()
    expect(deps.clarify).not.toHaveBeenCalled()
  })

  it('asks to clarify without a gap when the knowledge writer cannot answer or writes a refused reply', async () => {
    const answers = [
      { answerable: false, entryIds: [], language: 'en' as const, reply: '' },
      {
        answerable: true,
        entryIds: ['about_odn'],
        language: 'en' as const,
        reply: 'We can offer you a refund.',
      },
    ]
    for (const answer of answers) {
      const deps = fakeDeps({ intent: verdict('other', 0.95) })
      deps.answerFromKnowledge.mockResolvedValue(answer)
      const outcome = await processEmail(EMAIL, deps, withKb)
      expect(outcome.reply?.templateId).toBe('clarify')
      expect(outcome.knowledgeGap).toBeNull()
    }
  })

  it('answers an unsure general question the base covers', async () => {
    const deps = fakeDeps({ intent: verdict('general_question', 0.5) })
    const outcome = await processEmail(EMAIL, deps, withKb)
    expect(outcome.workflow).toEqual({ tag: 'general_question', by: 'knowledge' })
  })

  it('does not consult the knowledge base when general questions are switched off', async () => {
    const deps = fakeDeps({ intent: verdict('other', 0.95) })
    await processEmail(EMAIL, deps, dryRun)
    expect(deps.answerFromKnowledge).not.toHaveBeenCalled()
  })
})

describe('processEmail: routing from the case state', () => {
  const pendingDates = [{ kind: 'DATES' as const, proposed: {}, status: 'PENDING' as const }]
  const waitingDoctor = {
    status: 'WAITING_DOCTOR' as const,
    tag: 'dates_wrong' as const,
    lastReply: 'queued_dates' as const,
    clarified: false,
  }

  it('answers follow-up messages while a request is pending with request_pending', async () => {
    for (const intent of [
      verdict('note_status', 0.5),
      verdict('note_status'),
      verdict('other'),
      verdict('dates_wrong'),
    ]) {
      const deps = fakeDeps({ intent })
      const outcome = await processEmail(
        { ...EMAIL, requests: pendingDates, caseState: waitingDoctor },
        deps,
        dryRun
      )
      expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'case' })
      expect(outcome.reply?.templateId).toBe('request_pending')
      expect(outcome.queue).toBeNull()
      expect(deps.extract).not.toHaveBeenCalled()
    }
  })

  it('answers a new general question while a handed-off question is pending', async () => {
    const deps = fakeDeps({ intent: verdict('general_question') })
    const outcome = await processEmail(
      {
        ...EMAIL,
        requests: [{ kind: 'REVIEW', proposed: {}, status: 'PENDING' }],
        caseState: {
          status: 'WAITING_DOCTOR',
          tag: 'general_question',
          lastReply: null,
          clarified: false,
        },
      },
      deps,
      { ...dryRun, gate: { ...GATE, enabled: [...GATE.enabled, 'general_question' as const] } }
    )
    expect(outcome.reply?.templateId).not.toBe('request_pending')
    expect(outcome.workflow).toEqual({ tag: 'general_question', by: 'model' })
  })

  it('runs a confident new request while another is pending, and does not hold closed requests', async () => {
    const pendingOutcome = await processEmail(
      { ...EMAIL, requests: pendingDates, caseState: waitingDoctor },
      fakeDeps({ intent: verdict('technical_issue') }),
      dryRun
    )
    expect(pendingOutcome.reply?.templateId).not.toBe('request_pending')
    expect(pendingOutcome.toJason).toEqual({ reason: 'no workflow' })

    for (const status of ['APPROVED', 'DECLINED'] as const) {
      const outcome = await processEmail(
        { ...EMAIL, requests: [{ kind: 'DATES', proposed: {}, status }], caseState: waitingDoctor },
        fakeDeps(),
        dryRun
      )
      expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'model' })
    }
  })

  it('takes any reply on a NEEDS_INFO request as the answer the doctor asked for', async () => {
    const deps = fakeDeps({ intent: verdict('technical_issue') })
    const outcome = await processEmail(
      {
        ...EMAIL,
        requests: [{ kind: 'DATES', proposed: {}, status: 'NEEDS_INFO' }],
        caseState: waitingDoctor,
      },
      deps,
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'case' })
    expect(outcome.reply?.templateId).toBe('info_received')
    expect(outcome.toJason).toBeNull()
    expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
    expect(deps.resendNote).not.toHaveBeenCalled()
  })

  it("treats a reply to our question as the answer to that question's workflow", async () => {
    const deps = fakeDeps({
      intent: verdict('issue_or_eval_date'),
      rows: { email: [submission()] },
    })
    const outcome = await processEmail(
      {
        ...EMAIL,
        caseState: {
          status: 'WAITING_PATIENT',
          tag: 'dates_wrong',
          lastReply: 'ask_correct_dates',
          clarified: false,
        },
      },
      deps,
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'case' })
    expect(outcome.reply?.templateId).toBe('ask_correct_dates')
  })

  it('routes an answer to the repeated MAYBE question to maybe_reply', async () => {
    const outcome = await processEmail(
      {
        ...EMAIL,
        caseState: {
          status: 'WAITING_PATIENT',
          tag: 'note_status',
          lastReply: 'maybe_repeat',
          clarified: false,
        },
      },
      fakeDeps(),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'maybe_reply', by: 'case' })
  })

  it('lets the model route replies to duplicate_check, clarify, or non-waiting cases', async () => {
    for (const caseState of [
      {
        status: 'WAITING_PATIENT' as const,
        tag: 'accommodations' as const,
        lastReply: 'duplicate_check' as const,
        clarified: false,
      },
      {
        status: 'WAITING_PATIENT' as const,
        tag: 'accommodations' as const,
        lastReply: 'clarify' as const,
        clarified: false,
      },
      {
        status: 'OPEN' as const,
        tag: 'dates_wrong' as const,
        lastReply: 'ask_correct_dates' as const,
        clarified: false,
      },
    ]) {
      const outcome = await processEmail({ ...EMAIL, caseState }, fakeDeps(), dryRun)
      expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'model' })
    }
  })

  const answersNotAbleToInclude = {
    status: 'WAITING_PATIENT' as const,
    tag: 'accommodations' as const,
    lastReply: 'not_able_to_include' as const,
    clarified: false,
  }

  it('resolves when the patient still wants the note after we could not add accommodations', async () => {
    const deps = fakeDeps({ intent: verdict('other', 0.95) })
    const outcome = await processEmail(
      { ...EMAIL, bodyText: "Okay, I'd still like the note.", caseState: answersNotAbleToInclude },
      deps,
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'accommodations', by: 'case' })
    expect(outcome.reply?.templateId).toBe('note_kept')
    expect(outcome.toJason).toBeNull()
    expect(deps.clarify).not.toHaveBeenCalled()
  })

  it('hands off without clarifying when the answer to not_able_to_include asks for a refund or is unclear', async () => {
    for (const [bodyText, reason] of [
      ['Can I get a refund instead?', /refund/],
      ['I still need the note to say light duty.', /unclear/],
      ['Why not?', /unclear/],
    ] as const) {
      const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
      const outcome = await processEmail(
        { ...EMAIL, bodyText, caseState: answersNotAbleToInclude },
        deps,
        dryRun
      )
      expect(outcome.reply).toBeNull()
      expect(outcome.toJason?.reason).toMatch(reason)
      expect(deps.clarify).not.toHaveBeenCalled()
    }
  })

  it('routes unsure or note_status replies to our MAYBE email to maybe_reply, but keeps confident name corrections', async () => {
    for (const intent of [verdict('note_status', 0.5), verdict('note_status')]) {
      const outcome = await processEmail(
        { ...EMAIL, lastSystemEmail: 'maybe' },
        fakeDeps({ intent }),
        dryRun
      )
      expect(outcome.workflow).toEqual({ tag: 'maybe_reply', by: 'case' })
    }

    const nameOutcome = await processEmail(
      { ...EMAIL, lastSystemEmail: 'maybe' },
      fakeDeps({ intent: verdict('name_correction', 0.9) }),
      { ...dryRun, gate: { ...GATE, enabled: [...GATE.enabled, 'name_correction' as const] } }
    )
    expect(nameOutcome.workflow).toEqual({ tag: 'name_correction', by: 'model' })
  })
})

function classifierMessages(deps: ReturnType<typeof fakeDeps>) {
  const [input] = deps.classifyIntent.mock.calls[0] as unknown as [
    { messages: { from: string; text: string; sentAt: string }[] },
  ]
  return input.messages
}

describe('processEmail: who and what the patient is answering', () => {
  const maybeOrder = {
    ...submission({
      status: 'MAYBE',
      maybeReason: 'PARENT_CHILD_NOTE_CLARIFICATION',
      maybeEmailSentAt: instantOf(at('2026-12-05T15:00:00.000Z')),
    }),
    reviewedAt: null,
    approvalEmailSentAt: null,
    denialEmailSentAt: null,
    refundedAt: null,
  }
  const withMaybe = () => {
    const deps = fakeDeps({ intent: verdict('dates_wrong', 0.9) })
    deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders: [maybeOrder], openCases: [] })
    return deps
  }
  const datesOn = {
    ...dryRun,
    gate: { ...GATE, enabled: [...GATE.enabled, 'dates_wrong' as const] },
  }
  const team = { from: 'team' as const, text: 'Hi, this is Jason.', sentAt: IN_HOURS }
  const us = { from: 'us' as const, text: 'Could you tell us more?', sentAt: IN_HOURS }
  const patient = { from: 'patient' as const, text: 'Thanks', sentAt: IN_HOURS }

  it('routes a reply to a team member on the whole thread, like any other email', async () => {
    const deps = fakeDeps()
    const outcome = await processEmail({ ...EMAIL, history: [us, team, patient] }, deps, dryRun)
    expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'model' })
    expect(outcome.toJason).toBeNull()
    expect(classifierMessages(deps).slice(0, 3)).toEqual([us, { ...team, from: 'us' }, patient])
  })

  it('shows a team message to the models as ours', async () => {
    const deps = fakeDeps()
    await processEmail({ ...EMAIL, history: [team] }, deps, dryRun)
    expect(classifierMessages(deps)[0]).toEqual({ ...team, from: 'us' })
  })

  it('routes answer-family intents to maybe_reply while keeping distinct confident requests on waiting MAYBE orders', async () => {
    for (const tag of ['dates_wrong', 'note_status', 'general_question', 'other'] as const) {
      const deps = withMaybe()
      deps.classifyIntent.mockResolvedValue(verdict(tag, 0.9))
      const gate = { ...GATE, enabled: [...GATE.enabled, tag] }
      const outcome = await processEmail(EMAIL, deps, { ...dryRun, gate })
      expect(outcome.workflow).toEqual({ tag: 'maybe_reply', by: 'case' })
    }

    for (const tag of ['name_correction', 'change_dob', 'refund', 'form'] as const) {
      const deps = withMaybe()
      deps.classifyIntent.mockResolvedValue(verdict(tag, 0.9))
      const gate = { ...GATE, enabled: [...GATE.enabled, tag] }
      const email = { ...EMAIL, bodyText: 'Please just refund me instead.' }
      const outcome = await processEmail(email, deps, { ...dryRun, gate })
      expect(outcome.workflow).toEqual({ tag, by: 'model' })
    }
  })

  it('does not treat a MAYBE status update as a question', async () => {
    const deps = withMaybe()
    deps.loadSnapshot.mockResolvedValue({
      email: SENDER,
      orders: [{ ...maybeOrder, maybeReason: 'OTHER_REVIEW' }],
      openCases: [],
    })
    const outcome = await processEmail(EMAIL, deps, datesOn)
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'model' })
  })

  it('shows the models the MAYBE question when the thread has none', async () => {
    const deps = withMaybe()
    await processEmail(EMAIL, deps, datesOn)
    const [asked, answer] = classifierMessages(deps)
    expect(asked).toMatchObject({ from: 'us', sentAt: '2026-12-05T15:00:00.000Z' })
    expect(asked.text).toContain('The doctor is reviewing your chart')
    expect(answer).toMatchObject({ from: 'patient' })
  })

  it('queues a reply the judge does not call empty when extraction gives no summary', async () => {
    const deps = withMaybe()
    deps.findSubmissions.mockResolvedValue([maybeOrder])
    deps.emptyReply.mockResolvedValue(0.49)
    const outcome = await processEmail(EMAIL, deps, datesOn)
    expect(outcome.reply?.templateId).toBe('queued_maybe_reply')
    expect(outcome.queue).toMatchObject({
      kind: 'MAYBE_REPLY',
      summary: `Patient replied: ${EMAIL.bodyText}`,
    })
  })

  it('repeats the MAYBE question when the judge calls the reply empty, even if extraction wrote a summary', async () => {
    for (const summary of [null, 'Got the email']) {
      const deps = withMaybe()
      deps.findSubmissions.mockResolvedValue([maybeOrder])
      if (summary)
        deps.extractRequest.mockResolvedValue({ ...NO_DETAILS, maybeAnswerSummary: summary })
      deps.emptyReply.mockResolvedValue(0.5)
      const outcome = await processEmail(EMAIL, deps, datesOn)
      expect(outcome.reply?.templateId).toBe('maybe_repeat')
    }
  })

  it('queues every patient message since the question when extraction gives no summary', async () => {
    const deps = withMaybe()
    deps.findSubmissions.mockResolvedValue([maybeOrder])
    const earlier = {
      from: 'patient' as const,
      text: 'Subject: Re: note\n\nBoth, please.',
      sentAt: IN_HOURS,
    }
    const outcome = await processEmail(
      { ...EMAIL, history: [us, earlier], bodyText: 'Did you get my answer?' },
      deps,
      datesOn
    )
    expect(outcome.queue).toMatchObject({
      kind: 'MAYBE_REPLY',
      summary: 'Patient replied: Both, please.\n\nDid you get my answer?',
    })
  })

  it('does not add the MAYBE question when we already wrote in the thread, and keeps snapshot on outcome', async () => {
    const deps = withMaybe()
    const outcome = await processEmail({ ...EMAIL, history: [us] }, deps, datesOn)
    expect(classifierMessages(deps)[0]).toEqual(us)
    expect(outcome.snapshot?.orders).toEqual([maybeOrder])
  })

  it('queues no-restrictions requests across tags for the doctor', async () => {
    const cases = [
      ['general_question', 'Can the note say I can return with no restrictions?'],
      ['other', 'Please state the patient does not have any work restrictions.'],
      ['accommodations', 'My employer needs it to say I can return with no work restrictions.'],
      [
        'employer_declined',
        'HR wants the note to say I am cleared without any work-related restrictions.',
      ],
      ['employer_verification', 'This is HR. The note must state the employee is unrestricted.'],
    ] as const
    for (const [tag, bodyText] of cases) {
      const deps = fakeDeps({ intent: verdict(tag, 0.9), rows: { email: [submission()] } })
      const gate = { ...GATE, enabled: [...GATE.enabled, tag] }
      const outcome = await processEmail({ ...EMAIL, bodyText }, deps, { ...dryRun, gate })
      expect(outcome.workflow).toEqual({ tag: 'accommodations', by: 'rule' })
      expect(outcome.reply?.templateId).toBe('queued_review')
      expect(outcome.queue).toMatchObject({
        kind: 'REVIEW',
        submissionId: SUBMISSION_ID,
        proposed: { noRestrictions: true },
      })
    }
  })

  it('asks an unknown sender for the reference before queuing a no-restrictions request', async () => {
    const outcome = await processEmail(
      { ...EMAIL, bodyText: 'Can the note say no restrictions?' },
      fakeDeps({ intent: verdict('accommodations', 0.9) }),
      { ...dryRun, gate: { ...GATE, enabled: [...GATE.enabled, 'accommodations' as const] } }
    )
    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(outcome.queue).toBeNull()
  })

  it('reads a reply to the MAYBE question that mentions restrictions as a MAYBE answer', async () => {
    const outcome = await processEmail(
      { ...EMAIL, bodyText: 'Yes, the note is fine without restrictions.' },
      withMaybe(),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'maybe_reply', by: 'case' })
  })

  it('ignores a MAYBE order that is not the newest or whose question was never emailed', async () => {
    const approved = { ...maybeOrder, id: OTHER_ID, status: 'APPROVED' as const }
    for (const orders of [[approved, maybeOrder], [{ ...maybeOrder, maybeEmailSentAt: null }]]) {
      const deps = withMaybe()
      deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders, openCases: [] })
      const outcome = await processEmail(EMAIL, deps, datesOn)
      expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'model' })
    }
  })

  it('leaves a confident note_status that mentions no restrictions alone', async () => {
    const outcome = await processEmail(
      { ...EMAIL, bodyText: 'Where is my note? It should say no restrictions.' },
      fakeDeps(),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'model' })
  })
})

describe('processEmail: finding the submission', () => {
  it('asks for the reference when the address has no submission', async () => {
    const deps = fakeDeps()
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(outcome.toJason).toBeNull()
    expect(deps.findSubmissions).toHaveBeenCalledWith({ by: 'email', email: SENDER })
  })

  it('hands off instead of sending ask_reference or reference_not_found a second time', async () => {
    const cases = [
      ['ask_reference', {}, renderTemplate('ask_reference')],
      [
        'reference_not_found',
        { reference: 'FFFFFFFF' },
        renderTemplate('reference_not_found', { reference: '#FFFFFFFF' }),
      ],
    ] as const
    for (const [templateId, extracted, asked] of cases) {
      const deps = fakeDeps({ extracted })
      const history = [{ from: 'us' as const, text: asked.text, sentAt: IN_HOURS }]
      const outcome = await processEmail({ ...EMAIL, history }, deps, dryRun)
      expect(outcome.reply).toBeNull()
      expect(outcome.toJason?.reason).toBe(
        `patient already answered ${templateId} and is still not matched`
      )
      expect(outcome.queue?.kind).toBe('REVIEW')
    }
  })

  it('uses the reference match when the reference is not among the newest by address', async () => {
    const deps = fakeDeps({
      extracted: { reference: '914645E0' },
      rows: { reference: [submission({ status: 'PENDING_REVIEW' })] },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
    expect(deps.findSubmissions).toHaveBeenCalledWith({
      by: 'reference',
      email: SENDER,
      reference: '914645E0',
    })
  })

  it("says the reference did not match and never resends when it matches nothing of the sender's", async () => {
    const deps = fakeDeps({
      extracted: { reference: 'FFFFFFFF' },
      rows: { email: [submission()] },
    })
    const outcome = await processEmail({ ...EMAIL, subject: 'Note #FFFFFFFF' }, deps, live)
    expect(outcome.reply?.templateId).toBe('reference_not_found')
    expect(outcome.reply?.text).toContain('#FFFFFFFF')
    expect(outcome.toJason).toBeNull()
    expect(outcome.actions).toEqual([])
    expect(deps.findSubmissions).toHaveBeenCalledWith({
      by: 'reference',
      email: SENDER,
      reference: 'FFFFFFFF',
    })
    expect(deps.getActiveVerification).not.toHaveBeenCalled()
    expect(deps.resendNote).not.toHaveBeenCalled()
  })

  it("asks which one when a reference matches several of the sender's submissions", async () => {
    const deps = fakeDeps({
      extracted: { reference: '914645E0' },
      rows: {
        reference: [submission(), submission({ id: '914645e0-0000-4000-8000-000000000009' })],
      },
    })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.reply?.templateId).toBe('ask_which_submission')
    expect(deps.resendNote).not.toHaveBeenCalled()
  })

  it('asks which submission when the address has several and the email does not say', async () => {
    const deps = fakeDeps({
      rows: { email: [submission(), submission({ id: OTHER_ID })] },
    })
    const outcome = await processEmail({ ...EMAIL, subject: 'Where is my note?' }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('ask_which_submission')
    expect(outcome.reply?.slots.submissions).toBe(
      '#914645E0, submitted December 1, 2026\n#A1B2C3D4, submitted December 1, 2026'
    )
    expect(outcome.actions).toEqual([])
  })

  it('picks one of several by the name and date of birth in the email', async () => {
    const deps = fakeDeps({
      extracted: { firstName: 'Pat', lastName: 'Example', dateOfBirth: day('1990-01-01') },
      rows: {
        email: [submission({ status: 'PENDING_REVIEW' }), submission({ id: OTHER_ID })],
        identity: [submission({ status: 'PENDING_REVIEW' })],
      },
    })
    const outcome = await processEmail({ ...EMAIL, subject: 'Where is my note?' }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
    expect(deps.findSubmissions).toHaveBeenCalledWith({
      by: 'identity',
      firstName: 'Pat',
      lastName: 'Example',
      dateOfBirth: '1990-01-01',
    })
  })

  it('still asks which one when the name and date of birth match none of them', async () => {
    const deps = fakeDeps({
      extracted: { firstName: 'Pat', lastName: 'Example', dateOfBirth: day('1990-01-01') },
      rows: { email: [submission(), submission({ id: OTHER_ID })], identity: [] },
    })
    const outcome = await processEmail({ ...EMAIL, subject: 'Where is my note?' }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('ask_which_submission')
  })

  it('flags a name and date of birth match from another address to Jason', async () => {
    const deps = fakeDeps({
      extracted: { firstName: 'Pat', lastName: 'Example', dateOfBirth: day('1990-01-01') },
      rows: { identity: [submission({ email: 'someone.else@example.com' })] },
    })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(outcome.actions).toEqual([])
    expect(deps.getActiveVerification).not.toHaveBeenCalled()
  })

  it('gives a stranger the same reply whether or not the name and date of birth match', async () => {
    const extracted = { firstName: 'Pat', lastName: 'Example', dateOfBirth: day('1990-01-01') }
    const matched = await processEmail(
      EMAIL,
      fakeDeps({
        extracted,
        rows: { identity: [submission({ email: 'someone.else@example.com' })] },
      }),
      live
    )
    const unmatched = await processEmail(EMAIL, fakeDeps({ extracted }), live)
    expect(matched.toJason).toEqual({ reason: 'unverified sender' })
    expect(unmatched.toJason).toBeNull()
    expect(matched.reply).toEqual(unmatched.reply)
    expect(matched.reply?.text).toContain('reply from the email address you used when you ordered')
  })

  it('skips the identity lookup when part of the identity is missing', async () => {
    const deps = fakeDeps({
      extracted: { firstName: 'Pat', lastName: 'Example' },
      rows: { identity: [submission()] },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(deps.findSubmissions).not.toHaveBeenCalledWith(
      expect.objectContaining({ by: 'identity' })
    )
  })

  it('refuses a match whose address on file is not the sender', async () => {
    const deps = fakeDeps({ rows: { email: [submission({ email: 'other@example.com' })] } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
  })

  it('matches the address on file without regard to case', async () => {
    const deps = fakeDeps({
      rows: { email: [submission({ email: 'Pat.Example@Example.com', status: 'PENDING_REVIEW' })] },
    })
    const outcome = await processEmail({ ...EMAIL, from: SENDER.toUpperCase() }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
    expect(deps.findSubmissions).toHaveBeenCalledWith({ by: 'email', email: SENDER })
  })
})

describe('processEmail: picking one of several orders without asking', () => {
  const ASKING: InboundEmail = { ...EMAIL, subject: 'Where is my note?', bodyText: 'Any update?' }
  const old = submission({ id: OTHER_ID })

  it('answers a status question for the only order still under review', async () => {
    const reviewing = submission({
      status: 'PENDING_REVIEW',
      createdAt: instantOf(at('2026-12-02T15:00:00.000Z')),
    })
    const deps = fakeDeps({ rows: { email: [reviewing, old] } })
    const outcome = await processEmail(ASKING, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
  })

  it('resends the newest note when it was bought within 72 hours', async () => {
    const recent = submission({ createdAt: instantOf(at('2026-12-05T15:00:00.000Z')) })
    const deps = fakeDeps({ rows: { email: [recent, old] } })
    const outcome = await processEmail(ASKING, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.actions).toEqual([
      expect.objectContaining({ input: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' } }),
    ])
  })

  it('matches the answer to our question when it repeats a date from our list', async () => {
    const bought = submission({ createdAt: instantOf(at('2026-11-19T15:00:00.000Z')) })
    const rows = { email: [old, bought] }
    const asked = await processEmail(ASKING, fakeDeps({ rows }), dryRun)
    expect(asked.reply?.templateId).toBe('ask_which_submission')
    expect(asked.reply?.text).toContain('#914645E0, submitted November 19, 2026')
    const answer: InboundEmail = {
      ...ASKING,
      bodyText: 'The one from November 19, 2026',
      history: [
        { from: 'patient', text: 'Subject: Where is my note?\n\nAny update?', sentAt: IN_HOURS },
        { from: 'us', text: asked.reply?.text ?? '', sentAt: IN_HOURS },
      ],
    }
    const outcome = await processEmail(answer, fakeDeps({ rows }), dryRun)
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.toJason).toBeNull()
  })

  it('takes the order whose reference the patient wrote, without the extraction', async () => {
    const deps = fakeDeps({ rows: { email: [submission(), old] } })
    const outcome = await processEmail({ ...ASKING, bodyText: 'It is a1b2c3d4.' }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.actions).toEqual([
      expect.objectContaining({ input: { submissionId: OTHER_ID, verificationId: 'ver_1' } }),
    ])
  })

  it('hands several named orders to Jason with the newest attached, instead of asking again', async () => {
    const newest = submission({ createdAt: instantOf(at('2026-12-03T15:00:00.000Z')) })
    const deps = fakeDeps({ rows: { email: [newest, old] } })
    const email = { ...ASKING, bodyText: 'Both of them: #A1B2C3D4 and #914645E0' }
    const outcome = await processEmail(email, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('queued_review')
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      reason: 'patient named 2 requests: #914645E0, #A1B2C3D4',
    })
  })

  it.each(['change_dob', 'change_purpose', 'name_correction'] as const)(
    'still asks before %s, which changes a note without Jason',
    async (tag) => {
      const recent = submission({ createdAt: instantOf(at('2026-12-07T14:00:00.000Z')) })
      const deps = fakeDeps({ intent: verdict(tag), rows: { email: [recent, old] } })
      const outcome = await processEmail(ASKING, deps, {
        ...dryRun,
        gate: { ...GATE, enabled: [tag] },
      })
      expect(outcome.reply?.templateId).toBe('ask_which_submission')
    }
  )
})

describe('processEmail: a hand-off carries the best-guess order', () => {
  const OFF = { ...dryRun, gate: { ...GATE, enabled: [] } }
  const PLAIN: InboundEmail = { ...EMAIL, subject: 'Question', bodyText: 'Can someone call me?' }

  function snapshotOrder(overrides: Partial<SnapshotOrder> = {}): SnapshotOrder {
    return {
      id: SUBMISSION_ID,
      email: SENDER,
      status: 'APPROVED',
      createdAt: new Date('2026-11-01T15:00:00.000Z'),
      notePurpose: 'work',
      state: 'CA',
      firstDayOff: new Date('2026-11-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-11-02T00:00:00.000Z'),
      reviewedAt: null,
      maybeReason: null,
      maybeApprovedDays: null,
      maybeEmailSentAt: null,
      approvalEmailSentAt: null,
      denialReason: null,
      denialEmailSentAt: null,
      refundedAt: null,
      ...overrides,
    }
  }

  async function handedOff(orders: SnapshotOrder[], email = PLAIN) {
    const deps = fakeDeps()
    deps.loadSnapshot.mockResolvedValue({ email: SENDER, orders, openCases: [] })
    const outcome = await processEmail(email, deps, OFF)
    expect(outcome.toJason).toEqual({ reason: 'note_status is switched off' })
    return outcome.queue
  }

  it("attaches the sender's only order", async () => {
    expect(await handedOff([snapshotOrder()])).toMatchObject({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      proposed: {},
    })
  })

  it('attaches the order the ladder picks', async () => {
    const reviewing = snapshotOrder({ id: OTHER_ID, status: 'PENDING_REVIEW' })
    const newer = snapshotOrder({ createdAt: new Date('2026-11-20T15:00:00.000Z') })
    expect(await handedOff([newer, reviewing])).toMatchObject({
      submissionId: OTHER_ID,
      proposed: {},
    })
  })

  it('attaches the order whose reference the patient wrote', async () => {
    const other = snapshotOrder({ id: OTHER_ID, createdAt: new Date('2026-11-20T15:00:00.000Z') })
    const email = { ...PLAIN, subject: 'Re: #914645E0' }
    expect(await handedOff([other, snapshotOrder()], email)).toMatchObject({
      submissionId: SUBMISSION_ID,
      proposed: {},
    })
  })

  it('attaches the newest order and marks it a guess when nothing singles one out', async () => {
    const newer = snapshotOrder({ id: OTHER_ID, createdAt: new Date('2026-11-20T15:00:00.000Z') })
    expect(await handedOff([snapshotOrder(), newer])).toMatchObject({
      submissionId: OTHER_ID,
      proposed: { orderGuess: true },
    })
  })

  it('attaches nothing when the sender has no order', async () => {
    expect(await handedOff([])).toMatchObject({ submissionId: null, proposed: {} })
  })
})

describe('processEmail: APPROVED', () => {
  it('never calls resendNote in dry-run and records the action as not executed', async () => {
    const deps = fakeDeps({ rows: { email: [submission()] } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(deps.resendNote).not.toHaveBeenCalled()
    expect(outcome.actions).toEqual([
      {
        name: 'resendNote',
        input: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' },
        executed: false,
      },
    ])
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.toJason).toBeNull()
  })

  it('hands off instead of resending when the patient waits on an open change request or team reply', async () => {
    const cases = [
      [
        [
          {
            caseId: 'case_1',
            kind: 'FORM' as const,
            status: 'PENDING' as const,
            summary: 'Complete a form: FMLA',
            createdAt: new Date(0),
          },
        ],
        [],
        'not resending the note: open FORM request: Complete a form: FMLA',
      ],
      [
        [],
        [
          {
            caseId: 'case_1',
            from: 'Jason (OnlineDoctorNote)',
            subject: 'Re: form',
            sentAt: new Date(0),
          },
        ],
        'not resending the note: a team member (Jason (OnlineDoctorNote)) replied last',
      ],
    ] as const
    for (const [openRequests, lastReplies, reason] of cases) {
      const deps = fakeDeps({ rows: { email: [submission()] } })
      deps.loadSnapshot.mockResolvedValue({
        email: SENDER,
        orders: [],
        openCases: [
          {
            id: 'case_1',
            status: 'OPEN',
            createdAt: new Date(0),
            openRequests: [...openRequests],
            lastReplies: [...lastReplies],
          },
        ],
      })
      const outcome = await processEmail(EMAIL, deps, live)
      expect(deps.resendNote).not.toHaveBeenCalled()
      expect(outcome.toJason).toEqual({ reason })
      expect(outcome.queue?.kind).toBe('REVIEW')
    }
  })

  it('resends when the last reply on an open case was ours', async () => {
    const deps = fakeDeps({ rows: { email: [submission()] } })
    deps.loadSnapshot.mockResolvedValue({
      email: SENDER,
      orders: [],
      openCases: [
        {
          id: 'case_1',
          status: 'OPEN',
          createdAt: new Date(0),
          openRequests: [],
          lastReplies: [
            { caseId: 'case_1', from: AGENT_SENDER, subject: 'Re: note', sentAt: new Date(0) },
          ],
        },
      ],
    })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.reply?.templateId).toBe('note_resent')
  })

  it('takes a refund for a note that never arrived down the note-status path', async () => {
    const deps = fakeDeps({ intent: verdict('refund', 0.9), rows: { email: [submission()] } })
    deps.extractRequest.mockResolvedValue({ ...NO_DETAILS, refundReason: 'no_longer_needed' })
    const gate = { ...GATE, enabled: [...GATE.enabled, 'refund' as const] }
    const bodyText = "I'd like a refund. I paid but I never received my doctor's note."
    const outcome = await processEmail({ ...EMAIL, bodyText }, deps, { ...live, gate })
    expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'rule' })
    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.queue).toBeNull()
  })

  it('resends with the active verification in live mode and then replies', async () => {
    const deps = fakeDeps({ rows: { email: [submission()] } })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(deps.getActiveVerification).toHaveBeenCalledWith(SUBMISSION_ID)
    expect(deps.resendNote).toHaveBeenCalledWith({
      submissionId: SUBMISSION_ID,
      verificationId: 'ver_1',
    })
    expect(outcome.actions).toEqual([
      {
        name: 'resendNote',
        input: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' },
        executed: true,
        result: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' },
      },
    ])
    expect(outcome.reply?.templateId).toBe('note_resent')
  })

  it('gives no "resent" reply and goes to Jason when resendNote fails', async () => {
    const deps = fakeDeps({
      rows: { email: [submission()] },
      resendError: new Error('Failed to send approval email: rate limited'),
    })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'resend failed' })
    expect(outcome.actions).toEqual([
      {
        name: 'resendNote',
        input: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' },
        executed: true,
        error: 'Failed to send approval email: rate limited',
      },
    ])
  })

  it('goes to Jason when the note has no active verification', async () => {
    const deps = fakeDeps({ rows: { email: [submission()] }, verification: null })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.toJason).toEqual({ reason: 'no active verification' })
    expect(outcome.actions).toEqual([])
    expect(deps.resendNote).not.toHaveBeenCalled()
  })
})

describe('processEmail: other statuses', () => {
  it('says PENDING_REVIEW is awaiting review, with no offline line at any hour', async () => {
    for (const now of [undefined, AFTER_MIDNIGHT]) {
      const deps = fakeDeps({
        rows: { email: [submission({ status: 'PENDING_REVIEW' })] },
        ...(now && { now }),
      })
      const outcome = await processEmail(EMAIL, deps, dryRun)
      expect(outcome.reply?.templateId).toBe('awaiting_review')
      expect(outcome.reply?.slots).toEqual({})
      expect(outcome.reply?.text).not.toContain('offline')
      expect(outcome.actions).toEqual([])
    }
  })

  it('repeats the maybe question we sent', async () => {
    const deps = fakeDeps({
      rows: {
        email: [
          submission({
            status: 'MAYBE',
            maybeReason: 'MORE_INFO_NEEDED',
            maybeEmailSentAt: new Date(0),
          }),
        ],
      },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('maybe_repeat')
    expect(outcome.reply?.slots.question).toContain('Can you please provide additional details')
  })

  it('repeats the approved-days question with its number of days', async () => {
    const deps = fakeDeps({
      rows: {
        email: [
          submission({
            status: 'MAYBE',
            maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
            maybeApprovedDays: 3,
            maybeEmailSentAt: new Date(0),
          }),
        ],
      },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.slots.question).toContain('up to 3 consecutive days')
  })

  it('sends MAYBE to Jason when the question is not on record', async () => {
    const cases = [
      { maybeReason: 'MORE_INFO_NEEDED', maybeEmailSentAt: null },
      { maybeReason: 'INTERNAL_ONLY', maybeEmailSentAt: new Date(0) },
      { maybeReason: 'NOT_A_REASON', maybeEmailSentAt: new Date(0) },
      { maybeReason: 'DATES_EXCEED_ALLOWED_RANGE', maybeEmailSentAt: new Date(0) },
    ]
    for (const overrides of cases) {
      const deps = fakeDeps({ rows: { email: [submission({ status: 'MAYBE', ...overrides })] } })
      const outcome = await processEmail(EMAIL, deps, dryRun)
      expect(outcome.toJason).toEqual({ reason: 'maybe question not on record' })
      expect(outcome.reply).toBeNull()
    }
  })

  it('gives a reviewing status when the MAYBE email only said the doctor needs more time', async () => {
    const deps = fakeDeps({
      rows: {
        email: [
          submission({
            status: 'MAYBE',
            maybeReason: 'OTHER_REVIEW',
            maybeEmailSentAt: new Date(0),
          }),
        ],
      },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('still_reviewing')
    expect(outcome.toJason).toBeNull()
  })

  it('sends DENIED and MANUAL submissions to Jason without resending', async () => {
    for (const status of ['DENIED', 'MANUAL'] as const) {
      const deps = fakeDeps({ rows: { email: [submission({ status })] } })
      const outcome = await processEmail(EMAIL, deps, live)
      expect(outcome.toJason).toEqual({ reason: `submission ${status}` })
      expect(outcome.reply).toBeNull()
      expect(outcome.actions).toEqual([])
      expect(deps.resendNote).not.toHaveBeenCalled()
    }
  })

  it('records what was extracted', async () => {
    const deps = fakeDeps({ extracted: { reference: '914645E0' } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.extracted).toEqual({ ...NOTHING_EXTRACTED, reference: '914645E0' })
    expect(deps.extract).toHaveBeenCalledWith({ ...EMAIL, snapshot: expect.anything() })
  })
})

describe('processEmail: queue and patient case', () => {
  it('turns a hand-off with no queue item into a REVIEW request and waits on the doctor', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps({ intent: verdict('technical_issue') }),
      dryRun
    )

    expect(outcome.queue).toEqual({
      kind: 'REVIEW',
      submissionId: null,
      proposed: {},
      summary: EMAIL.subject,
      reason: 'no workflow',
    })
    expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
  })

  it('queues an emergency for review', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps({ emergency: 0.9 }), dryRun)

    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'emergency' })
    expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
  })

  it('summarises a blank subject as no subject', async () => {
    const outcome = await processEmail(
      { ...EMAIL, subject: '  ' },
      fakeDeps({ intent: verdict('technical_issue') }),
      dryRun
    )

    expect(outcome.queue?.summary).toBe('(no subject)')
  })

  it('waits on the patient after a clarifying question', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps(), dryRun)

    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(outcome.queue).toBeNull()
    expect(outcome.patientCase).toEqual({ status: 'WAITING_PATIENT' })
  })

  it('leaves the case open after the note is resent', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps({ extracted: { reference: '914645E0' }, rows: { reference: [submission()] } }),
      dryRun
    )

    expect(outcome.reply?.templateId).toBe('note_resent')
    expect(outcome.queue).toBeNull()
    expect(outcome.patientCase).toEqual({ status: 'OPEN' })
  })
})

describe('processEmail: never the same reply twice in a row', () => {
  const pending = () => fakeDeps({ rows: { email: [submission({ status: 'PENDING_REVIEW' })] } })
  const sent = renderTemplate('awaiting_review').text

  it('hands off with the order instead of repeating our last reply', async () => {
    const history = [{ from: 'us' as const, text: `${sent}\n\nOnlineDoctorNote`, sentAt: IN_HOURS }]
    const outcome = await processEmail({ ...EMAIL, history }, pending(), dryRun)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({
      reason: 'would send awaiting_review, which the patient already has',
    })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: outcome.toJason?.reason })
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  })

  it('resends the note again when the patient asks again', async () => {
    const deps = fakeDeps({ rows: { email: [submission()] }, verification: { id: 'ver_1' } })
    const first = await processEmail({ ...EMAIL, subject: 'My note' }, deps, dryRun)
    expect(first.actions).toHaveLength(1)
    const history = [{ from: 'us' as const, text: first.reply?.text ?? '', sentAt: IN_HOURS }]
    const again = await processEmail({ ...EMAIL, subject: 'My note', history }, deps, dryRun)
    expect(again.reply?.templateId).toBe(first.reply?.templateId)
    expect(again.actions).toHaveLength(1)
    expect(again.toJason).toBeNull()
  })

  it('hands off a reply the patient already got earlier in the thread, not only last', async () => {
    for (const from of ['us', 'team'] as const) {
      const history = [
        { from: 'us' as const, text: sent, sentAt: IN_HOURS },
        { from, text: 'Something else entirely.', sentAt: IN_HOURS },
      ]
      const outcome = await processEmail({ ...EMAIL, history }, pending(), dryRun)
      expect(outcome.reply, from).toBeNull()
      expect(outcome.toJason, from).toEqual({
        reason: 'would send awaiting_review, which the patient already has',
      })
    }
  })

  it('reads a short answer to a question a team member asked, instead of closing quietly', async () => {
    const deps = fakeDeps({ rows: { email: [submission({ status: 'PENDING_REVIEW' })] } })
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)
    const history = [{ from: 'team' as const, text: 'Do you want the refund?', sentAt: IN_HOURS }]
    const outcome = await processEmail({ ...EMAIL, bodyText: 'Yes, thanks', history }, deps, dryRun)
    expect(deps.acknowledgesOnly).not.toHaveBeenCalled()
    expect(outcome.patientCase.status).not.toBe('CLOSED')
  })

  it('does not treat a thank-you with an attachment as asking for nothing', async () => {
    const deps = fakeDeps({ rows: { email: [submission({ status: 'PENDING_REVIEW' })] } })
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)
    const attachments = [{ id: 'a', filename: 'form.pdf', contentType: 'application/pdf' }]
    const email = { ...EMAIL, bodyText: 'Thank you!', attachments }
    const outcome = await processEmail(email, deps, dryRun)
    expect(deps.acknowledgesOnly).not.toHaveBeenCalled()
    expect(outcome.patientCase.status).not.toBe('CLOSED')
  })
})

describe('processEmail: status chasers while a request waits on the doctor', () => {
  const pending = [{ kind: 'MAYBE_REPLY' as const, proposed: {}, status: 'PENDING' as const }]
  const waiting = {
    status: 'WAITING_DOCTOR' as const,
    tag: null,
    lastReply: 'info_received' as const,
    clarified: true,
  }
  const status = renderTemplate('request_pending').text
  const chaser: InboundEmail = {
    ...EMAIL,
    subject: 'Re: Your request',
    bodyText: 'Any update on this?',
    requests: pending,
    caseState: waiting,
  }

  function sentHoursBefore(hours: number) {
    const sentAt = new Date(at(IN_HOURS).getTime() - hours * 3_600_000).toISOString()
    return [{ from: 'us' as const, text: status, sentAt }]
  }

  it('says it is still with the doctor and that nothing more is needed', async () => {
    const outcome = await processEmail(
      chaser,
      fakeDeps({ intent: verdict('note_status', 0.5) }),
      live
    )
    expect(outcome.reply?.templateId).toBe('request_pending')
    expect(outcome.toJason).toBeNull()
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  })

  it('sends nothing and flags nothing when the status reply went out in the last 4 hours', async () => {
    for (const intent of [verdict('note_status', 0.5), verdict('maybe_reply'), verdict('other')]) {
      const outcome = await processEmail(
        { ...chaser, history: sentHoursBefore(STATUS_REPLY_HOURS - 0.1) },
        fakeDeps({ intent }),
        live
      )
      expect(outcome.reply, intent.tag).toBeNull()
      expect(outcome.toJason, intent.tag).toBeNull()
      expect(outcome.queue, intent.tag).toBeNull()
      expect(outcome.patientCase.status, intent.tag).toBe('CLOSED')
    }
  })

  it('passes a message that adds something to Jason and tells the patient, even in the window', async () => {
    const deps = fakeDeps({ intent: verdict('other', 0.5) })
    deps.addsNothing.mockResolvedValue(ADDS_NOTHING_THRESHOLD - 0.01)
    const outcome = await processEmail(
      {
        ...chaser,
        bodyText: 'Is this a scam? I paid for a note from a doctor in my own state.',
        history: sentHoursBefore(0.3),
      },
      deps,
      live
    )
    expect(outcome.reply?.templateId).toBe('queued_while_reviewing')
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: PATIENT_WROTE_AGAIN_REASON })
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  })

  it('passes a second message that adds something to Jason without another email in the window', async () => {
    const deps = fakeDeps({ intent: verdict('other', 0.5) })
    deps.addsNothing.mockResolvedValue(ADDS_NOTHING_THRESHOLD - 0.01)
    const sentAt = new Date(at(IN_HOURS).getTime() - 3_600_000).toISOString()
    const acknowledged = renderTemplate('queued_while_reviewing').text
    const outcome = await processEmail(
      {
        ...chaser,
        bodyText: 'Also, my employer needs it by Friday.',
        history: [{ from: 'us' as const, text: acknowledged, sentAt }],
      },
      deps,
      live
    )
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: PATIENT_WROTE_AGAIN_REASON })
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  })

  it('reads a reply to our own question as its answer even while a hand-off is pending', async () => {
    const outcome = await processEmail(
      {
        ...EMAIL,
        bodyText: 'Monday to Wednesday, please.',
        requests: [{ kind: 'REVIEW', proposed: {}, status: 'PENDING' }],
        caseState: {
          status: 'WAITING_PATIENT',
          tag: 'extension',
          lastReply: 'ask_extension_day',
          clarified: true,
        },
      },
      fakeDeps({ intent: verdict('extension'), rows: { email: [submission()] } }),
      dryRun
    )
    expect(outcome.reply?.templateId).not.toBe('request_pending')
    expect(outcome.workflow).toEqual({ tag: 'extension', by: 'case' })
  })

  it('does not answer a new question with request_pending when only a hand-off is pending', async () => {
    const outcome = await processEmail(
      {
        ...EMAIL,
        requests: [{ kind: 'REVIEW', proposed: {}, status: 'PENDING' }],
        caseState: { ...waiting, lastReply: null },
      },
      fakeDeps({ intent: verdict('note_status'), rows: { email: [submission()] } }),
      dryRun
    )
    expect(outcome.reply?.templateId).not.toBe('request_pending')
    expect(outcome.workflow).toEqual({ tag: 'note_status', by: 'model' })
  })

  it('sends the status reply again once 4 hours have passed', async () => {
    const outcome = await processEmail(
      { ...chaser, history: sentHoursBefore(STATUS_REPLY_HOURS) },
      fakeDeps({ intent: verdict('note_status') }),
      live
    )
    expect(outcome.reply?.templateId).toBe('request_pending')
    expect(outcome.toJason).toBeNull()
  })

  it('reads a thank-you written before our question reached the patient as a thank-you', async () => {
    const deps = fakeDeps()
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)
    const later = new Date(at(IN_HOURS).getTime() + 400).toISOString()
    const outcome = await processEmail(
      {
        ...chaser,
        bodyText: 'Ok, thank you.',
        requests: [{ kind: 'MAYBE_REPLY', proposed: {}, status: 'NEEDS_INFO' }],
        caseState: { ...waiting, status: 'WAITING_PATIENT' },
        history: [{ from: 'us', text: 'Did you see a doctor in person?', sentAt: later }],
      },
      deps,
      live
    )
    expect(deps.acknowledgesOnly).toHaveBeenCalledOnce()
    expect(outcome.reply).toBeNull()
    expect(outcome.patientCase.status).toBe('CLOSED')
  })

  it('still reads a reply written after our question as the answer', async () => {
    const deps = fakeDeps()
    deps.acknowledgesOnly.mockResolvedValue(ACKNOWLEDGES_THRESHOLD)
    const earlier = new Date(at(IN_HOURS).getTime() - 60_000).toISOString()
    const outcome = await processEmail(
      {
        ...chaser,
        bodyText: 'No, thank you.',
        requests: [{ kind: 'MAYBE_REPLY', proposed: {}, status: 'NEEDS_INFO' }],
        caseState: { ...waiting, status: 'WAITING_PATIENT' },
        history: [{ from: 'us', text: 'Did you see a doctor in person?', sentAt: earlier }],
      },
      deps,
      live
    )
    expect(deps.acknowledgesOnly).not.toHaveBeenCalled()
    expect(outcome.reply?.templateId).toBe('info_received')
  })
})
