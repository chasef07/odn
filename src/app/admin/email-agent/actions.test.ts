import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reissueFakes } from '@/lib/email-agent/__tests__/reissue-fakes'
import { instantOf } from '@/lib/dates'
import { INTENT_TAGS, type IntentTag } from '@/lib/email-agent/classify'
import { NO_DETAILS } from '@/lib/email-agent/extract-request'
import type { WorkflowDeps } from '@/lib/email-agent/pipeline'
import { runEmailAgentPlayground, type PlaygroundInput } from './actions'

const SENDER = 'pat.example@example.com'
const SUBMISSION_ID = '914645e0-0000-4000-8000-000000000001'

const { mockGetSession, deps } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  deps: {} as { current: WorkflowDeps },
}))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mockGetSession } } }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirected')
  }),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('@/lib/email-agent/pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-agent/pipeline')>()),
  liveDeps: () => deps.current,
}))

function noteStatusProbabilities(): Record<IntentTag, number> {
  const rest = 0.05 / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(INTENT_TAGS.map((tag) => [tag, rest])) as Record<
    IntentTag,
    number
  >
  probabilities.note_status = 0.95
  return probabilities
}

function approvedSubmissionDeps() {
  return {
    checkSafety: vi.fn(async () => ({
      emergency: 0.01,
      model: 'telnyx/decision-flash' as const,
    })),
    classifyIntent: vi.fn(async () => ({
      tag: 'note_status' as const,
      probabilities: noteStatusProbabilities(),
      model: 'telnyx/decision-flash' as const,
    })),
    extractRequest: vi.fn(async () => NO_DETAILS),
    extract: vi.fn(async () => ({
      reference: '914645E0',
      firstName: null,
      lastName: null,
      dateOfBirth: null,
    })),
    extractReplyDetails: vi.fn(async () => ({ firstDay: null, followUp: null })),
    selectFaqEntries: vi.fn(async () => []),
    findSubmissions: vi.fn(async () => [
      {
        id: SUBMISSION_ID,
        email: SENDER,
        status: 'APPROVED' as const,
        maybeReason: null,
        maybeApprovedDays: null,
        maybeEmailSentAt: null,
        firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
        lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
        denialReason: null,
        createdAt: instantOf(new Date(0)),
      },
    ]),
    getActiveVerification: vi.fn(async () => ({
      id: 'ver_1',
      medicalRecordNumber: 'TESTMRN1',
      verificationSlug: 'v_test',
      issueDate: new Date(0),
    })),
    resendNote: vi.fn(async (input: { submissionId: string; verificationId: string }) => input),
    now: vi.fn(() => instantOf(new Date(0))),
    ...reissueFakes(),
  } satisfies WorkflowDeps
}

const INPUT: PlaygroundInput = {
  from: `Pat Example <${SENDER}>`,
  subject: 'Where is my note? #914645E0',
  bodyText: 'Hi, I paid yesterday and have not received my note.',
  lastSystemEmail: 'approval',
  mode: 'dry-run',
}

describe('runEmailAgentPlayground', () => {
  let fake: ReturnType<typeof approvedSubmissionDeps>

  beforeEach(() => {
    vi.unstubAllEnvs()
    fake = approvedSubmissionDeps()
    deps.current = fake
    mockGetSession.mockResolvedValue({
      user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
    })
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', 'true')
  })

  it('refuses when EMAIL_AGENT_PLAYGROUND is off', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', '')
    const run = await runEmailAgentPlayground(INPUT)
    expect(run).toEqual({ ok: false, error: 'The email agent playground is switched off' })
    expect(fake.checkSafety).not.toHaveBeenCalled()
  })

  it('refuses a non-admin before anything runs', async () => {
    mockGetSession.mockResolvedValue(null)
    await expect(runEmailAgentPlayground(INPUT)).rejects.toThrow('redirected')
    expect(fake.checkSafety).not.toHaveBeenCalled()
  })

  it('refuses live mode without EMAIL_AGENT_PLAYGROUND_LIVE', async () => {
    const run = await runEmailAgentPlayground({ ...INPUT, mode: 'live' })
    expect(run).toEqual({ ok: false, error: 'Live mode needs EMAIL_AGENT_PLAYGROUND_LIVE=true' })
    expect(fake.checkSafety).not.toHaveBeenCalled()
    expect(fake.resendNote).not.toHaveBeenCalled()
  })

  it('runs the workflow in dry-run without calling resendNote', async () => {
    const run = await runEmailAgentPlayground(INPUT)
    if (!run.ok) throw new Error(run.error)
    expect(fake.resendNote).not.toHaveBeenCalled()
    expect(run.mode).toBe('dry-run')
    expect(run.outcome.actions).toEqual([
      {
        name: 'resendNote',
        input: { submissionId: SUBMISSION_ID, verificationId: 'ver_1' },
        executed: false,
      },
    ])
    expect(run.outcome.reply?.templateId).toBe('note_resent')
    expect(run.calls.map((call) => call.name)).toEqual(['checkSafety', 'classifyIntent', 'extract'])
  })

  it('calls resendNote in live mode when EMAIL_AGENT_PLAYGROUND_LIVE is on', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND_LIVE', 'true')
    const run = await runEmailAgentPlayground({ ...INPUT, mode: 'live' })
    if (!run.ok) throw new Error(run.error)
    expect(fake.resendNote).toHaveBeenCalledWith({
      submissionId: SUBMISSION_ID,
      verificationId: 'ver_1',
    })
    expect(run.outcome.actions[0].executed).toBe(true)
  })

  it('returns a model failure as an error instead of throwing', async () => {
    fake.checkSafety.mockRejectedValue(new Error('Decision model returned 500: boom'))
    const run = await runEmailAgentPlayground(INPUT)
    expect(run).toEqual({ ok: false, error: 'Decision model returned 500: boom' })
  })
})
