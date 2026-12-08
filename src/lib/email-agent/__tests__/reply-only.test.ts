import { describe, expect, it, vi } from 'vitest'
import { NO_DETAILS as NO_REQUEST_DETAILS } from '../extract-request'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { FAQ_ENTRIES } from '@/lib/faq'
import { instantOf, parseDateOnly, parseInstant, type DateOnly } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { ReplyDetails } from '../extract-reply'
import type { FaqId } from '../faq'
import {
  processEmail,
  type InboundEmail,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'
import { REPLY_ONLY_TAGS, type ReplyOnlyTag } from '../workflows/reply-only'
import { reissueFakes } from './reissue-fakes'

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

const NO_DETAILS: ReplyDetails = { firstDay: null, followUp: null }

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
    firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
    createdAt: createdAt('2026-12-01T15:00:00.000Z'),
    ...overrides,
  }
}

function fakeDeps(
  tag: ReplyOnlyTag,
  options: {
    details?: Partial<ReplyDetails>
    rows?: Partial<Record<SubmissionQuery['by'], EmailAgentSubmission[]>>
    faq?: FaqId[]
  } = {}
) {
  return {
    checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'telnyx/decision-flash' })),
    classifyIntent: vi.fn(async () => verdict(tag)),
    extract: vi.fn(async () => ({
      reference: '914645E0',
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractReplyDetails: vi.fn(async () => ({ ...NO_DETAILS, ...options.details })),
    selectFaqEntries: vi.fn(async () => options.faq ?? []),
    extractRequest: vi.fn(async () => NO_REQUEST_DETAILS),
    findSubmissions: vi.fn(async (query: SubmissionQuery) => options.rows?.[query.by] ?? []),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => createdAt(EMAIL.receivedAt)),
    ...reissueFakes(),
  } satisfies WorkflowDeps
}

const dryRun = { mode: 'dry-run' as const, gate: GATE }
const live = { mode: 'live' as const, gate: GATE }

describe('reply-only intents: follow-ups', () => {
  it.each(REPLY_ONLY_TAGS)('%s hands a refund asked in the same email to review', async (tag) => {
    const deps = fakeDeps(tag, { details: { followUp: 'refund' } })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'also asks for a refund' })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'also asks for a refund' })
    expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
    expect(deps.findSubmissions).not.toHaveBeenCalled()
    expect(deps.selectFaqEntries).not.toHaveBeenCalled()
  })

  it('hands a change asked in the same email to review', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('accommodations', { details: { followUp: 'change' } }),
      dryRun
    )
    expect(outcome.toJason).toEqual({ reason: 'also asks for a change' })
    expect(outcome.queue?.kind).toBe('REVIEW')
  })
})

describe('issue_or_eval_date', () => {
  it('sends the cannot modify template without looking up the submission', async () => {
    const deps = fakeDeps('issue_or_eval_date')
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('cannot_modify')
    expect(outcome.actions).toEqual([])
    expect(outcome.toJason).toBeNull()
    expect(outcome.queue).toBeNull()
    expect(outcome.patientCase.status).toBe('OPEN')
    expect(deps.findSubmissions).not.toHaveBeenCalled()
  })
})

describe('accommodations', () => {
  it('sends the not able to include template and waits on the patient', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('accommodations'), dryRun)
    expect(outcome.reply?.templateId).toBe('not_able_to_include')
    expect(outcome.reply?.text).toContain('Would you still like to keep your note')
    expect(outcome.patientCase.status).toBe('WAITING_PATIENT')
  })
})

describe('date_over_7_days', () => {
  const found = { reference: [submission()] }

  it('sends cannot excuse when the first day is 8 days before the request', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { details: { firstDay: day('2026-11-23') }, rows: found }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('cannot_excuse')
    expect(outcome.reply?.slots).toEqual({
      submittedOn: 'December 1, 2026',
      firstDay: 'November 23, 2026',
    })
    expect(outcome.toJason).toBeNull()
    expect(outcome.extracted).toMatchObject({ firstDay: '2026-11-23', reference: '914645E0' })
  })

  it('goes to Jason when the first day is exactly 7 days before the request', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { details: { firstDay: day('2026-11-24') }, rows: found }),
      dryRun
    )
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'first day within 7 days' })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'first day within 7 days' })
  })

  it('counts from the request day in New York, not UTC', async () => {
    const lateEvening = {
      reference: [submission({ createdAt: createdAt('2026-12-01T03:00:00Z') })],
    }
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { details: { firstDay: day('2026-11-23') }, rows: lateEvening }),
      dryRun
    )
    expect(outcome.toJason).toEqual({ reason: 'first day within 7 days' })
  })

  it('goes to Jason when the email gives no first day', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('date_over_7_days', { rows: found }), dryRun)
    expect(outcome.toJason).toEqual({ reason: 'first day not given' })
  })

  it('refuses a sender who is not the address on file', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', {
        details: { firstDay: day('2026-11-01') },
        rows: { reference: [submission({ email: 'someone.else@example.com' })] },
      }),
      dryRun
    )
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
  })

  it('asks for the reference when nothing matches the sender', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('date_over_7_days', { details: { firstDay: day('2026-11-01') } }),
      dryRun
    )
    expect(outcome.reply?.templateId).toBe('ask_reference')
  })
})

describe('denied_followup', () => {
  function denied(overrides: Partial<EmailAgentSubmission> = {}) {
    return { reference: [submission({ status: 'DENIED', denialReason: '7+ days', ...overrides })] }
  }

  it('restates the decision with the denial reason on file', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('denied_followup', { rows: denied() }), live)
    expect(outcome.reply?.templateId).toBe('denied_restate')
    expect(outcome.reply?.slots).toEqual({
      reason: 'Our doctors can only provide notes for absences of up to 7 days.',
    })
    expect(outcome.actions).toEqual([])
    expect(outcome.patientCase.status).toBe('OPEN')
  })

  it.each([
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
  ] as const)('explains the reason %s', async (denialReason, explanation) => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('denied_followup', { rows: denied({ denialReason }) }),
      dryRun
    )
    expect(outcome.reply?.slots).toEqual({ reason: explanation })
  })

  it('never describes a 7+ days denial as the 7-day lookback', async () => {
    const outcome = await processEmail(
      EMAIL,
      fakeDeps('denied_followup', { rows: denied() }),
      dryRun
    )
    expect(outcome.reply?.text).not.toMatch(/before a request|past 7 days|within the 7 days/i)
  })

  it.each(['Refund (Customer)', 'Refund (Denial)', 'Refund', 'Under 18'] as const)(
    'goes to Jason for the reason %s',
    async (denialReason) => {
      const outcome = await processEmail(
        EMAIL,
        fakeDeps('denied_followup', { rows: denied({ denialReason }) }),
        dryRun
      )
      expect(outcome.toJason).toEqual({ reason: `denial reason ${denialReason}` })
    }
  )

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

  it('asks for the reference when the sender has none', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('duplicate_submission'), dryRun)
    expect(outcome.reply?.templateId).toBe('ask_reference')
  })
})

describe('general_question', () => {
  it('replies with the selected FAQ answers word for word and needs no submission', async () => {
    const deps = fakeDeps('general_question', { faq: ['insurance', 'delivery_time'] })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('faq_answer')
    expect(outcome.reply?.text).toBe(
      `Hi there,\n\n${FAQ_ENTRIES[5].answer}\n\n${FAQ_ENTRIES[2].answer}\n\nThank you,\nThe OnlineDoctorNote Team`
    )
    expect(outcome.extracted).toEqual({ faqIds: ['insurance', 'delivery_time'] })
    expect(outcome.toJason).toBeNull()
    expect(deps.findSubmissions).not.toHaveBeenCalled()
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('sends a question no FAQ entry answers to Jason as faq no match', async () => {
    const outcome = await processEmail(EMAIL, fakeDeps('general_question'), dryRun)
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'faq no match' })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'faq no match' })
  })
})
