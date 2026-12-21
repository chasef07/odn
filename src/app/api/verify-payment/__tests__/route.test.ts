import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const { mockRetrieve } = vi.hoisted(() => ({
  mockRetrieve: vi.fn(),
}))

vi.mock('stripe', () => {
  return {
    default: class MockStripe {
      paymentIntents: {
        retrieve: typeof mockRetrieve
      }
      constructor() {
        this.paymentIntents = {
          retrieve: mockRetrieve,
        }
      }
    },
  }
})

import { POST } from '../route'

describe('POST /api/verify-payment', () => {
  let originalEnv: NodeJS.ProcessEnv

  beforeEach(() => {
    originalEnv = { ...process.env }
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_key'
    vi.clearAllMocks()
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('verifies a succeeded payment, normalizes and hashes email, and returns JSON', async () => {
    mockRetrieve.mockResolvedValue({
      id: 'pi_mock_123',
      status: 'succeeded',
      amount: 2495,
      currency: 'usd',
      metadata: { email: '  Test@Example.COM ' },
    })

    const request = new NextRequest('http://localhost:3000/api/verify-payment', {
      method: 'POST',
      body: JSON.stringify({ paymentIntentId: 'pi_mock_123' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(mockRetrieve).toHaveBeenCalledTimes(1)
    expect(mockRetrieve).toHaveBeenCalledWith('pi_mock_123')
    expect(data).toEqual({
      status: 'succeeded',
      amount: 2495,
      currency: 'usd',
      email: '  Test@Example.COM ',
      emailSha256: '973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b',
    })
  })

  it('hashes Gmail addresses after removing periods and plus suffixes', async () => {
    mockRetrieve.mockResolvedValue({
      id: 'pi_mock',
      status: 'succeeded',
      amount: 2495,
      currency: 'usd',
      metadata: { email: 'Jane.Doe+Shopping@googlemail.com' },
    })

    const request = new NextRequest('http://localhost:3000/api/verify-payment', {
      method: 'POST',
      body: JSON.stringify({ paymentIntentId: 'pi_mock' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(data.email).toBe('Jane.Doe+Shopping@googlemail.com')
    expect(data.emailSha256).toBe(
      '338abf9ef1c8793cadc7bcf51ed595338eb727ed9e06ce3d91d566d60b975937'
    )
  })

  it('returns null email and currency when metadata or currency is absent', async () => {
    mockRetrieve.mockResolvedValue({
      id: 'pi_mock',
      status: 'processing',
      amount: 2999,
    })

    const request = new NextRequest('http://localhost:3000/api/verify-payment', {
      method: 'POST',
      body: JSON.stringify({ paymentIntentId: 'pi_mock' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(data).toEqual({
      status: 'processing',
      amount: 2999,
      currency: null,
      email: null,
      emailSha256: null,
    })
  })

  it('returns 400 when paymentIntentId is missing or empty', async () => {
    for (const body of [{}, { paymentIntentId: '' }]) {
      const request = new NextRequest('http://localhost:3000/api/verify-payment', {
        method: 'POST',
        body: JSON.stringify(body),
      })

      const response = await POST(request)
      const data = await response.json()

      expect(response.status).toBe(400)
      expect(data.error).toBe('Payment intent ID is required')
    }
  })

  it('returns 400 without exposing Stripe error details when retrieve fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRetrieve.mockRejectedValue(new Error('Sensitive error details'))

    const request = new NextRequest('http://localhost:3000/api/verify-payment', {
      method: 'POST',
      body: JSON.stringify({ paymentIntentId: 'pi_mock' }),
    })

    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(consoleSpy).toHaveBeenCalledWith('Error verifying payment:', expect.any(Error))
    expect(data.error).toBe('Invalid payment intent')
    expect(JSON.stringify(data)).not.toContain('Sensitive')
    consoleSpy.mockRestore()
  })

  it('returns 400 on malformed JSON body', async () => {
    const request = new NextRequest('http://localhost:3000/api/verify-payment', {
      method: 'POST',
      body: 'invalid-json',
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })
})
