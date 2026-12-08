import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAYGROUND_PATIENTS, STRANGER_EMAIL } from '../fixtures'
import { LIVE_SENDER_REFUSED, runPlaygroundTurn, type PlaygroundMessage } from '../turn'

const { mockHandleCaseMessage } = vi.hoisted(() => ({ mockHandleCaseMessage: vi.fn() }))

vi.mock('../../cases', () => ({ handleCaseMessage: mockHandleCaseMessage }))

function from(address: string): PlaygroundMessage {
  return { from: address, subject: 'Note', bodyText: 'Where is my note?', lastSystemEmail: null }
}

describe('runPlaygroundTurn sender guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHandleCaseMessage.mockResolvedValue({
      ok: false,
      refusal: { reason: 'missing', caseId: 'c' },
    })
  })

  it.each([
    'real.patient@gmail.com',
    'Someone <someone@example.com>',
    'approved.playground@example.com.evil.test',
  ])('refuses %s in live mode before the agent runs', async (address) => {
    expect(await runPlaygroundTurn(null, from(address), { mode: 'live' })).toEqual({
      ok: false,
      error: LIVE_SENDER_REFUSED,
    })
    expect(mockHandleCaseMessage).not.toHaveBeenCalled()
  })

  it.each([
    PLAYGROUND_PATIENTS.approved.email,
    `Fake Teen <${PLAYGROUND_PATIENTS.under18.email.toUpperCase()}>`,
    STRANGER_EMAIL,
  ])('lets the seeded sender %s run live', async (address) => {
    await runPlaygroundTurn(null, from(address), { mode: 'live' })
    expect(mockHandleCaseMessage).toHaveBeenCalledOnce()
  })

  it('lets any typed address run in dry-run', async () => {
    await runPlaygroundTurn(null, from('real.patient@gmail.com'), { mode: 'dry-run' })
    expect(mockHandleCaseMessage).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ from: 'real.patient@gmail.com' }),
      expect.anything(),
      expect.objectContaining({ mode: 'dry-run' })
    )
  })
})
