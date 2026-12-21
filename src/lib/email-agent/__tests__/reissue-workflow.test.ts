import { describe, expect, it, vi } from 'vitest'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { instantOf, parseDateOnly, parseInstant, type DateOnly, type Instant } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { CorrectionExtraction } from '../extract-correction'
import { NO_DETAILS } from '../extract-request'
import type { CorrectionSubmission } from '../workflows/reissue'
import { processEmail, type InboundEmail, type WorkflowDeps } from '../pipeline'
import { PRODUCTION_GATE } from '../production-gate'
import { noCorrection, knowledgeFakes, reissueFakes } from './reissue-fakes'

const SENDER = 'pat.example@example.com'
const SUBMISSION_ID = '914645e0-0000-4000-8000-000000000001'
const NOW = '2026-12-08T15:00:00.000Z'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: ['note_status', 'change_dob', 'change_purpose', 'name_correction'],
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

function email(bodyText: string, overrides: Partial<InboundEmail> = {}): InboundEmail {
  return {
    gmailMessageId: 'msg_1',
    threadId: 'thread_1',
    from: `Pat Example <${SENDER}>`,
    subject: 'Fix my note',
    bodyText,
    receivedAt: NOW,
    lastSystemEmail: 'approval',
    ...overrides,
  }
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

function row(overrides: Partial<EmailAgentSubmission> = {}): EmailAgentSubmission {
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
    createdAt: instantOf(at('2026-12-01T15:00:00.000Z')),
    ...overrides,
  }
}

function full(overrides: Partial<CorrectionSubmission> = {}): CorrectionSubmission {
  return {
    id: SUBMISSION_ID,
    recipient: 'myself',
    patientFirstName: 'Jon',
    patientLastName: 'Exampel',
    patientDateOfBirth: new Date('1990-05-15T00:00:00.000Z'),
    guardianFirstName: null,
    guardianLastName: null,
    notePurpose: 'work',
    ...overrides,
  }
}

function fakeDeps(
  tag: IntentTag,
  options: {
    correction?: Partial<CorrectionExtraction>
    rows?: EmailAgentSubmission[]
    submission?: CorrectionSubmission
    reissueError?: Error
  } = {}
) {
  const fakes = reissueFakes()
  fakes.extractCorrection.mockResolvedValue({ ...noCorrection(), ...options.correction })
  fakes.getSubmission.mockResolvedValue(options.submission ?? full())
  if (options.reissueError) fakes.reissueNote.mockRejectedValue(options.reissueError)
  return {
    checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'telnyx/decision-flash' })),
    classifyIntent: vi.fn(async () => verdict(tag)),
    extract: vi.fn(async () => ({
      reference: null,
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractReplyDetails: vi.fn(async () => ({ followUp: null })),
    ...knowledgeFakes(),
    findSubmissions: vi.fn(async () => options.rows ?? [row()]),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => at(NOW)),
    extractRequest: vi.fn(async () => NO_DETAILS),
    ...fakes,
  } satisfies WorkflowDeps
}

const live = { mode: 'live' as const, gate: GATE }
const dryRun = { mode: 'dry-run' as const, gate: GATE }

describe('reissue workflows', () => {
  it('reissues DOB, purpose, and spelling fixes and replies that the old note is voided', async () => {
    const cases = [
      [
        'change_dob' as const,
        { newDateOfBirth: day('1991-05-15') },
        { kind: 'DOB', value: { dateOfBirth: '1991-05-15', guardian: null } },
      ],
      [
        'change_purpose' as const,
        { newPurpose: 'school' as const },
        { kind: 'PURPOSE', value: { notePurpose: 'school' } },
      ],
      [
        'name_correction' as const,
        { correctedFirstName: 'John', correctedLastName: 'Example' },
        { kind: 'NAME_SPELLING', value: { firstName: 'John', lastName: 'Example' } },
      ],
    ] as const
    for (const [tag, correction, input] of cases) {
      const deps = fakeDeps(tag, { correction })
      const outcome = await processEmail(email('Please fix my note.'), deps, live)

      expect(deps.reissueNote).toHaveBeenCalledWith(
        { submissionId: SUBMISSION_ID, ...input },
        { sendPatientEmail: deps.sendPatientEmail }
      )
      expect(outcome.actions).toEqual([
        {
          name: 'reissueNote',
          input: { submissionId: SUBMISSION_ID, ...input },
          executed: true,
          result: { submissionId: SUBMISSION_ID, verificationId: 'ver_new' },
        },
      ])
      expect(outcome.reply?.templateId).toBe('note_reissued')
      expect(outcome.reply?.text).toContain('The old note can no longer be verified')
      expect(outcome.toJason).toBeNull()
      expect(outcome.queue).toBeNull()
      expect(outcome.patientCase).toEqual({ status: 'OPEN' })
    }
  })

  it('records the reissue without running it in dry-run', async () => {
    const deps = fakeDeps('change_purpose', { correction: { newPurpose: 'travel' } })

    const outcome = await processEmail(email('Make it for travel.'), deps, dryRun)

    expect(outcome.actions).toEqual([
      {
        name: 'reissueNote',
        input: { submissionId: SUBMISSION_ID, kind: 'PURPOSE', value: { notePurpose: 'travel' } },
        executed: false,
      },
    ])
    expect(outcome.reply?.templateId).toBe('note_reissued')
    expect(deps.reissueNote).not.toHaveBeenCalled()
    expect(deps.sendPatientEmail).not.toHaveBeenCalled()
  })

  it('queues DOB and purpose changes for owner approval under the production gate', async () => {
    const cases = [
      [
        'change_dob' as const,
        { newDateOfBirth: day('1991-05-15') },
        { dateOfBirth: '1991-05-15', guardian: null },
        'Patient asked to correct the date of birth on their note',
      ],
      [
        'change_purpose' as const,
        { newPurpose: 'school' as const },
        { notePurpose: 'school' },
        'Patient asked to change the purpose of their note',
      ],
    ] as const
    for (const [tag, correction, proposed, summary] of cases) {
      const deps = fakeDeps(tag, { correction })
      const outcome = await processEmail(email('Please fix my note.'), deps, {
        mode: 'live',
        gate: PRODUCTION_GATE,
      })

      expect(deps.reissueNote).not.toHaveBeenCalled()
      expect(deps.sendPatientEmail).not.toHaveBeenCalled()
      expect(outcome.actions).toEqual([])
      expect(outcome.reply?.templateId).toBe('queued_review')
      expect(outcome.queue).toEqual({
        kind: 'REVIEW',
        submissionId: SUBMISSION_ID,
        proposed,
        summary,
        reason: 'change needs owner approval',
      })
      expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
    }
  })

  it('still reissues a spelling fix automatically under the production gate', async () => {
    const deps = fakeDeps('name_correction', {
      correction: { correctedFirstName: 'John', correctedLastName: 'Example' },
    })

    const outcome = await processEmail(email('Please fix my name.'), deps, {
      mode: 'live',
      gate: PRODUCTION_GATE,
    })

    expect(deps.reissueNote).toHaveBeenCalledOnce()
    expect(outcome.reply?.templateId).toBe('note_reissued')
    expect(outcome.queue).toBeNull()
  })

  it('asks for missing values across reissue workflows and waits on the patient', async () => {
    for (const [tag, templateId] of [
      ['change_dob', 'ask_new_dob'],
      ['change_purpose', 'ask_new_purpose'],
      ['name_correction', 'ask_corrected_name'],
    ] as const) {
      const deps = fakeDeps(tag)
      const outcome = await processEmail(email('My note is wrong.'), deps, live)
      expect(outcome.reply?.templateId).toBe(templateId)
      expect(outcome.patientCase).toEqual({ status: 'WAITING_PATIENT' })
      expect(outcome.toJason).toBeNull()
      expect(deps.reissueNote).not.toHaveBeenCalled()
    }
  })

  it('uses a value given on the next turn, with the earlier turns as history', async () => {
    const history = [
      { from: 'patient' as const, text: 'My birthday is wrong on my note.', sentAt: NOW },
      { from: 'us' as const, text: 'Could you reply with the correct date of birth?', sentAt: NOW },
    ]
    const next = email('05/15/1991', { history })
    const deps = fakeDeps('change_dob', { correction: { newDateOfBirth: day('1991-05-15') } })

    const outcome = await processEmail(next, deps, live)

    expect(deps.extractCorrection).toHaveBeenCalledWith({ ...next, snapshot: expect.anything() })
    expect(deps.classifyIntent.mock.calls[0]).toEqual([
      expect.objectContaining({
        messages: [...history, expect.objectContaining({ from: 'patient' })],
      }),
    ])
    expect(outcome.extracted).toMatchObject({ newDateOfBirth: '1991-05-15' })
    expect(outcome.reply?.templateId).toBe('note_reissued')
  })

  it('hands off an unverified sender without reading or changing the note', async () => {
    const deps = fakeDeps('change_dob', {
      correction: { newDateOfBirth: day('1991-05-15') },
      rows: [row({ email: 'someone.else@example.com' })],
    })

    const outcome = await processEmail(email('Fix my DOB to 05/15/1991'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'unverified sender' })
    expect(outcome.reply).toBeNull()
    expect(deps.getSubmission).not.toHaveBeenCalled()
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('hands off a submission that is not APPROVED', async () => {
    const deps = fakeDeps('change_purpose', {
      correction: { newPurpose: 'school' },
      rows: [row({ status: 'PENDING_REVIEW' })],
    })

    const outcome = await processEmail(email('Make it for school.'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'submission PENDING_REVIEW' })
    expect(outcome.queue).toMatchObject({ kind: 'REVIEW', reason: 'submission PENDING_REVIEW' })
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('asks for the guardian when a corrected DOB makes the patient a minor, then reissues in the guardian format', async () => {
    const minorDob = { newDateOfBirth: day('2010-05-15') }
    const first = fakeDeps('change_dob', { correction: minorDob })

    const asked = await processEmail(email('My DOB is 05/15/2010'), first, live)

    expect(asked.reply?.templateId).toBe('ask_guardian')
    expect(asked.patientCase).toEqual({ status: 'WAITING_PATIENT' })
    expect(first.reissueNote).not.toHaveBeenCalled()

    const second = fakeDeps('change_dob', {
      correction: {
        ...minorDob,
        guardianFirstName: 'Sam',
        guardianLastName: 'Example',
        guardianDateOfBirth: day('1980-02-02'),
      },
    })
    const done = await processEmail(email('Sam Example, 02/02/1980'), second, live)

    expect(second.reissueNote).toHaveBeenCalledWith(
      {
        submissionId: SUBMISSION_ID,
        kind: 'DOB',
        value: {
          dateOfBirth: '2010-05-15',
          guardian: { firstName: 'Sam', lastName: 'Example', dateOfBirth: '1980-02-02' },
        },
      },
      { sendPatientEmail: second.sendPatientEmail }
    )
    expect(done.reply?.templateId).toBe('note_reissued')
  })

  it('hands off a guardian who is under 18', async () => {
    const deps = fakeDeps('change_dob', {
      correction: {
        newDateOfBirth: day('2010-05-15'),
        guardianFirstName: 'Sam',
        guardianLastName: 'Example',
        guardianDateOfBirth: day('2009-01-01'),
      },
    })

    const outcome = await processEmail(email('Guardian is Sam'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'guardian under 18' })
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('hands off a corrected DOB that makes a minor an adult', async () => {
    const deps = fakeDeps('change_dob', {
      correction: { newDateOfBirth: day('1990-05-15') },
      submission: full({
        patientDateOfBirth: new Date('2010-05-15T00:00:00.000Z'),
        recipient: 'someone_else',
        guardianFirstName: 'Sam',
        guardianLastName: 'Example',
      }),
    })

    const outcome = await processEmail(email('I was born in 1990'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'dob change makes the patient an adult' })
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('hands off a name change that is not a spelling fix, with the proposed name for Jason', async () => {
    const deps = fakeDeps('name_correction', {
      correction: { correctedFirstName: 'Alexander', correctedLastName: 'Sample' },
    })

    const outcome = await processEmail(email('My name is Alexander Sample'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'name change not a spelling fix' })
    expect(outcome.queue).toEqual({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      proposed: { correctedFirstName: 'Alexander', correctedLastName: 'Sample' },
      summary: 'Patient asked to correct the name on their note',
      reason: 'name change not a spelling fix',
    })
    expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('hands off a purpose other than work, school or travel', async () => {
    const deps = fakeDeps('change_purpose', { correction: { newPurpose: 'other' } })

    const outcome = await processEmail(email('I need it for court'), deps, live)

    expect(outcome.toJason).toEqual({ reason: 'purpose not work, school or travel' })
    expect(deps.reissueNote).not.toHaveBeenCalled()
  })

  it('sends no success reply and hands off when the reissue fails', async () => {
    const deps = fakeDeps('change_purpose', {
      correction: { newPurpose: 'school' },
      reissueError: new Error('Submission changed while the note was being reissued'),
    })

    const outcome = await processEmail(email('Make it for school.'), deps, live)

    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: 'reissue failed' })
    expect(outcome.actions).toEqual([
      expect.objectContaining({
        name: 'reissueNote',
        executed: true,
        error: 'Submission changed while the note was being reissued',
      }),
    ])
    expect(outcome.queue).toMatchObject({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      proposed: { notePurpose: 'school' },
      reason: 'reissue failed',
    })
    expect(outcome.patientCase).toEqual({ status: 'WAITING_DOCTOR' })
  })
})
