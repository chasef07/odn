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

  it('returns only the payment status, amount and currency', async () => {
    mockRetrieve.mockResolvedValue({
      id: 'pi_mock_123',
      status: 'succeeded',
      amount: 2495,
      currency: 'usd',
      metadata: { email: 'synthetic.patient@example.test' },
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
    expect(data).toEqual({ status: 'succeeded', amount: 2495, currency: 'usd' })
    expect(JSON.stringify(data)).not.toContain('example.test')
  })

  it('returns null currency when Stripe omits it', async () => {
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

    expect(data).toEqual({ status: 'processing', amount: 2999, currency: null })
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
