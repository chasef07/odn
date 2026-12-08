import { describe, expect, it, vi } from 'vitest'
import { reissueFakes } from './reissue-fakes'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { instantOf, parseDateOnly, parseInstant, type DateOnly, type Instant } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import { NO_DETAILS } from '../extract-request'
import {
  EMERGENCY_THRESHOLD,
  processEmail,
  type InboundEmail,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'

const SENDER = 'pat.example@example.com'
const SUBMISSION_ID = '914645e0-0000-4000-8000-000000000001'
const OTHER_ID = 'a1b2c3d4-0000-4000-8000-000000000002'
const IN_HOURS = '2026-12-07T15:00:00.000Z'
const SATURDAY_NIGHT = '2026-12-06T03:00:00.000Z'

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
    extractReplyDetails: vi.fn(async () => ({ firstDay: null, followUp: null })),
    selectFaqEntries: vi.fn(async () => []),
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
    expect(outcome.reply?.text).toContain('988')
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

  it("sends a failed gate to Jason with the gate's reason", async () => {
    const deps = fakeDeps({ intent: verdict('note_status', 0.5) })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.gate).toEqual({ pass: false, reason: expect.stringContaining('threshold') })
    expect(outcome.toJason?.reason).toContain('below its threshold')
    expect(outcome.reply).toBeNull()
    expect(deps.extract).not.toHaveBeenCalled()
  })

  it('sends a passing tag without a workflow to Jason', async () => {
    const deps = fakeDeps({ intent: verdict('technical_issue') })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.gate).toEqual({ pass: true, tag: 'technical_issue' })
    expect(outcome.toJason).toEqual({ reason: 'no workflow' })
    expect(deps.extract).not.toHaveBeenCalled()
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

  it('uses the reference match without looking up by address', async () => {
    const deps = fakeDeps({
      extracted: { reference: '914645E0' },
      rows: { reference: [submission({ status: 'PENDING_REVIEW' })] },
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
    expect(deps.findSubmissions).toHaveBeenCalledTimes(1)
  })

  it("asks again and never resends when the reference matches nothing of the sender's", async () => {
    const deps = fakeDeps({
      extracted: { reference: 'FFFFFFFF' },
      rows: { email: [submission()] },
    })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.reply?.templateId).toBe('ask_reference')
    expect(outcome.toJason).toBeNull()
    expect(outcome.actions).toEqual([])
    expect(deps.findSubmissions).toHaveBeenCalledWith({
      by: 'reference',
      email: SENDER,
      reference: 'FFFFFFFF',
    })
    expect(deps.findSubmissions).toHaveBeenCalledTimes(1)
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
    const outcome = await processEmail(EMAIL, deps, dryRun)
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
    const outcome = await processEmail(EMAIL, deps, dryRun)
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
    const outcome = await processEmail(EMAIL, deps, dryRun)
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
  it('says PENDING_REVIEW is awaiting review, without the offline line in hours', async () => {
    const deps = fakeDeps({ rows: { email: [submission({ status: 'PENDING_REVIEW' })] } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.templateId).toBe('awaiting_review')
    expect(outcome.reply?.slots).toEqual({ offlineLine: '' })
    expect(outcome.reply?.text).not.toContain('offline')
    expect(outcome.actions).toEqual([])
  })

  it('adds the offline line out of hours', async () => {
    const deps = fakeDeps({
      rows: { email: [submission({ status: 'PENDING_REVIEW' })] },
      now: SATURDAY_NIGHT,
    })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.reply?.text).toContain(
      'Our team is offline right now and will be back at 9am Eastern on December 7, 2026.'
    )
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

  it.each([
    ['no maybe email was sent', { maybeReason: 'MORE_INFO_NEEDED', maybeEmailSentAt: null }],
    ['the reason sends no email', { maybeReason: 'INTERNAL_ONLY', maybeEmailSentAt: new Date(0) }],
    ['the reason is unknown', { maybeReason: 'NOT_A_REASON', maybeEmailSentAt: new Date(0) }],
    [
      'the reason has no text without approved days',
      { maybeReason: 'DATES_EXCEED_ALLOWED_RANGE', maybeEmailSentAt: new Date(0) },
    ],
  ])('sends MAYBE to Jason when %s', async (_, overrides) => {
    const deps = fakeDeps({ rows: { email: [submission({ status: 'MAYBE', ...overrides })] } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.toJason).toEqual({ reason: 'maybe question not on record' })
    expect(outcome.reply).toBeNull()
  })

  it.each(['DENIED', 'MANUAL'] as const)('sends %s to Jason', async (status) => {
    const deps = fakeDeps({ rows: { email: [submission({ status })] } })
    const outcome = await processEmail(EMAIL, deps, live)
    expect(outcome.toJason).toEqual({ reason: `submission ${status}` })
    expect(outcome.reply).toBeNull()
    expect(outcome.actions).toEqual([])
    expect(deps.resendNote).not.toHaveBeenCalled()
  })

  it('records what was extracted', async () => {
    const deps = fakeDeps({ extracted: { reference: '914645E0' } })
    const outcome = await processEmail(EMAIL, deps, dryRun)
    expect(outcome.extracted).toEqual({ ...NOTHING_EXTRACTED, reference: '914645E0' })
    expect(deps.extract).toHaveBeenCalledWith(EMAIL)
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
