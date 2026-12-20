import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { mockResendVerify } = vi.hoisted(() => ({
  mockResendVerify: vi.fn(),
}))

vi.mock('resend', () => {
  return {
    Resend: class MockResend {
      webhooks: {
        verify: typeof mockResendVerify
      }
      constructor() {
        this.webhooks = {
          verify: mockResendVerify,
        }
      }
    },
  }
})

const { mockFindLatestSubmissionsForBouncedEmail, mockClaimResendWebhookEvent } = vi.hoisted(
  () => ({
    mockFindLatestSubmissionsForBouncedEmail: vi.fn(),
    mockClaimResendWebhookEvent: vi.fn(),
  })
)

vi.mock('@/db/submissions', () => ({
  findLatestSubmissionsForBouncedEmail: mockFindLatestSubmissionsForBouncedEmail,
}))

vi.mock('@/db/webhook-events', () => ({
  claimResendWebhookEvent: mockClaimResendWebhookEvent,
}))

const { mockSendBounceAlertEmail } = vi.hoisted(() => ({
  mockSendBounceAlertEmail: vi.fn(),
}))

vi.mock('@/lib/email', () => ({
  TEAM_INBOX: 'hello@onlinedoctornote.com',
  sendBounceAlertEmail: mockSendBounceAlertEmail,
  resend: {
    webhooks: {
      verify: mockResendVerify,
    },
  },
}))

const { mockSendTransactionalSmsForSubmission } = vi.hoisted(() => ({
  mockSendTransactionalSmsForSubmission: vi.fn(),
}))
vi.mock('@/lib/telnyx', () => ({
  sendTransactionalSmsForSubmission: mockSendTransactionalSmsForSubmission,
}))

import { POST } from '../route'

const SVIX_HEADERS = {
  'Content-Type': 'application/json',
  'svix-id': 'msg_123',
  'svix-timestamp': '1234567890',
  'svix-signature': 'valid_signature',
}

function bounceRequest(
  rawBody = JSON.stringify({ type: 'email.bounced' }),
  headers = SVIX_HEADERS
) {
  return new NextRequest('http://localhost:3000/api/webhooks/resend', {
    method: 'POST',
    body: rawBody,
    headers,
  })
}

describe('POST /api/webhooks/resend', () => {
  const mockSubmission = {
    id: 'sub_123',
    patientFirstName: 'John',
    patientLastName: 'Doe',
    email: 'john@example.com',
    phone: '(555) 123-4567',
    smsOptIn: true,
    status: 'APPROVED',
  }

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.RESEND_API_KEY = 're_test_key'
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_test_secret'
    mockSendTransactionalSmsForSubmission.mockResolvedValue(undefined)
    mockClaimResendWebhookEvent.mockResolvedValue(true)
  })

  it('returns 400 when Svix headers are missing or signature verification fails', async () => {
    const missing = await POST(
      bounceRequest(JSON.stringify({ type: 'email.bounced' }), {
        'Content-Type': 'application/json',
      } as typeof SVIX_HEADERS)
    )
    expect(missing.status).toBe(400)
    expect((await missing.json()).error).toBe('Missing webhook headers')
    expect(mockResendVerify).not.toHaveBeenCalled()

    mockResendVerify.mockImplementation(() => {
      throw new Error('Invalid signature')
    })
    const invalid = await POST(bounceRequest())
    expect(invalid.status).toBe(400)
    expect((await invalid.json()).error).toBe('Invalid signature')
  })

  it('ignores non-bounce events', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.sent',
      data: { to: ['test@example.com'], subject: 'Test' },
    })

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true })
    expect(mockFindLatestSubmissionsForBouncedEmail).not.toHaveBeenCalled()
    expect(mockSendBounceAlertEmail).not.toHaveBeenCalled()
  })

  it('verifies raw body, classifies bounce email types, normalizes recipient, and sends bounce SMS + alert', async () => {
    const rawBody = JSON.stringify({ type: 'email.bounced', raw: true })
    const subjects = [
      ["Your Doctor's Note is Approved!", 'approval'],
      ['Payment Confirmed', 'payment_confirmation'],
      ["Your Doctor's Note Request - Update", 'denial'],
      ['A thank-you discount from OnlineDoctorNote', 'follow_up'],
      ['Some Random Email Subject', 'unknown'],
    ] as const

    for (const [subject, emailType] of subjects) {
      vi.clearAllMocks()
      mockClaimResendWebhookEvent.mockResolvedValue(true)
      mockResendVerify.mockReturnValue({
        type: 'email.bounced',
        data: {
          email_id: 'email_123',
          to: ['John Doe <JOHN@EXAMPLE.COM>'],
          subject,
          bounce_reason: 'mailbox_full',
          from: 'noreply@onlinedoctornote.com',
          created_at: '2025-01-01T00:00:00Z',
        },
      })
      mockFindLatestSubmissionsForBouncedEmail.mockResolvedValue([mockSubmission])
      mockSendBounceAlertEmail.mockResolvedValue({ id: 'email_sent' })

      const response = await POST(bounceRequest(rawBody))

      expect(response.status).toBe(200)
      expect(mockFindLatestSubmissionsForBouncedEmail).toHaveBeenCalledWith('john@example.com')
      expect(mockSendBounceAlertEmail).toHaveBeenCalledWith({
        bouncedEmail: 'john@example.com',
        bounceReason: 'mailbox_full',
        emailType,
        submission: mockSubmission,
      })
    }

    expect(mockResendVerify).toHaveBeenCalledWith({
      payload: rawBody,
      headers: { id: 'msg_123', timestamp: '1234567890', signature: 'valid_signature' },
      webhookSecret: 'whsec_test_secret',
    })
    expect(mockSendTransactionalSmsForSubmission).toHaveBeenCalledWith({
      submission: expect.objectContaining({ id: 'sub_123', smsOptIn: true }),
      type: 'EMAIL_BOUNCE',
      body: expect.stringMatching(/email bounced[\s\S]*Reply HELP[\s\S]*STOP to opt out/),
    })
  })

  it('skips duplicate bounce events before customer SMS', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['john@example.com'],
        subject: 'Payment Confirmed',
        bounce_reason: 'invalid_email',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockClaimResendWebhookEvent.mockResolvedValue(false)

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockFindLatestSubmissionsForBouncedEmail).not.toHaveBeenCalled()
    expect(mockSendTransactionalSmsForSubmission).not.toHaveBeenCalled()
    expect(mockSendBounceAlertEmail).not.toHaveBeenCalled()
  })

  it('does not alert the team inbox about its own bounce', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_alert_1',
        to: ['The OnlineDoctorNote Team <hello@onlinedoctornote.com>'],
        subject: '🚨 Email Bounce Alert: John Doe',
        bounce_reason: 'Mailbox unavailable',
        from: 'hello@updates.onlinedoctornote.com',
        created_at: '2026-11-24T05:00:00Z',
      },
    })

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockSendBounceAlertEmail).not.toHaveBeenCalled()
    expect(mockFindLatestSubmissionsForBouncedEmail).not.toHaveBeenCalled()
    expect(mockSendTransactionalSmsForSubmission).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledWith(
      'Team inbox bounced; not sending a bounce alert to it:',
      expect.objectContaining({ emailId: 'email_alert_1', reason: 'Mailbox unavailable' })
    )
    consoleError.mockRestore()
  })

  it('keeps the bounce alert flow working when bounce SMS fails', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['john@example.com'],
        subject: 'Payment Confirmed',
        bounce_reason: 'invalid_email',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockFindLatestSubmissionsForBouncedEmail.mockResolvedValue([mockSubmission])
    mockSendTransactionalSmsForSubmission.mockRejectedValue(new Error('Telnyx unavailable'))
    mockSendBounceAlertEmail.mockResolvedValue({ id: 'email_sent' })
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockSendBounceAlertEmail).toHaveBeenCalled()
    expect(consoleWarn).toHaveBeenCalledWith(
      'Failed to send transactional SMS (non-critical):',
      expect.objectContaining({ submissionId: 'sub_123', type: 'EMAIL_BOUNCE' })
    )
    consoleWarn.mockRestore()
  })

  it('does not send bounce SMS for ambiguous email matches', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['john@example.com'],
        subject: 'Payment Confirmed',
        bounce_reason: 'invalid_email',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockFindLatestSubmissionsForBouncedEmail.mockResolvedValue([
      mockSubmission,
      { ...mockSubmission, id: 'sub_456', phone: '(555) 987-6543' },
    ])
    mockSendBounceAlertEmail.mockResolvedValue({ id: 'email_sent' })

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockSendTransactionalSmsForSubmission).not.toHaveBeenCalled()
    expect(mockSendBounceAlertEmail).toHaveBeenCalledWith({
      bouncedEmail: 'john@example.com',
      bounceReason: 'invalid_email',
      emailType: 'payment_confirmation',
      submission: mockSubmission,
    })
  })

  it('handles missing submission and missing bounce_reason gracefully', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['unknown@example.com'],
        subject: 'Test',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockFindLatestSubmissionsForBouncedEmail.mockResolvedValue([])
    mockSendBounceAlertEmail.mockResolvedValue({ id: 'email_sent' })

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockSendBounceAlertEmail).toHaveBeenCalledWith({
      bouncedEmail: 'unknown@example.com',
      bounceReason: 'Unknown reason',
      emailType: 'unknown',
      submission: null,
    })
  })

  it('handles database lookup errors gracefully and still sends the alert', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['john@example.com'],
        subject: 'Test',
        bounce_reason: 'mailbox_full',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockFindLatestSubmissionsForBouncedEmail.mockRejectedValue(new Error('DB failed'))
    mockSendBounceAlertEmail.mockResolvedValue({ id: 'email_sent' })

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(mockSendBounceAlertEmail).toHaveBeenCalledWith({
      bouncedEmail: 'john@example.com',
      bounceReason: 'mailbox_full',
      emailType: 'unknown',
      submission: null,
    })
  })

  it('returns 200 with a warning when alert email fails', async () => {
    mockResendVerify.mockReturnValue({
      type: 'email.bounced',
      data: {
        email_id: 'email_123',
        to: ['john@example.com'],
        subject: 'Test',
        bounce_reason: 'mailbox_full',
        from: 'noreply@onlinedoctornote.com',
        created_at: '2025-01-01T00:00:00Z',
      },
    })
    mockFindLatestSubmissionsForBouncedEmail.mockResolvedValue([mockSubmission])
    mockSendBounceAlertEmail.mockRejectedValue(new Error('Email service down'))

    const response = await POST(bounceRequest())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ received: true, warning: 'Alert email failed' })
  })
})
