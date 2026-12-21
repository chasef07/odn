import { KNOWLEDGE_BASE } from '@/lib/email-agent/knowledge-base'
import { describe, expect, it, vi } from 'vitest'
import type { EmailAgentSubmission } from '@/db/email-agent'
import { instantOf, parseDateOnly, parseInstant, type DateOnly, type Instant } from '@/lib/dates'
import {
  INTENT_TAGS,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import { NO_DETAILS, type RequestDetails } from '../extract-request'
import {
  processEmail,
  type CaseRequest,
  type EmailAttachment,
  type CaseState,
  type HistoryMessage,
  type InboundEmail,
  type Outcome,
  type SubmissionQuery,
  type WorkflowDeps,
} from '../pipeline'
import { DOCTOR_WAITS_REASON, QUEUE_TAGS, type QueueTag } from '../workflows/queue'
import { renderTemplate } from '../templates'
import { BANNED_PROMISES } from '../banned-promises'
import { knowledgeFakes, reissueFakes } from './reissue-fakes'

const SENDER = 'sam.sample@example.com'
const SUBMISSION_ID = 'c0ffee00-0000-4000-8000-000000000001'
const NOW = '2026-12-07T15:00:00.000Z'

const GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<IntentTag, number>,
  margin: 0.3,
  enabled: INTENT_TAGS,
}

const NO_IDENTITY: NoteStatusExtraction = {
  reference: null,
  firstName: null,
  lastName: null,
  dateOfBirth: null,
}

const PDF: EmailAttachment = {
  id: 'att_1',
  filename: 'amazon-form.pdf',
  contentType: 'application/pdf',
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

function verdict(tag: IntentTag): IntentVerdict {
  const rest = 0.1 / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(INTENT_TAGS.map((t) => [t, rest])) as Record<
    IntentTag,
    number
  >
  probabilities[tag] = 0.9
  return { tag, probabilities, model: 'fake-decision' }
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

type Turn = {
  body: string
  empty?: number
  details?: Partial<RequestDetails>
  identity?: Partial<NoteStatusExtraction>
  attachments?: EmailAttachment[]
}

type World = {
  rows?: Partial<Record<SubmissionQuery['by'], EmailAgentSubmission[]>>
  requests?: CaseRequest[]
  statesRefundReason?: number
}

function deps(tag: QueueTag, turn: Turn, world: World) {
  const rows = world.rows ?? { email: [submission()], reference: [submission()] }
  return {
    checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'fake-safety' })),
    classifyIntent: vi.fn(async () => verdict(tag)),
    extract: vi.fn(async () => ({ ...NO_IDENTITY, ...turn.identity })),
    extractRequest: vi.fn(async (_email: InboundEmail) => ({ ...NO_DETAILS, ...turn.details })),
    findSubmissions: vi.fn(async (query: SubmissionQuery) => rows[query.by] ?? []),
    getActiveVerification: vi.fn(async () => null),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => at(NOW)),
    extractReplyDetails: vi.fn(async () => ({ followUp: null })),
    ...knowledgeFakes(),
    statesRefundReason: vi.fn(async () => world.statesRefundReason ?? 0.9),
    emptyReply: vi.fn(async () => turn.empty ?? 0.1),
    acknowledgesOnly: vi.fn(async () => 0.1),
    addsNothing: vi.fn(async () => 0.9),
    knowledgeEntries: vi.fn(async () => KNOWLEDGE_BASE),
    ...reissueFakes(),
  } satisfies WorkflowDeps
}

async function converse(tag: QueueTag, turns: Turn[], world: World = {}): Promise<Outcome[]> {
  const history: HistoryMessage[] = []
  const outcomes: Outcome[] = []
  let caseState: CaseState | undefined
  for (const [index, turn] of turns.entries()) {
    const email: InboundEmail = {
      gmailMessageId: `msg_${index}`,
      threadId: 'thread_1',
      from: `Sam Sample <${SENDER}>`,
      subject: 'About my note',
      bodyText: turn.body,
      receivedAt: NOW,
      lastSystemEmail: 'approval',
      history: [...history],
      attachments: turn.attachments,
      requests: world.requests,
      ...(caseState && { caseState }),
    }
    const outcome = await processEmail(email, deps(tag, turn, world), {
      mode: 'dry-run',
      gate: GATE,
    })
    for (const phrase of BANNED_PROMISES) expect(outcome.reply?.text ?? '').not.toMatch(phrase)
    expect(outcome.actions.every((action) => !action.executed)).toBe(true)
    outcomes.push(outcome)
    history.push({
      from: 'patient',
      text: `Subject: ${email.subject}\n\n${turn.body}`,
      sentAt: NOW,
    })
    if (outcome.reply) history.push({ from: 'us', text: outcome.reply.text, sentAt: NOW })
    caseState = {
      status: outcome.patientCase.status,
      tag: outcome.workflow?.tag ?? null,
      lastReply: outcome.reply?.templateId ?? null,
      clarified: false,
    }
  }
  return outcomes
}

function asks(outcome: Outcome, templateId: string) {
  expect(outcome.reply?.templateId).toBe(templateId)
  expect(outcome.queue).toBeNull()
  expect(outcome.toJason).toBeNull()
  expect(outcome.patientCase.status).toBe('WAITING_PATIENT')
}

function queued(outcome: Outcome, templateId: string) {
  expect(outcome.reply?.templateId).toBe(templateId)
  expect(outcome.toJason).toBeNull()
  expect(outcome.queue?.submissionId).toBe(SUBMISSION_ID)
  expect(outcome.patientCase.status).toBe('WAITING_DOCTOR')
  return outcome.queue
}

describe('extension', () => {
  it('asks for the reason, symptoms, day and date one at a time, then queues EXTENSION', async () => {
    const reason = { extensionReason: 'still has a fever' }
    const outcomes = await converse('extension', [
      { body: 'Can you extend my note?' },
      { body: 'I still have a fever.', details: reason },
      { body: 'Yes, still sick.', details: { ...reason, symptomsContinue: true } },
      {
        body: 'The last day.',
        details: { ...reason, symptomsContinue: true, dayToChange: 'last' },
      },
      {
        body: 'December 10.',
        details: {
          ...reason,
          symptomsContinue: true,
          dayToChange: 'last',
          lastDay: day('2026-12-10'),
        },
      },
    ])
    asks(outcomes[0], 'ask_extension_reason')
    asks(outcomes[1], 'ask_symptoms_continue')
    asks(outcomes[2], 'ask_extension_day')
    asks(outcomes[3], 'ask_extension_dates')
    expect(outcomes[3].reply?.text).toContain('What exact date should your note now end?')
    expect(queued(outcomes[4], 'queued_extension')).toEqual({
      kind: 'EXTENSION',
      submissionId: SUBMISSION_ID,
      proposed: {
        reason: 'still has a fever',
        symptomsContinue: true,
        dayToChange: 'last',
        lastDay: '2026-12-10',
      },
      summary: 'Extend the note: last day 2026-12-10',
      reason: 'patient asked to extend the note',
    })
  })

  it('needs both dates in order when both days change', async () => {
    const both = { extensionReason: 'flu', symptomsContinue: true, dayToChange: 'both' as const }
    const [reversed, given] = await converse('extension', [
      {
        body: 'From the 4th back to the 2nd.',
        details: { ...both, firstDay: day('2026-12-04'), lastDay: day('2026-12-02') },
      },
      {
        body: 'Sorry, the 2nd to the 4th.',
        details: { ...both, firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
      },
    ])
    asks(reversed, 'ask_extension_dates')
    expect(reversed.reply?.slots).toEqual({ which: 'start and end' })
    expect(queued(given, 'queued_extension')?.proposed).toEqual({
      reason: 'flu',
      symptomsContinue: true,
      dayToChange: 'both',
      firstDay: '2026-12-02',
      lastDay: '2026-12-04',
    })
  })

  it('reads a new end date with no day named as a change to the last day', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Still sick, please extend through Friday.',
        details: { extensionReason: 'flu', symptomsContinue: true, lastDay: day('2026-12-11') },
      },
    ])
    expect(queued(outcome, 'queued_extension')?.proposed).toEqual({
      reason: 'flu',
      symptomsContinue: true,
      dayToChange: 'last',
      lastDay: '2026-12-11',
    })
  })

  it('sends Jason a REVIEW when the patient says symptoms have stopped', async () => {
    const [outcome] = await converse('extension', [
      { body: 'I feel fine now.', details: { extensionReason: 'flu', symptomsContinue: false } },
    ])
    expect(queued(outcome, 'queued_review')).toMatchObject({
      kind: 'REVIEW',
      proposed: { extensionReason: 'flu', symptomsContinue: false },
    })
  })

  it('queues an extension on a request still under review with a reviewing reply', async () => {
    const pending = submission({ status: 'PENDING_REVIEW' })
    const [outcome] = await converse('extension', [{ body: 'Extend please' }], {
      rows: { email: [pending] },
    })
    expect(queued(outcome, 'queued_while_reviewing')).toMatchObject({
      kind: 'REVIEW',
      summary: 'extension while the request is under review',
    })
  })
})

describe('dates_wrong', () => {
  it('answers dates after a gap past the note end as a new request, not a change', async () => {
    const [outcome] = await converse('dates_wrong', [
      {
        body: 'I need it for December 8 to December 10.',
        details: { firstDay: day('2026-12-08'), lastDay: day('2026-12-10') },
      },
    ])
    expect(outcome.reply?.templateId).toBe('kb_answer')
    expect(outcome.reply?.text).toContain('You will need to create a new request.')
    expect(outcome.queue).toBeNull()
  })

  it('still queues dates that start the day after the note ends', async () => {
    const [outcome] = await converse('dates_wrong', [
      {
        body: 'It should be December 4 to December 6.',
        details: { firstDay: day('2026-12-04'), lastDay: day('2026-12-06') },
      },
    ])
    expect(queued(outcome, 'queued_dates')?.proposed).toEqual({
      firstDay: '2026-12-04',
      lastDay: '2026-12-06',
    })
  })

  it('queues new dates with a reviewing reply when the MAYBE email only said the doctor needs time', async () => {
    const reviewing = submission({
      status: 'MAYBE',
      maybeReason: 'OTHER_REVIEW',
      maybeEmailSentAt: new Date(0),
    })
    const [outcome] = await converse(
      'dates_wrong',
      [
        {
          body: 'Can you change it to December 12 to 15?',
          details: { firstDay: day('2026-12-12'), lastDay: day('2026-12-15') },
        },
      ],
      { rows: { email: [reviewing] } }
    )
    expect(queued(outcome, 'queued_while_reviewing')).toMatchObject({
      kind: 'DATES',
      proposed: { firstDay: '2026-12-12', lastDay: '2026-12-15' },
    })
  })

  it('asks for both days with the void warning, then queues DATES', async () => {
    const outcomes = await converse('dates_wrong', [
      { body: 'The dates on my note are wrong.' },
      {
        body: 'It should be the 4th to the 2nd.',
        details: { firstDay: day('2026-12-04'), lastDay: day('2026-12-02') },
      },
      {
        body: 'Sorry, December 2 to December 4.',
        details: { firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
      },
    ])
    asks(outcomes[0], 'ask_correct_dates')
    expect(outcomes[0].reply?.text).toContain('your original note is voided')
    expect(queued(outcomes[1], 'queued_review')?.reason).toBe(
      'already asked ask_correct_dates and the answer is still missing'
    )
    expect(queued(outcomes[2], 'queued_dates')).toEqual({
      kind: 'DATES',
      submissionId: SUBMISSION_ID,
      proposed: { firstDay: '2026-12-02', lastDay: '2026-12-04' },
      summary: 'Change the dates to 2026-12-02 through 2026-12-04',
      reason: 'patient says the dates on the note are wrong',
    })
    expect(outcomes[2].reply?.text).toContain('your original note is voided')
  })
})

describe('diagnosis_change', () => {
  const wants = {
    diagnosis: 'strep throat',
    diagnosisAuthorized: true,
    authorizationQuote: 'Yes, I authorize you to include it',
  }

  it('sends the HIPAA recommendation first, then queues DIAGNOSIS with the authorization', async () => {
    const outcomes = await converse('diagnosis_change', [
      { body: 'Please add strep throat to my note.', details: { diagnosis: 'strep throat' } },
      { body: 'Yes, I authorize you to include it.', details: wants },
    ])
    asks(outcomes[0], 'diagnosis_privacy')
    expect(outcomes[0].reply?.text).toContain('HIPAA')
    expect(queued(outcomes[1], 'queued_diagnosis')).toEqual({
      kind: 'DIAGNOSIS',
      submissionId: SUBMISSION_ID,
      proposed: {
        diagnosis: 'strep throat',
        authorization: { quote: 'Yes, I authorize you to include it', sentAt: NOW },
      },
      summary: 'Add the diagnosis: strep throat',
      reason: 'patient authorized a diagnosis on the note after the privacy recommendation',
    })
  })

  it('never queues before the recommendation, even if the first email authorizes', async () => {
    const [outcome] = await converse('diagnosis_change', [
      { body: 'Add strep, I authorize it.', details: wants },
    ])
    asks(outcome, 'diagnosis_privacy')
  })

  it('asks for the diagnosis, then hands an authorization with no quote to the team', async () => {
    const outcomes = await converse('diagnosis_change', [
      { body: 'Can you add my diagnosis?' },
      { body: 'Yes I still want it.', details: { diagnosisAuthorized: true } },
      { body: 'Strep throat.', details: { diagnosis: 'strep throat' } },
    ])
    asks(outcomes[1], 'ask_diagnosis')
    expect(queued(outcomes[2], 'queued_review')?.kind).toBe('REVIEW')
  })

  it('leaves the note alone when the patient no longer wants it', async () => {
    const outcomes = await converse('diagnosis_change', [
      { body: 'Add strep please.', details: { diagnosis: 'strep throat' } },
      {
        body: 'Never mind then.',
        details: { diagnosis: 'strep throat', diagnosisAuthorized: false },
      },
    ])
    expect(outcomes[1].reply?.templateId).toBe('diagnosis_not_added')
    expect(outcomes[1].queue).toBeNull()
    expect(outcomes[1].patientCase.status).toBe('OPEN')
  })
})

describe('refund', () => {
  it('asks the reason, says a refund voids the note, then hands a double charge to the team without promising a refund', async () => {
    const outcomes = await converse(
      'refund',
      [
        { body: 'I want a refund.' },
        {
          body: 'I was charged twice.',
          details: { refundReason: 'duplicate_charge', refundDetails: 'two charges on Dec 1' },
        },
      ],
      { statesRefundReason: 0.1 }
    )
    asks(outcomes[0], 'ask_refund_reason')
    expect(outcomes[0].reply?.text).toContain('If we issue your refund this will void the note')
    expect(queued(outcomes[1], 'queued_refund_duplicate')).toEqual({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      proposed: { reason: 'duplicate_charge', details: 'two charges on Dec 1' },
      summary: 'Patient says they were charged twice',
      reason: 'duplicate charge: check the payments before refunding anything',
    })
    expect(outcomes[1].reply?.text).toContain('if a refund is made, your note is voided')
    expect(outcomes[1].reply?.text).not.toMatch(
      /will be refunded|refund (is|has been) (issued|approved)/i
    )
  })

  it('answers with the refund status and queues nothing when the order is already refunded or started', async () => {
    for (const id of ['re_123', 'pending_sub']) {
      const [outcome] = await converse(
        'refund',
        [{ body: 'Where is my refund?', details: { refundReason: 'no_longer_needed' } }],
        { rows: { email: [submission({ status: 'DENIED', stripeRefundId: id })] } }
      )
      expect(outcome.reply?.templateId).toBe('refund_already_started')
      expect(outcome.queue).toBeNull()
      expect(outcome.toJason).toBeNull()
    }
  })

  it('uses the refund-reason judge unless the request is denied or answering our question', async () => {
    const [below] = await converse(
      'refund',
      [{ body: 'I want a refund.', details: { refundReason: 'no_longer_needed' } }],
      { statesRefundReason: 0.49 }
    )
    asks(below, 'ask_refund_reason')

    const [atThreshold] = await converse(
      'refund',
      [{ body: 'I was charged twice.', details: { refundReason: 'duplicate_charge' } }],
      { statesRefundReason: 0.5 }
    )
    expect(queued(atThreshold, 'queued_refund_duplicate')?.kind).toBe('REVIEW')

    const [denied] = await converse(
      'refund',
      [{ body: 'Denied, money back.', details: { refundReason: 'denied_wants_money_back' } }],
      { rows: { email: [submission({ status: 'DENIED' })] }, statesRefundReason: 0.1 }
    )
    expect(queued(denied, 'queued_refund')?.proposed).toEqual({
      reason: 'denied_wants_money_back',
      details: null,
    })

    const [notDenied] = await converse(
      'refund',
      [{ body: 'Money back.', details: { refundReason: 'denied_wants_money_back' } }],
      { statesRefundReason: 0.1 }
    )
    asks(notDenied, 'ask_refund_reason')

    const afterAsk = await converse(
      'refund',
      [
        { body: 'I want a refund.' },
        { body: 'Went back to work early.', details: { refundReason: 'no_longer_needed' } },
      ],
      { statesRefundReason: 0.1 }
    )
    asks(afterAsk[0], 'ask_refund_reason')
    expect(queued(afterAsk[1], 'queued_refund')?.kind).toBe('REFUND')
  })
})

describe('maybe_reply', () => {
  const maybe = submission({
    status: 'MAYBE',
    maybeReason: 'MORE_INFO_NEEDED',
    maybeEmailSentAt: new Date(0),
  })

  it('repeats the question until answered, then queues MAYBE_REPLY with the summary', async () => {
    const outcomes = await converse(
      'maybe_reply',
      [
        { body: 'Hi, got your email.', empty: 0.9 },
        {
          body: 'Fever since Monday.',
          details: { maybeAnswerSummary: 'Fever since Monday, 101F.' },
        },
      ],
      { rows: { email: [maybe] } }
    )
    asks(outcomes[0], 'maybe_repeat')
    expect(queued(outcomes[1], 'queued_maybe_reply')).toEqual({
      kind: 'MAYBE_REPLY',
      submissionId: SUBMISSION_ID,
      proposed: { summary: 'Fever since Monday, 101F.' },
      summary: 'Fever since Monday, 101F.',
      reason: "patient answered the doctor's question",
    })
  })

  it("queues the patient's own words when they reply to the repeated question with no summary", async () => {
    const outcomes = await converse(
      'maybe_reply',
      [{ body: 'Hi, got your email.', empty: 0.9 }, { body: 'One note, for work.' }],
      { rows: { email: [maybe] } }
    )
    asks(outcomes[0], 'maybe_repeat')
    expect(queued(outcomes[1], 'queued_maybe_reply')).toMatchObject({
      kind: 'MAYBE_REPLY',
      summary: 'Patient replied: One note, for work.',
    })
  })

  it.each([
    'My employer reimburses me for the visit, and the fever started Monday.',
    'I do not want a refund. The fever started Monday.',
    'I know it is non-refundable. The fever started Monday.',
  ])('passes an answer that only mentions money on to the doctor: %s', async (body) => {
    const [outcome] = await converse(
      'maybe_reply',
      [{ body, details: { maybeAnswerSummary: 'Fever since Monday.' } }],
      { rows: { email: [maybe] } }
    )
    expect(queued(outcome, 'queued_maybe_reply')?.kind).toBe('MAYBE_REPLY')
  })

  it("queues a refund asked in reply to the doctor's question as a REFUND for Jason", async () => {
    const [outcome] = await converse(
      'maybe_reply',
      [
        {
          body: 'I do not want to answer that, please just refund me.',
          details: { maybeAnswerSummary: 'Patient declines to answer.' },
        },
      ],
      { rows: { email: [maybe] } }
    )
    expect(queued(outcome, 'queued_refund')).toMatchObject({
      kind: 'REFUND',
      submissionId: SUBMISSION_ID,
      reason: 'patient asked for a refund',
    })
  })

  it('hands an answer on a request that is not in MAYBE to Jason', async () => {
    const [outcome] = await converse('maybe_reply', [
      { body: 'Here is my answer.', details: { maybeAnswerSummary: 'Cough.' } },
    ])
    expect(outcome.toJason).toEqual({ reason: 'maybe_reply on a APPROVED submission' })
  })
})

describe('several orders under the sender', () => {
  const OLD_ID = 'deadbeef-0000-4000-8000-000000000002'
  const old = submission({
    id: OLD_ID,
    firstDayOff: new Date('2026-10-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-10-02T00:00:00.000Z'),
    createdAt: instantOf(at('2026-10-01T15:00:00.000Z')),
  })

  it('queues an answer to the doctor on the only MAYBE order, without asking which', async () => {
    const maybe = submission({
      status: 'MAYBE',
      maybeReason: 'MORE_INFO_NEEDED',
      maybeEmailSentAt: new Date(0),
    })
    const [outcome] = await converse(
      'maybe_reply',
      [{ body: 'December 1', details: { maybeAnswerSummary: 'Wants the note from December 1.' } }],
      { rows: { email: [maybe, old] } }
    )
    expect(queued(outcome, 'queued_maybe_reply')).toMatchObject({ kind: 'MAYBE_REPLY' })
  })

  it('queues a refund on the newest order when it was bought within 72 hours', async () => {
    const recent = submission({ createdAt: instantOf(at('2026-12-07T14:40:00.000Z')) })
    const [outcome] = await converse(
      'refund',
      [
        {
          body: 'I no longer need it, refund please.',
          details: { refundReason: 'no_longer_needed' },
        },
      ],
      { rows: { email: [recent, old] } }
    )
    expect(queued(outcome, 'queued_refund')).toMatchObject({ kind: 'REFUND' })
  })

  it('queues an extension on the older order whose last day the new date follows', async () => {
    const details = {
      extensionReason: 'still sick',
      symptomsContinue: true,
      dayToChange: 'last' as const,
      lastDay: day('2026-12-04'),
    }
    const [outcome] = await converse(
      'extension',
      [{ body: 'Still sick, please extend it to December 4.', details }],
      { rows: { email: [submission(), old] } }
    )
    expect(queued(outcome, 'queued_extension')).toMatchObject({ kind: 'EXTENSION' })
  })

  it('still asks which order when nothing singles one out', async () => {
    const [outcome] = await converse('refund', [{ body: 'Refund please.' }], {
      rows: { email: [submission(), old] },
    })
    asks(outcome, 'ask_which_submission')
  })
})

describe('employer_declined', () => {
  it('takes an employer asking for the condition down the diagnosis path without asking why', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: 'My employer rejected the note because it has to state my condition.',
        details: { employerNextStep: 'other_change', requestedChange: 'Add the condition' },
      },
    ])
    asks(outcome, 'diagnosis_privacy')
  })

  it('reads dates that repeat the note as no date change when the job wants the condition', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: "My job denied the note because it didn't state the reason/condition for my absence.",
        details: {
          employerNextStep: 'change_dates',
          firstDay: day('2026-12-01'),
          lastDay: day('2026-12-03'),
        },
      },
    ])
    asks(outcome, 'diagnosis_privacy')
  })

  it('ignores an extracted refund step when the patient never asked for a refund', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: "My job denied the note because it didn't state the condition. Please add it.",
        details: { employerNextStep: 'refund', refundReason: 'denied_wants_money_back' },
      },
    ])
    asks(outcome, 'diagnosis_privacy')
  })

  it('reads an extracted diagnosis step as another change when no condition was named', async () => {
    const outcomes = await converse('employer_declined', [
      { body: 'My school did not accept my note.' },
      {
        body: 'They want it to say I cannot do gym class.',
        details: { employerNextStep: 'add_diagnosis', requestedChange: 'No gym class' },
      },
    ])
    expect(queued(outcomes[1], 'queued_review')?.kind).toBe('REVIEW')
  })

  it('asks the school, not the employer, when the note is for school', async () => {
    const [outcome] = await converse(
      'employer_declined',
      [{ body: 'My school did not accept the note.' }],
      { rows: { email: [submission({ notePurpose: 'school' })] } }
    )
    asks(outcome, 'school_feedback')
  })

  it('takes new dates after the privacy question when the patient now asks for dates', async () => {
    const outcomes = await converse('employer_declined', [
      {
        body: 'My employer wants my condition on the note.',
        details: { employerNextStep: 'other_change' },
      },
      {
        body: 'Actually no diagnosis, they need December 2 to 4.',
        details: {
          employerNextStep: 'change_dates',
          firstDay: day('2026-12-02'),
          lastDay: day('2026-12-04'),
        },
      },
    ])
    asks(outcomes[0], 'diagnosis_privacy')
    expect(queued(outcomes[1], 'queued_dates')?.kind).toBe('DATES')
  })

  it('keeps an employer diagnosis request on the diagnosis path after the privacy question', async () => {
    const outcomes = await converse('employer_declined', [
      {
        body: 'My employer wants the diagnosis on the note.',
        details: { employerNextStep: 'add_diagnosis' },
      },
      {
        body: 'Yes, I authorize adding it. It was the flu.',
        details: {
          diagnosis: 'Influenza',
          diagnosisAuthorized: true,
          authorizationQuote: 'Yes, I authorize adding it.',
        },
      },
    ])
    asks(outcomes[0], 'diagnosis_privacy')
    expect(queued(outcomes[1], 'queued_diagnosis')?.kind).toBe('DIAGNOSIS')
  })

  it('does not ask for feedback when the patient already says which dates they need', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: 'Work rejected it, they need December 2 to 4.',
        details: { firstDay: day('2026-12-02'), lastDay: day('2026-12-04') },
      },
    ])
    expect(queued(outcome, 'queued_dates')?.kind).toBe('DATES')
  })

  it('asks for feedback first, then queues DATES for a date change', async () => {
    const dates = { firstDay: day('2026-12-02'), lastDay: day('2026-12-04') }
    const outcomes = await converse('employer_declined', [
      { body: 'My employer did not accept the note.' },
      { body: 'They said nothing useful.' },
      {
        body: 'They need it to cover Dec 2 to 4.',
        details: {
          employerFeedback: 'dates did not match the shift',
          employerNextStep: 'change_dates',
          ...dates,
        },
      },
    ])
    asks(outcomes[0], 'employer_feedback')
    asks(outcomes[1], 'ask_employer_change')
    expect(queued(outcomes[2], 'queued_dates')).toMatchObject({
      kind: 'DATES',
      proposed: {
        firstDay: '2026-12-02',
        lastDay: '2026-12-04',
        employerFeedback: 'dates did not match the shift',
      },
    })
  })

  it('reads both new dates after the feedback question as a date change', async () => {
    const outcomes = await converse('employer_declined', [
      { body: 'Work rejected my note.' },
      {
        body: 'They said it must cover Dec 6 to 7.',
        details: { firstDay: day('2026-12-06'), lastDay: day('2026-12-07') },
      },
    ])
    expect(queued(outcomes[1], 'queued_dates')?.kind).toBe('DATES')
  })

  it('queues another change as REVIEW', async () => {
    const outcomes = await converse('employer_declined', [
      { body: 'School rejected it.' },
      {
        body: 'They want the note on letterhead.',
        details: { employerNextStep: 'other_change', requestedChange: 'note on letterhead' },
      },
    ])
    expect(queued(outcomes[1], 'queued_review')).toMatchObject({
      kind: 'REVIEW',
      proposed: { employerFeedback: null, requestedChange: 'note on letterhead' },
    })
  })

  it('reads a requested change after the feedback question as another change', async () => {
    const outcomes = await converse('employer_declined', [
      { body: 'School rejected it.' },
      {
        body: 'They want it to say I cannot do gym class.',
        details: { requestedChange: 'say the patient cannot do gym class' },
      },
    ])
    expect(queued(outcomes[1], 'queued_review')).toMatchObject({
      kind: 'REVIEW',
      proposed: { requestedChange: 'say the patient cannot do gym class' },
    })
  })

  it('asks what the employer said, then confirms the void, then queues the refund for the doctor', async () => {
    const outcomes = await converse('employer_declined', [
      { body: 'Work did not accept it.' },
      { body: 'I just want my money back.', details: { employerNextStep: 'refund' } },
      { body: 'Yes, please go ahead.', details: { employerNextStep: 'refund' } },
    ])
    expect(outcomes[0].reply?.templateId).toBe('employer_feedback')
    asks(outcomes[1], 'refund_confirm_void')
    expect(queued(outcomes[2], 'queued_refund')).toMatchObject({
      kind: 'REFUND',
      proposed: { reason: 'not_accepted' },
      summary: 'Refund request: their employer or school did not accept the note',
    })
  })

  it('hands a reply that does not confirm the void to Jason instead of queueing the refund', async () => {
    const outcomes = await converse('employer_declined', [
      {
        body: 'Work did not accept it. I just want my money back.',
        details: { employerNextStep: 'refund', employerFeedback: 'no reason given' },
      },
      {
        body: "No, I'll keep the note then.",
        details: { employerNextStep: 'refund', employerFeedback: 'no reason given' },
      },
    ])
    asks(outcomes[0], 'refund_confirm_void')
    expect(outcomes[1].toJason).toEqual({ reason: 'refund not confirmed' })
    expect(outcomes[1].queue?.kind).toBe('REVIEW')
  })

  it('asks what they said when the patient wants a refund without saying why the note was refused', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: 'My job did not accept the note. I need a refund.',
        details: { employerNextStep: 'refund' },
      },
    ])
    asks(outcome, 'employer_feedback')
    expect(outcome.reply?.text).toContain(
      'We are sorry to hear that. Did they provide feedback explaining why? Or do they need additional information? We can certainly issue a refund, but we also want to assist you in getting your note approved, if possible.'
    )
  })

  it('confirms the void straight away when the patient says why the note was refused', async () => {
    const [outcome] = await converse('employer_declined', [
      {
        body: 'My job did not accept the note because they need a note from a local clinic. I want a refund.',
        details: {
          employerNextStep: 'refund',
          employerFeedback: 'they need a note from a local clinic',
        },
      },
    ])
    asks(outcome, 'refund_confirm_void')
    expect(outcome.reply?.text).toContain(
      'We are sorry to hear that. Please note that if we issue your refund this will void the note as well and we will not be able to verify it with your employer or school. Please confirm if you would still like to proceed.'
    )
  })
})

describe('form', () => {
  it('asks for the form as a PDF, then queues FORM once a PDF is attached', async () => {
    const outcomes = await converse('form', [
      { body: 'Can the doctor fill my Amazon form?', details: { formType: 'Amazon form' } },
      {
        body: 'Here is a photo.',
        details: { formType: 'Amazon form' },
        attachments: [{ id: 'att_0', filename: 'form.jpg', contentType: 'image/jpeg' }],
      },
      { body: 'Attached.', details: { formType: 'Amazon form' }, attachments: [PDF] },
    ])
    asks(outcomes[0], 'ask_form_pdf')
    expect(queued(outcomes[1], 'queued_review')?.kind).toBe('REVIEW')
    expect(queued(outcomes[2], 'queued_form')).toEqual({
      kind: 'FORM',
      submissionId: SUBMISSION_ID,
      proposed: { attachmentId: 'att_1', filename: 'amazon-form.pdf', formType: 'Amazon form' },
      summary: 'Complete a form: Amazon form',
      reason: 'patient sent a form for the doctor',
    })
  })
})

describe('under_18', () => {
  it('asks a sender it cannot match for a reference, then queues REVIEW with the details', async () => {
    const outcomes = await converse(
      'under_18',
      [
        { body: 'The note is for my son, he is 15.' },
        {
          body: 'Reference #C0FFEE00. He is 15.',
          identity: { reference: 'C0FFEE00' },
          details: { details: 'patient is 15; parent writing' },
        },
      ],
      { rows: { reference: [submission()] } }
    )
    asks(outcomes[0], 'ask_reference')
    expect(queued(outcomes[1], 'queued_review')).toEqual({
      kind: 'REVIEW',
      submissionId: SUBMISSION_ID,
      proposed: { details: 'patient is 15; parent writing' },
      summary: 'under_18: patient is under 18',
      reason: 'patient is under 18',
    })
  })
})

describe('diagnosis consent', () => {
  const early = {
    diagnosis: 'strep throat',
    diagnosisAuthorized: true,
    authorizationQuote: 'I authorize it',
  }

  it('counts a bare "ok" that directly answers the HIPAA message', async () => {
    const outcomes = await converse('diagnosis_change', [
      { body: 'Add strep, I authorize it.', details: early },
      { body: 'ok', details: { diagnosis: 'strep throat' } },
    ])
    asks(outcomes[0], 'diagnosis_privacy')
    expect(queued(outcomes[1], 'queued_diagnosis')?.proposed).toEqual({
      diagnosis: 'strep throat',
      authorization: { quote: 'ok', sentAt: NOW },
    })
  })

  it('never counts an authorization written before the HIPAA message', async () => {
    const outcomes = await converse('diagnosis_change', [
      { body: 'Add strep, I authorize it.', details: early },
      { body: 'Thanks for the info.', details: early },
    ])
    asks(outcomes[0], 'diagnosis_privacy')
    expect(queued(outcomes[1], 'queued_review')?.kind).toBe('REVIEW')
  })

  it('counts a bare "ok" only as the next patient message after the HIPAA message', async () => {
    const hipaa = renderTemplate('diagnosis_privacy').text
    const email: InboundEmail = {
      gmailMessageId: 'm',
      threadId: 't',
      from: SENDER,
      subject: 'Re: diagnosis',
      bodyText: 'ok',
      receivedAt: NOW,
      lastSystemEmail: null,
      history: [
        { from: 'patient', text: 'Subject: diagnosis\n\nAdd strep', sentAt: NOW },
        { from: 'us', text: hipaa, sentAt: NOW },
        { from: 'patient', text: 'Subject: Re: diagnosis\n\nWhat does that mean?', sentAt: NOW },
      ],
    }
    const outcome = await processEmail(
      email,
      deps('diagnosis_change', { body: 'ok', details: { ...early, authorizationQuote: 'ok' } }, {}),
      { mode: 'dry-run', gate: GATE }
    )
    expect(queued(outcome, 'queued_review')?.kind).toBe('REVIEW')
  })
})

describe('requests already on the case', () => {
  const refundGiven = { refundReason: 'no_longer_needed' as const, refundDetails: 'back at work' }

  it('returns the status of an existing request with matching values instead of creating a duplicate', async () => {
    for (const [status, templateId] of [
      ['APPROVED', 'request_approved'],
      ['PENDING', 'request_pending'],
      ['NEEDS_INFO', 'info_received'],
      ['DECLINED', 'request_declined'],
    ] as const) {
      const [outcome] = await converse(
        'refund',
        [
          {
            body: 'Any update?',
            details: { ...refundGiven, refundDetails: 'Went back to work.' },
          },
        ],
        {
          requests: [
            {
              kind: 'REFUND',
              proposed: { reason: 'no_longer_needed', details: 'back at work' },
              status,
            },
          ],
        }
      )
      expect(outcome.queue).toBeNull()
      expect(outcome.toJason).toBeNull()
      expect(outcome.reply?.templateId).toBe(templateId)
    }
  })

  it('answers a follow-up that gives no details with the status of the latest request of its kind', async () => {
    const [outcome] = await converse('extension', [{ body: 'Any update on extending my note?' }], {
      requests: [
        { kind: 'EXTENSION', proposed: {}, status: 'PENDING' },
        { kind: 'EXTENSION', proposed: {}, status: 'APPROVED' },
      ],
    })
    expect(outcome.reply?.templateId).toBe('request_approved')
    expect(outcome.queue).toBeNull()
  })

  it('answers a follow-up whose details would only lead to a question with the latest status', async () => {
    const [outcome] = await converse(
      'extension',
      [
        {
          body: 'Any update on extending my note?',
          details: { extensionReason: 'flu', symptomsContinue: true },
        },
      ],
      { requests: [{ kind: 'EXTENSION', proposed: {}, status: 'DECLINED' }] }
    )
    expect(outcome.reply?.templateId).toBe('request_declined')
  })

  it('hands a follow-up that crossed the doctor question to Jason, never a status reply', async () => {
    const asked = renderTemplate('decision_needs_info', { question: 'Which days?' })
    const later = '2026-12-07T15:01:00.000Z'
    const email: InboundEmail = {
      gmailMessageId: 'msg_crossed',
      threadId: 'thread_1',
      from: `Sam Sample <${SENDER}>`,
      subject: 'About my note',
      bodyText: 'Any update on extending my note?',
      receivedAt: NOW,
      lastSystemEmail: 'approval',
      history: [{ from: 'us', text: asked.text, sentAt: later, templateId: asked.templateId }],
      requests: [{ kind: 'EXTENSION', proposed: {}, status: 'NEEDS_INFO' }],
    }
    const outcome = await processEmail(email, deps('extension', { body: email.bodyText }, {}), {
      mode: 'dry-run',
      gate: GATE,
    })
    expect(outcome.reply).toBeNull()
    expect(outcome.toJason).toEqual({ reason: DOCTOR_WAITS_REASON })
  })

  it('queues a new request when the values differ', async () => {
    const [outcome] = await converse(
      'refund',
      [{ body: 'Also I no longer need it.', details: { refundReason: 'no_longer_needed' } }],
      {
        requests: [
          {
            kind: 'REFUND',
            proposed: { reason: 'duplicate_charge', details: null },
            status: 'APPROVED',
          },
        ],
      }
    )
    expect(queued(outcome, 'queued_refund')?.proposed).toEqual({
      reason: 'no_longer_needed',
      details: null,
    })
  })

  it('queues new dates even when an earlier DATES request was approved', async () => {
    const [same, other] = await Promise.all(
      [day('2026-12-06'), day('2026-12-09')].map(async (lastDay) => {
        const [outcome] = await converse(
          'dates_wrong',
          [{ body: 'Dates', details: { firstDay: day('2026-12-04'), lastDay } }],
          {
            requests: [
              {
                kind: 'DATES',
                proposed: { firstDay: '2026-12-04', lastDay: '2026-12-06' },
                status: 'APPROVED',
              },
            ],
          }
        )
        return outcome
      })
    )
    expect(same.reply?.templateId).toBe('request_approved')
    expect(queued(other, 'queued_dates')?.proposed).toEqual({
      firstDay: '2026-12-04',
      lastDay: '2026-12-09',
    })
  })
})

describe("the note's current dates", () => {
  it('hands off instead of asking when the patient gives the dates already on the note', async () => {
    const [outcome] = await converse('dates_wrong', [
      {
        body: 'Dec 1 to Dec 3',
        details: { firstDay: day('2026-12-01'), lastDay: day('2026-12-03') },
      },
    ])
    expect(queued(outcome, 'queued_review')?.reason).toBe(
      'patient gave the dates the note already has'
    )
  })

  it('asks for the new end date when an extension gives the current last day', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Extend to Dec 3',
        details: {
          extensionReason: 'flu',
          symptomsContinue: true,
          dayToChange: 'last',
          lastDay: day('2026-12-03'),
        },
      },
    ])
    asks(outcome, 'ask_extension_dates')
    expect(outcome.reply?.slots).toEqual({ which: 'end' })
  })

  it('asks which day changes when both new dates differ and no day is named', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Dec 2 to Dec 5',
        details: {
          extensionReason: 'flu',
          symptomsContinue: true,
          firstDay: day('2026-12-02'),
          lastDay: day('2026-12-05'),
        },
      },
    ])
    asks(outcome, 'ask_extension_day')
  })

  it('reads an unchanged first day plus a later last day as a last-day change', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Dec 1 to Dec 5',
        details: {
          extensionReason: 'flu',
          symptomsContinue: true,
          firstDay: day('2026-12-01'),
          lastDay: day('2026-12-05'),
        },
      },
    ])
    expect(queued(outcome, 'queued_extension')?.proposed).toMatchObject({
      dayToChange: 'last',
      lastDay: '2026-12-05',
    })
  })

  it('asks again for an extension end date before the note starts', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Until Nov 28',
        details: {
          extensionReason: 'flu',
          symptomsContinue: true,
          dayToChange: 'last',
          lastDay: day('2026-11-28'),
        },
      },
    ])
    expect(outcome.reply?.slots).toEqual({ which: 'end' })
  })
})

describe('every queue tag', () => {
  it('hands an unverified sender to Jason without a reply for every queue tag', async () => {
    const elsewhere = submission({ email: 'someone.else@example.com' })
    for (const tag of QUEUE_TAGS) {
      const [outcome] = await converse(
        tag,
        [{ body: 'Reference #C0FFEE00', identity: { reference: 'C0FFEE00' } }],
        { rows: { reference: [elsewhere] } }
      )
      expect(outcome.toJason, tag).toEqual({ reason: 'unverified sender' })
      expect(outcome.reply, tag).toBeNull()
      expect(outcome.queue, tag).toMatchObject({ kind: 'REVIEW', submissionId: null })
    }
  })

  it('reports both extractions in the outcome for every queue tag', async () => {
    for (const tag of QUEUE_TAGS) {
      const [outcome] = await converse(tag, [
        { body: 'Hello', identity: { firstName: 'Sam' }, details: { details: 'note' } },
      ])
      expect(outcome.extracted, tag).toMatchObject({ firstName: 'Sam', details: 'note' })
    }
  })
})

describe('asking', () => {
  it('hands the case to Jason as REVIEW instead of asking the same question twice', async () => {
    const outcomes = await converse(
      'refund',
      [
        { body: 'Refund.', details: { refundDetails: 'unhappy' } },
        { body: 'Refund!', details: { refundDetails: 'unhappy' } },
      ],
      { statesRefundReason: 0.1 }
    )
    asks(outcomes[0], 'ask_refund_reason')
    expect(queued(outcomes[1], 'queued_review')).toMatchObject({
      kind: 'REVIEW',
      proposed: { refundDetails: 'unhappy' },
      reason: 'already asked ask_refund_reason and the answer is still missing',
    })
  })

  it('queues the refund without asking when the thread already says why', async () => {
    const [stated] = await converse('refund', [{ body: 'My boss rejected it, refund please.' }])
    expect(queued(stated, 'queued_refund')?.proposed).toEqual({ reason: 'other', details: null })

    const maybe = { rows: { email: [submission({ status: 'MAYBE' })] }, statesRefundReason: 0.1 }
    const [offered] = await converse('refund', [{ body: 'Just refund me.' }], maybe)
    expect(queued(offered, 'queued_refund')?.proposed).toMatchObject({ reason: 'other' })

    const denied = { rows: { email: [submission({ status: 'DENIED' })] }, statesRefundReason: 0.1 }
    const [afterDenial] = await converse('refund', [{ body: 'Refund.' }], denied)
    expect(queued(afterDenial, 'queued_refund')?.proposed).toMatchObject({
      reason: 'denied_wants_money_back',
    })
  })

  it('queues the refund without asking when a team member already wrote in the thread', async () => {
    const email: InboundEmail = {
      gmailMessageId: 'm',
      threadId: 't',
      from: SENDER,
      subject: 'Re: your note',
      bodyText: 'Yes, refund please.',
      receivedAt: NOW,
      lastSystemEmail: null,
      history: [{ from: 'team', text: 'We can refund you if you prefer.', sentAt: NOW }],
    }
    const world = { statesRefundReason: 0.1 }
    const outcome = await processEmail(email, deps('refund', { body: email.bodyText }, world), {
      mode: 'dry-run',
      gate: GATE,
    })
    expect(outcome.queue).toMatchObject({ kind: 'REFUND', proposed: { reason: 'other' } })
  })

  it('reads the dates given over a wrong day-to-change on an extension', async () => {
    const [outcome] = await converse('extension', [
      {
        body: 'Please extend to Dec 5, still sick.',
        details: {
          extensionReason: 'flu',
          symptomsContinue: true,
          dayToChange: 'first',
          firstDay: day('2026-12-01'),
          lastDay: day('2026-12-05'),
        },
      },
    ])
    expect(queued(outcome, 'queued_extension')?.proposed).toMatchObject({
      dayToChange: 'last',
      lastDay: '2026-12-05',
    })
  })

  it('passes the whole thread to the request extraction', async () => {
    const history: HistoryMessage[] = [{ from: 'us', text: 'earlier reply', sentAt: NOW }]
    const fake = deps('refund', { body: 'x' }, {})
    await processEmail(
      {
        gmailMessageId: 'm',
        threadId: 't',
        from: SENDER,
        subject: 's',
        bodyText: 'x',
        receivedAt: NOW,
        lastSystemEmail: null,
        history,
      },
      fake,
      { mode: 'dry-run', gate: GATE }
    )
    expect(fake.extractRequest.mock.calls[0][0].history).toEqual(history)
  })
})
