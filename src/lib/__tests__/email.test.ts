import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockEmailSend, mockRender } = vi.hoisted(() => ({
  mockEmailSend: vi.fn(),
  mockRender: vi.fn(),
}))

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = {
      send: mockEmailSend,
    }
  },
}))

vi.mock('@react-email/render', () => ({
  render: mockRender,
}))

import {
  sendAfterVisitSummaryEmail,
  sendDenialEmail,
  sendMaybeEmail,
  sendPaymentConfirmationEmail,
} from '../email'

describe('email senders', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRender.mockResolvedValue('<html>Rendered email</html>')
  })

  it('sends denial emails and surfaces send errors', async () => {
    mockEmailSend.mockResolvedValueOnce({ id: 'email_123' })

    await sendDenialEmail({
      to: 'patient@example.com',
      patientName: 'John Doe',
      denialReason: 'Legal',
      refundAmount: 24.95,
    })

    expect(mockRender).toHaveBeenCalledTimes(1)
    expect(mockEmailSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'patient@example.com',
        subject: "Your Doctor's Note Request - Update",
        html: '<html>Rendered email</html>',
      })
    )

    mockEmailSend.mockRejectedValueOnce(new Error('Email service unavailable'))
    await expect(
      sendDenialEmail({
        to: 'patient@example.com',
        patientName: 'John Doe',
        denialReason: 'Legal',
        refundAmount: 24.95,
      })
    ).rejects.toThrow('Failed to send denial email: Email service unavailable')
  })

  it('sends maybe emails with standard and more-info subjects and surfaces errors', async () => {
    mockEmailSend.mockResolvedValue({ id: 'email_789' })

    await sendMaybeEmail({
      to: 'patient@example.com',
      patientName: 'John Doe',
      submissionId: 'sub_1',
      reason: 'DATES_EXCEED_ALLOWED_RANGE',
      approvedDays: 3,
    })
    expect(mockEmailSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'patient@example.com',
        subject: "Update on your doctor's note request",
      })
    )

    await sendMaybeEmail({
      to: 'patient@example.com',
      patientName: 'John Doe',
      submissionId: 'sub_1',
      reason: 'MORE_INFO_NEEDED',
    })
    expect(mockEmailSend).toHaveBeenLastCalledWith({
      from: 'noreply@onlinedoctornote.com',
      replyTo: 'hello@onlinedoctornote.com',
      to: 'patient@example.com',
      subject: "More information needed for your doctor's note request",
      headers: { References: '<maybe-sub_1@onlinedoctornote.com>' },
      html: '<html>Rendered email</html>',
    })

    mockEmailSend.mockRejectedValueOnce(new Error('Email service unavailable'))
    await expect(
      sendMaybeEmail({
        to: 'patient@example.com',
        patientName: 'John Doe',
        submissionId: 'sub_1',
        reason: 'OTHER_REVIEW',
      })
    ).rejects.toThrow('Failed to send maybe email: Email service unavailable')
  })

  it('sends payment confirmation emails with idempotency key and surfaces send/render errors', async () => {
    mockEmailSend.mockResolvedValueOnce({ id: 'email_456' })

    await sendPaymentConfirmationEmail({
      to: 'patient@example.com',
      patientName: 'Jane Smith',
      submissionId: '550e8400-e29b-41d4-a716-446655440000',
    })

    expect(mockEmailSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'patient@example.com',
        subject: "Payment Confirmed - Your Doctor's Note Request Received",
        html: '<html>Rendered email</html>',
      }),
      expect.objectContaining({
        idempotencyKey: 'submission/550e8400-e29b-41d4-a716-446655440000/payment-confirmation',
      })
    )

    mockRender.mockRejectedValueOnce(new Error('Render failed'))
    await expect(
      sendPaymentConfirmationEmail({
        to: 'patient@example.com',
        patientName: 'Jane Smith',
        submissionId: '550e8400-e29b-41d4-a716-446655440000',
      })
    ).rejects.toThrow('Failed to send payment confirmation email: Render failed')
  })

  it('sends after-visit summary PDF only to the admin inbox', async () => {
    mockEmailSend.mockResolvedValue({ data: { id: 'email_123' }, error: null })
    const pdfBuffer = Buffer.from('pdf')

    await sendAfterVisitSummaryEmail({
      patientName: 'Isaiah Bandoo',
      pdfBuffer,
      pdfFilename: 'after-visit-summary-sub_123.pdf',
    })

    expect(mockEmailSend).toHaveBeenCalledWith({
      from: 'noreply@onlinedoctornote.com',
      to: 'hello@onlinedoctornote.com',
      subject: 'After-visit summary: Isaiah Bandoo',
      text: 'The after-visit summary for Isaiah Bandoo is attached.',
      attachments: [{ filename: 'after-visit-summary-sub_123.pdf', content: pdfBuffer }],
    })
  })
})

describe('Resend rate limits', () => {
  const rateLimited = (retryAfter?: string) => ({
    data: null,
    error: {
      name: 'rate_limit_exceeded',
      statusCode: 429,
      message: 'Too many requests. You can only make 10 requests per second.',
    },
    headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
  })
  const sent = { data: { id: 'email_123' }, error: null, headers: {} }
  const send = () =>
    sendMaybeEmail({
      to: 'patient@example.com',
      patientName: 'Jane Doe',
      submissionId: 'sub_1',
      reason: 'OTHER_REVIEW',
    })

  beforeEach(() => {
    vi.clearAllMocks()
    mockEmailSend.mockReset()
    vi.useFakeTimers()
    mockRender.mockResolvedValue('<html>Maybe email</html>')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('waits for retry-after, defaults to 1s, and caps at 5s', async () => {
    mockEmailSend
      .mockResolvedValueOnce(rateLimited('2'))
      .mockResolvedValueOnce(rateLimited())
      .mockResolvedValueOnce(rateLimited('60'))
      .mockResolvedValueOnce(sent)

    const result = send()
    await vi.advanceTimersByTimeAsync(1999)
    expect(mockEmailSend).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mockEmailSend).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mockEmailSend).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(4999)
    expect(mockEmailSend).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)

    await expect(result).resolves.toEqual(sent)
    expect(mockEmailSend).toHaveBeenCalledTimes(4)
  })

  it('fails after four rate-limited attempts', async () => {
    mockEmailSend.mockResolvedValue(rateLimited('1'))

    const result = send()
    const failure = expect(result).rejects.toThrow(
      'Failed to send maybe email: Too many requests. You can only make 10 requests per second.'
    )
    await vi.advanceTimersByTimeAsync(10_000)

    await failure
    expect(mockEmailSend).toHaveBeenCalledTimes(4)
  })

  it('does not retry other Resend errors', async () => {
    mockEmailSend.mockResolvedValue({
      data: null,
      error: { name: 'validation_error', statusCode: 422, message: 'Invalid to address' },
      headers: {},
    })

    await expect(send()).rejects.toThrow('Failed to send maybe email: Invalid to address')
    expect(mockEmailSend).toHaveBeenCalledTimes(1)
  })
})
