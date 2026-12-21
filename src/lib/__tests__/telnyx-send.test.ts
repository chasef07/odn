import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendTelnyxSms } from '../telnyx'

const { mockCreateOutbound, mockAccepted, mockRejection, mockSendError } = vi.hoisted(() => ({
  mockCreateOutbound: vi.fn(),
  mockAccepted: vi.fn(),
  mockRejection: vi.fn(),
  mockSendError: vi.fn(),
}))

vi.mock('@/db/sms-support', () => ({
  createOutboundSmsMessage: mockCreateOutbound,
  findSmsPhoneOptOut: vi.fn(),
  recordSmsMessageAccepted: mockAccepted,
  recordSmsMessageProviderRejection: mockRejection,
  recordSmsMessageSendError: mockSendError,
}))

vi.mock('@/lib/env', () => ({
  telnyxSmsSender: () => ({ apiKey: 'key', from: '+15555550100' }),
}))

const input = { type: 'SUPPORT_REPLY' as const, toPhone: '+15555550101', body: 'hello' }

describe('sendTelnyxSms', () => {
  let info: ReturnType<typeof vi.spyOn>
  let timeoutSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mockCreateOutbound.mockResolvedValue({ id: 'message-1' })
    info = vi.spyOn(console, 'info').mockImplementation(() => {})
    timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('waits up to 10 seconds and logs the outcome and duration of an accepted send', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ data: { id: 'provider-1', to: [{ status: 'queued' }] } }))
        )
    )

    const result = await sendTelnyxSms(input)

    expect(result).toEqual({ success: true, providerMessageId: 'provider-1' })
    expect(timeoutSpy).toHaveBeenCalledWith(10_000)
    expect(info).toHaveBeenCalledWith('Telnyx SMS send finished:', {
      type: 'SUPPORT_REPLY',
      outcome: 'accepted',
      durationMs: expect.any(Number),
    })
  })

  it('logs a provider rejection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({}), { status: 422 }))
    )

    await sendTelnyxSms(input)

    expect(info).toHaveBeenCalledWith('Telnyx SMS send finished:', {
      type: 'SUPPORT_REPLY',
      outcome: 'rejected',
      durationMs: expect.any(Number),
    })
  })

  it('logs a timed out send and records the send error', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout))

    const result = await sendTelnyxSms(input)

    expect(result.success).toBe(false)
    expect(mockSendError).toHaveBeenCalledWith('message-1', timeout)
    expect(info).toHaveBeenCalledWith('Telnyx SMS send finished:', {
      type: 'SUPPORT_REPLY',
      outcome: 'timeout',
      durationMs: expect.any(Number),
    })
  })

  it('logs any other send error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')))

    await sendTelnyxSms(input)

    expect(info).toHaveBeenCalledWith('Telnyx SMS send finished:', {
      type: 'SUPPORT_REPLY',
      outcome: 'error',
      durationMs: expect.any(Number),
    })
  })
})
