import { wrapEmailBody } from '../templates'
import { KNOWLEDGE_BASE } from '../knowledge-base'
import { describe, expect, it, vi } from 'vitest'
import { NO_DETAILS as NO_REQUEST_DETAILS, type RequestDetails } from '../extract-request'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { instantOf, parseDateOnly, parseInstant, type DateOnly } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { ReplyDetails } from '../extract-reply'
import type { KnowledgeAnswer } from '../knowledge'
import {
  processEmail,
  type InboundEmail,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'
import type { DateTag } from '../workflows/dates'
import { REPLY_ONLY_TAGS, type ReplyOnlyTag } from '../workflows/reply-only'
import { knowledgeFakes, reissueFakes } from './reissue-fakes'

const SENDER = 'pat.example@example.com'
const SUBMISSION_ID = '914645e0-0000-4000-8000-000000000001'
const OTHER_ID = 'a1b2c3d4-0000-4000-8000-000000000002'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: INTENT_TAGS,
}

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: `Pat Example <${SENDER}>`,
  subject: 'Question about my note #914645E0',
  bodyText: 'Hi, I have a question about my note.',
  receivedAt: '2026-12-07T15:00:00.000Z',
  lastSystemEmail: 'approval',
}

const NO_DETAILS: ReplyDetails = { followUp: null }

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`bad day ${value}`)
  return parsed
}

function createdAt(value: string) {
  const parsed = parseInstant(value)
  if (!parsed) throw new Error(`bad instant ${value}`)
  return instantOf(parsed)
}

function verdict(tag: IntentTag): IntentVerdict {
  const rest = 0.1 / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(INTENT_TAGS.map((other) => [other, rest])) as Record<
    IntentTag,
    number
  >
  probabilities[tag] = 0.9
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
    denialReason: null,
    stripeRefundId: null,
    state: 'CA',
    notePurpose: 'work',
    firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
    createdAt: createdAt('2026-12-01T15:00:00.000Z'),
    patientFirstName: 'Pat',
    ...overrides,
  }
}

function fakeDeps(
  tag: ReplyOnlyTag | DateTag,
  options: {
    details?: Partial<ReplyDetails>
    request?: Partial<RequestDetails>
    rows?: Partial<Record<SubmissionQuery['by'], EmailAgentSubmission[]>>
    answered?: number
    answer?: KnowledgeAnswer
    orders?: EmailAgentSubmission[]
    reference?: string | null
  } = {}
) {
  const knowledge = knowledgeFakes()
  return {
    checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'telnyx/decision-flash' })),
    classifyIntent: vi.fn(async () => verdict(tag)),
    extract: vi.fn(async () => ({
      reference: options.reference === undefined ? '914645E0' : options.reference,
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractReplyDetails: vi.fn(async () => ({ ...NO_DETAILS, ...options.details })),
    extractRequest: vi.fn(async () => ({ ...NO_REQUEST_DETAILS, ...options.request })),
    findSubmissions: vi.fn(async (query: SubmissionQuery) => options.rows?.[query.by] ?? []),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => createdAt(EMAIL.receivedAt)),
    ...reissueFakes(),
    ...knowledge,
    loadSnapshot: vi.fn(async (email: string) => ({
      email,
      orders: (options.orders ?? []).map((order) => ({
        ...order,
        reviewedAt: null,
        approvalEmailSentAt: null,
        denialEmailSentAt: null,
        refundedAt: null,
      })),
      openCases: [],
    })),
    judgeKnowledge: vi.fn(async () => options.answered ?? 0.9),
    ...(options.answer && { answerFromKnowledge: vi.fn(async () => options.answer!) }),
  } satisfies WorkflowDeps
}

const dryRun = { mode: 'dry-run' as const, gate: GATE }
const live = { mode: 'live' as const, gate: GATE }

describe('reply-only intents: follow-ups', () => {
  const askingFollowUps = REPLY_ONLY_TAGS.filter((tag) => tag !== 'date_over_7_days')

  it('hands a refund or change asked in the same email to review across reply-only tags', async () => {
    for (const tag of askingFollowUps) {
      const deps = fakeDeps(tag, {
        details: { followUp: 'refund' },
        request: { aboutIssueDate: true },
      })
      const outcome = await processEmail(EMAIL, deps, live)
      expect(outcome.reply, tag).toBeNull()
      expect(outcome.toJason, tag).toEqual({ reason: 'also asks for a refund' })
      expect(outcome.queue, tag).toMatchObject({ kind: 'REVIEW', reason: 'also asks for a refund' })
      expect(outcome.patientCase.status, tag).toBe('WAITING_DOCTOR')
      expect(deps.findSubmissions).not.toHaveBeenCalled()
      expect(deps.judgeKnowledge).not.toHaveBeenCalled()
    }

    const changeOutcome = await processEmail(
      EMAIL,
      fakeDeps('accommodations', { details: { followUp: 'change' } }),
      dryRun
    )
    expect(changeOutcome.toJason).toEqual({ reason: 'also asks for a change' })
    expect(changeOutcome.queue?.kind).toBe('REVIEW')
  })

  it('does not count "no restrictions" itself as a second change', async () => {
    const outcome = await processEmail(
      { ...EMAIL, bodyText: 'Please add that I can return with no work restrictions.' },
      fakeDeps('accommodations', {
        details: { followUp: 'change' },
        rows: { reference: [submission()] },
      }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('queued_review')
    expect(outcome.queue?.kind).toBe('REVIEW')
  })
})

describe('issue_or_eval_date', () => {
  it('routes issue-date questions to cannot_modify and excused-day questions to ask_correct_dates', async () => {
    const excused = await processEmail(
      EMAIL,
      fakeDeps('issue_or_eval_date', {
        request: { aboutIssueDate: false },
        rows: { reference: [submission()] },
      }),
      dryRun
    )
    expect(excused.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
    expect(excused.reply?.templateId).toBe('ask_correct_dates')

    const issueDeps = fakeDeps('dates_wrong', { request: { aboutIssueDate: true } })
    const issue = await processEmail(EMAIL, issueDeps, dryRun)
    expect(issue.workflow).toEqual({ tag: 'issue_or_eval_date', by: 'dates' })
    expect(issue.reply?.templateId).toBe('cannot_modify')
    expect(issue.patientCase.status).toBe('OPEN')
    expect(issueDeps.findSubmissions).not.toHaveBeenCalled()
  })

  it('answers cannot_modify when the subject or body names the issue or evaluation date', async () => {
    const given = { firstDay: day('2026-12-02'), lastDay: day('2026-12-03') }
    for (const [subject, bodyText, request] of [
      ['My note', 'What is the evaluation date on my note?', {}],
      ['Evaluation date', 'Can you change this to yesterday?', {}],
      ['My note', 'It says I was evaluated on the 3rd, it should say the 2nd.', given],
      ['My note', 'The note was issued on the wrong day, please date it Dec 2.', given],
    ] as const) {
      const deps = fakeDeps('issue_or_eval_date', { request, rows: { reference: [submission()] } })
      const outcome = await processEmail({ ...EMAIL, subject, bodyText }, deps, dryRun)
      expect(outcome.reply?.templateId, bodyText).toBe('cannot_modify')
      expect(outcome.queue, bodyText).toBeNull()
      expect(outcome.workflow, bodyText).toEqual({ tag: 'issue_or_eval_date', by: 'model' })
    }
  })

  it('hands off without a date question when nothing names the issue date or new dates', async () => {
    const outcome = await processEmail(
      { ...EMAIL, subject: 'My note', bodyText: 'The dates on my note are wrong.' },
      fakeDeps('issue_or_eval_date', { rows: { reference: [submission()] } }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('queued_review')
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      reason: 'issue_or_eval_date, but the message names neither that date nor new dates',
    })
  })

  it('runs the date change when new excused days are given without issue-date wording', async () => {
    const outcome = await processEmail(
      { ...EMAIL, subject: 'My note', bodyText: 'It should be December 2 to December 4.' },
      fakeDeps('issue_or_eval_date', {
        request: { firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
        rows: { reference: [submission()] },
      }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
    expect(outcome.queue?.kind).toBe('DATES')
  })
})

describe('accommodations', () => {
  it('sends the not able to include template and waits on the patient', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('accommodations'), dryRun)
    expect(outcome.reply?.templateId).toBe('not_able_to_include')
    expect(outcome.reply?.text).toContain('Please let us know if you would still like a note.\n\n')
    expect(outcome.reply?.text).not.toMatch(/refund/i)
    expect(outcome.patientCase.status).toBe('WAITING_PATIENT')
  })
})

describe('date_over_7_days', () => {
  const found = { reference: [submission()] }

  it('sends cannot excuse when the first day is 8 days before the request', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { request: { firstDay: day('2026-11-23') }, rows: found }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('cannot_excuse')
    expect(outcome.reply?.slots).toEqual({
      submittedOn: 'December 1, 2026',
      firstDay: 'November 23, 2026',
    })
    expect(outcome.workflow).toEqual({ tag: 'date_over_7_days', by: 'model' })
    expect(outcome.toJason).toBeNull()
    expect(outcome.extracted).toMatchObject({ firstDay: '2026-11-23', reference: '914645E0' })
  })

  it('treats a first day exactly 7 days back as a date correction that keeps the last day', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { request: { firstDay: day('2026-11-24') }, rows: found }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
    expect(outcome.queue?.summary).toContain('patient named only the first day')
  })

  it('counts from the request day in New York, not UTC', async () => {
    const lateEvening = {
      reference: [submission({ createdAt: createdAt('2026-12-01T03:00:00Z') })],
    }
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { request: { firstDay: day('2026-11-23') }, rows: lateEvening }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
  })

  it('asks for the correct days when the email gives no first day', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('date_over_7_days', { rows: found }), dryRun)
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
    expect(outcome.reply?.templateId).toBe('ask_correct_dates')
  })

  it('refuses a sender who is not the address on file', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', {
        request: { firstDay: day('2026-11-01') },
        rows: { reference: [submission({ email: 'someone.else@example.com' })] },
      }),
      dryRun
    )
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
  })

  it('says the reference did not match when nothing matches the sender', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { request: { firstDay: day('2026-11-01') } }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('reference_not_found')
    expect(outcome.reply?.text).toContain('#914645E0')
  })

  it('compares the dates again when the patient answers our reference question', async () => {
    const outcome = await processEmail(
      {
        ...EMAIL,
        caseState: {
          status: 'WAITING_PATIENT',
          tag: 'date_over_7_days',
          lastReply: 'ask_reference',
          clarified: false,
        },
      },
      fakeDeps('accommodations', { request: { firstDay: day('2026-11-23') }, rows: found }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('cannot_excuse')
    expect(outcome.toJason).toBeNull()
  })
})

describe('the date tags as one family', () => {
  const found = { reference: [submission()] }

  it('turns a dates_wrong tag into an extension only when the patient needs more time', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('dates_wrong', {
        request: { lastDay: day('2026-12-05'), dateChange: 'more_time' },
        rows: found,
      }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'extension', by: 'dates' })
    expect(outcome.reply?.templateId).toBe('ask_extension_reason')
    const unstated = await processEmail(
      EMAIL,
      fakeDeps('dates_wrong', { request: { lastDay: day('2026-12-05') }, rows: found }),
      dryRun
    )
    expect(unstated.queue).toMatchObject({
      kind: 'DATES',
      summary: expect.stringContaining('2 days longer'),
    })
  })

  it('turns an extension tag with a new first day inside the window into a date change', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('extension', { request: { firstDay: day('2026-11-28') }, rows: found }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
  })

  it('turns an extension tag whose first day is 8 days back into cannot excuse', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('extension', { request: { firstDay: day('2026-11-23') }, rows: found }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'date_over_7_days', by: 'dates' })
    expect(outcome.reply?.templateId).toBe('cannot_excuse')
  })

  it('queues new days inside the note window as a date change', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('issue_or_eval_date', {
        request: { firstDay: day('2026-11-30'), lastDay: day('2026-12-02') },
        rows: found,
      }),
      dryRun
    )
    expect(outcome.workflow).toEqual({ tag: 'dates_wrong', by: 'dates' })
    expect(outcome.reply?.templateId).toBe('queued_dates')
    expect(outcome.queue).toMatchObject({
      kind: 'DATES',
      proposed: { firstDay: '2026-11-30', lastDay: '2026-12-02' },
    })
  })

  it('keeps the model tag when the email names no days', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('extension', { rows: found }), dryRun)
    expect(outcome.workflow).toEqual({ tag: 'extension', by: 'model' })
    expect(outcome.reply?.templateId).toBe('ask_extension_reason')
  })
})

describe('denied_followup', () => {
  function denied(overrides: Partial<EmailAgentSubmission> = {}) {
    return { reference: [submission({ status: 'DENIED', denialReason: '7+ days', ...overrides })] }
  }

  it('explains every standard denial reason and never describes 7+ days as a 7-day lookback', async () => {
    const explained = [
      [
        'Legal',
        "Our doctors aren't able to provide notes for jury duty, court or other legal matters.",
      ],
      ['7+ days', 'Our doctors can only provide notes for absences of up to 7 days.'],
      ['Duplicate', 'It was a duplicate of another request you had already submitted.'],
      [
        'Accommodations',
        "Our doctors aren't able to include accommodations, restrictions or limits on duties on a note.",
      ],
      ['Other', 'This request falls outside what our doctors can provide through our service.'],
    ] as const
    for (const [denialReason, explanation] of explained) {
      const outcome = await processEmail(
        EMAIL,
        fakeDeps('denied_followup', { rows: denied({ denialReason }) }),
        live
      )
      expect(outcome.reply?.templateId).toBe('denied_restate')
      expect(outcome.reply?.slots).toEqual({ reason: explanation })
      if (denialReason === '7+ days') {
        expect(outcome.reply?.text).not.toMatch(/before a request|past 7 days|within the 7 days/i)
      }
      expect(outcome.actions).toEqual([])
      expect(outcome.patientCase.status).toBe('OPEN')
    }
  })

  it('hands off refund and under-18 denial reasons to Jason', async () => {
    for (const denialReason of [
      'Refund (Customer)',
      'Refund (Denial)',
      'Refund',
      'Under 18',
    ] as const) {
      const outcome = await processEmail(
        EMAIL,
        fakeDeps('denied_followup', { rows: denied({ denialReason }) }),
        dryRun
      )
      expect(outcome.toJason).toEqual({ reason: `denial reason ${denialReason}` })
    }
  })

  it('goes to Jason when the submission is not denied', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('denied_followup', { rows: { reference: [submission()] } }),
      dryRun
    )
    expect(outcome.toJason).toEqual({ reason: 'denied followup on APPROVED' })
  })

  it('refuses a sender who is not the address on file', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('denied_followup', { rows: denied({ email: 'someone.else@example.com' }) }),
      dryRun
    )
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
  })
  it('explains the denial on the only denied order when the sender has several', async () => {
    const [found] = denied().reference
    const deps = fakeDeps('denied_followup', {
      rows: { email: [found, submission({ id: OTHER_ID })] },
      reference: null,
    })
    const outcome = await processEmail({ ...EMAIL, subject: 'Why was it denied?' }, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('denied_restate')
  })
})

describe('duplicate_submission', () => {
  it("lists the sender's submissions and asks whether both were intentional", async () => {
    const deps = fakeDeps('duplicate_submission', {
      rows: { email: [submission(), submission({ id: OTHER_ID })] },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('duplicate_check')
    expect(outcome.reply?.text).toContain('#914645E0, submitted December 1, 2026')
    expect(outcome.reply?.text).toContain('#A1B2C3D4, submitted December 1, 2026')
    expect(outcome.patientCase.status).toBe('WAITING_PATIENT')
    expect(deps.findSubmissions).toHaveBeenCalledWith({ by: 'email', email: SENDER })
  })

  it('goes to Jason when the sender has only one submission', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('duplicate_submission', { rows: { email: [submission()] } }),
      dryRun
    )
    expect(outcome.toJason).toEqual({ reason: 'duplicate not on record' })
  })

  it('asks for the reference when the sender has none and gave none', async () => {
    const deps = {
      ...fakeDeps('duplicate_submission'),
      extract: vi.fn(async () => ({
        reference: null,
        firstName: null,
        lastName: null,
        dateOfBirth: null,
      })),
    }
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('ask_reference')
  })

  it('says the reference did not match instead of asking for it again', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('duplicate_submission'), dryRun)
    expect(outcome.reply?.templateId).toBe('reference_not_found')
    expect(outcome.reply?.text).toContain('#914645E0')
  })
})

describe('general_question', () => {
  it('replies with the answer written from the knowledge base and the chart', async () => {
    const answer = {
      answerable: true,
      entryIds: ['licensing'],
      language: 'en' as const,
      reply: 'Your doctor is licensed in the state you were in.',
    }
    const deps = fakeDeps('general_question', { answer, orders: [submission()] })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('kb_answer')
    expect(outcome.reply?.text).toBe(
      wrapEmailBody('Your doctor is licensed in the state you were in.')
    )
    expect(outcome.workflow).toEqual({ tag: 'general_question', by: 'model' })
    expect(outcome.toJason).toBeNull()
    expect(outcome.knowledgeGap).toBeNull()
    expect(deps.loadSnapshot).toHaveBeenCalledWith(SENDER)
    expect(deps.answerFromKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({ bodyText: EMAIL.bodyText }),
      'Request submitted December 1, 2026, note for work, patient was in CA when they made the request, note covers December 1, 2026 to December 3, 2026.',
      KNOWLEDGE_BASE
    )
  })

  it('gives the writer every order of the sender, without a status', async () => {
    const deps = fakeDeps('general_question', {
      orders: [submission(), submission({ id: OTHER_ID, status: 'DENIED' })],
    })
    await processEmail(EMAIL, deps, dryRun)
    const chart = deps.answerFromKnowledge.mock.calls[0][1]
    expect(chart?.split('\n')).toHaveLength(2)
    expect(chart).not.toMatch(/APPROVED|DENIED|status/)
  })

  it('gives the writer no chart when the sender has no order', async () => {
    const deps = fakeDeps('general_question')
    await processEmail(EMAIL, deps, dryRun)
    expect(deps.answerFromKnowledge).toHaveBeenCalledWith(expect.anything(), null, KNOWLEDGE_BASE)
  })

  it('answers from an entry Jason added, judged on that entry', async () => {
    const added = {
      id: 'added_1',
      question: 'Can I pay by PayPal?',
      answer: 'We accept cards only.',
    }
    const answer = {
      answerable: true,
      entryIds: ['added_1'],
      language: 'en' as const,
      reply: 'We accept cards only.',
    }
    const deps = {
      ...fakeDeps('general_question', { answer }),
      knowledgeEntries: vi.fn(async () => [...KNOWLEDGE_BASE, added]),
    }
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('kb_answer')
    expect(deps.answerFromKnowledge).toHaveBeenCalledWith(expect.anything(), null, [
      ...KNOWLEDGE_BASE,
      added,
    ])
    expect(deps.judgeKnowledge).toHaveBeenCalledWith(expect.anything(), {
      entries: [added],
      chart: null,
    })
  })

  it('judges only the entries the reply used', async () => {
    const answer = {
      answerable: true,
      entryIds: ['local_clinic'],
      language: 'en' as const,
      reply: 'Everything is done online.',
    }
    const deps = fakeDeps('general_question', { answer })
    await processEmail(EMAIL, deps, dryRun)
    expect(deps.judgeKnowledge).toHaveBeenCalledWith(expect.anything(), {
      entries: [expect.objectContaining({ id: 'local_clinic' })],
      chart: null,
    })
  })

  it('hands off and records a gap when the reply cites no entry or an unknown entry', async () => {
    for (const entryIds of [[], ['made_up']]) {
      const answer = { answerable: true, entryIds, language: 'en' as const, reply: 'Something.' }
      const deps = fakeDeps('general_question', { answer })
      const outcome = await processEmail(EMAIL, deps, dryRun)
      expect(outcome.reply).toBeNull()
      expect(outcome.knowledgeGap).toEqual({ question: EMAIL.bodyText })
      expect(deps.judgeKnowledge).not.toHaveBeenCalled()
    }
  })

  it('hands off and records a knowledge gap when the judge says the entries do not answer', async () => {
    const deps = fakeDeps('general_question', { answered: 0.49 })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'knowledge gap' })
    expect(outcome.knowledgeGap).toEqual({ question: EMAIL.bodyText })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'knowledge gap' })
  })

  it('signs a Spanish answer in Spanish and answers at the exact judge threshold', async () => {
    const answer = {
      answerable: true,
      entryIds: ['about_odn'],
      language: 'es' as const,
      reply: 'Todo se hace en línea.',
    }
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('general_question', { answer, answered: 0.5 }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('kb_answer')
    expect(outcome.reply?.text).toBe(wrapEmailBody('Todo se hace en línea.', 'es'))
  })

  it('hands off and records a gap when the writer says it cannot answer', async () => {
    const answer = { answerable: false, entryIds: [], language: 'en' as const, reply: '' }
    const outcome = await processEmail(EMAIL, fakeDeps('general_question', { answer }), dryRun)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'knowledge base cannot answer' })
    expect(outcome.knowledgeGap).toEqual({ question: EMAIL.bodyText.trim() })
  })

  it('refuses generated replies with banned promises, ungrounded numbers, forbidden phrases, or empty text', async () => {
    const cases = [
      ['about_odn', 'We can cover up to 7 days.', 'number 7 is not in the sources'],
      ['delivery_time', 'We will refund you if it is not accepted.', 'banned promise'],
      [
        'delivery_time',
        'Your note will arrive within 15 minutes.',
        'number 15 is not in the sources',
      ],
      ['delivery_time', 'You can ask for your money back.', 'forbidden phrase'],
      ['delivery_time', '   ', 'empty reply'],
    ] as const
    for (const [entryId, reply, reason] of cases) {
      const answer = { answerable: true, entryIds: [entryId], language: 'en' as const, reply }
      const outcome = await processEmail(EMAIL, fakeDeps('general_question', { answer }), dryRun)
      expect(outcome.reply).toBeNull()
      expect(outcome.toJason?.reason).toContain(`generated reply refused: ${reason}`)
    }
  })
})
