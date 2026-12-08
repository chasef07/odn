import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  runPlaygroundConversation,
  seedPlaygroundTestPatients,
  sendPlaygroundMessage,
  type PlaygroundMessageInput,
} from './actions'

const { mockGetSession, mocks } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mocks: {
    runPlaygroundTurn: vi.fn(),
    seedPlaygroundPatients: vi.fn(),
    runConversation: vi.fn(),
  },
}))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mockGetSession } } }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirected')
  }),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('@/lib/email-agent/playground/turn', () => ({
  runPlaygroundTurn: mocks.runPlaygroundTurn,
}))
vi.mock('@/lib/email-agent/playground/patients', () => ({
  seedPlaygroundPatients: mocks.seedPlaygroundPatients,
}))
vi.mock('@/lib/email-agent/playground/run-conversation', () => ({
  runConversation: mocks.runConversation,
}))

const INPUT: PlaygroundMessageInput = {
  caseId: null,
  from: 'Pat Example <pat.example@example.com>',
  subject: 'Where is my note?',
  bodyText: 'Hi, I paid yesterday and have not received my note.',
  lastSystemEmail: 'approval',
  mode: 'dry-run',
}
const SCENARIO = 'note-status-approved-resend-twice'
const OFF = { ok: false, error: 'The email agent playground is switched off' }
const NOT_LIVE = { ok: false, error: 'Live mode needs EMAIL_AGENT_PLAYGROUND_LIVE=true' }

function nothingRan() {
  expect(mocks.runPlaygroundTurn).not.toHaveBeenCalled()
  expect(mocks.seedPlaygroundPatients).not.toHaveBeenCalled()
  expect(mocks.runConversation).not.toHaveBeenCalled()
}

describe('email agent playground actions', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    mockGetSession.mockResolvedValue({
      user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
    })
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', 'true')
    mocks.runPlaygroundTurn.mockResolvedValue({ ok: true })
    mocks.seedPlaygroundPatients.mockResolvedValue([])
    mocks.runConversation.mockResolvedValue({ id: SCENARIO, pass: true })
  })

  it('refuses every action when EMAIL_AGENT_PLAYGROUND is off, even with live on', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', '')
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND_LIVE', 'true')
    expect(await sendPlaygroundMessage(INPUT)).toEqual(OFF)
    expect(await seedPlaygroundTestPatients()).toEqual(OFF)
    expect(await runPlaygroundConversation(SCENARIO)).toEqual(OFF)
    nothingRan()
  })

  it('refuses a non-admin before anything runs', async () => {
    mockGetSession.mockResolvedValue(null)
    await expect(sendPlaygroundMessage(INPUT)).rejects.toThrow('redirected')
    await expect(seedPlaygroundTestPatients()).rejects.toThrow('redirected')
    await expect(runPlaygroundConversation(SCENARIO)).rejects.toThrow('redirected')
    nothingRan()
  })

  it('refuses live mode, seeding and scenarios without EMAIL_AGENT_PLAYGROUND_LIVE', async () => {
    expect(await sendPlaygroundMessage({ ...INPUT, mode: 'live' })).toEqual(NOT_LIVE)
    expect(await seedPlaygroundTestPatients()).toEqual(NOT_LIVE)
    expect(await runPlaygroundConversation(SCENARIO)).toEqual(NOT_LIVE)
    nothingRan()
  })

  it('runs a dry-run turn on the given case', async () => {
    const caseId = '914645e0-0000-4000-8000-000000000001'
    await sendPlaygroundMessage({ ...INPUT, caseId })
    expect(mocks.runPlaygroundTurn).toHaveBeenCalledWith(
      caseId,
      {
        from: INPUT.from,
        subject: INPUT.subject,
        bodyText: INPUT.bodyText,
        lastSystemEmail: 'approval',
      },
      { mode: 'dry-run' }
    )
  })

  it('runs live turns, seeding and scenarios when live is on', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND_LIVE', 'true')
    await sendPlaygroundMessage({ ...INPUT, mode: 'live' })
    expect(mocks.runPlaygroundTurn).toHaveBeenCalledWith(null, expect.anything(), {
      mode: 'live',
    })
    expect(await seedPlaygroundTestPatients()).toEqual({ ok: true, patients: [] })
    expect(mocks.seedPlaygroundPatients).toHaveBeenCalledWith('doctor_123')
    expect(await runPlaygroundConversation(SCENARIO)).toEqual({
      ok: true,
      run: { id: SCENARIO, pass: true },
    })
    expect(mocks.runConversation).toHaveBeenCalledWith(expect.objectContaining({ id: SCENARIO }), {
      adminId: 'doctor_123',
    })
  })

  it('refuses an unknown scenario and a bad message', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND_LIVE', 'true')
    expect(await runPlaygroundConversation('nope')).toEqual({
      ok: false,
      error: 'No scenario nope',
    })
    expect(await sendPlaygroundMessage({ ...INPUT, bodyText: ' ' })).toEqual({
      ok: false,
      error: 'Body is required',
    })
    nothingRan()
  })

  it('returns a seeding failure as an error instead of throwing', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND_LIVE', 'true')
    mocks.seedPlaygroundPatients.mockRejectedValue(new Error('boom'))
    expect(await seedPlaygroundTestPatients()).toEqual({ ok: false, error: 'boom' })
  })
})
