import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GmailEmail } from '@/lib/gmail'

const { gmail, mockGmailClient, mockFind, mockSave, mockStore, mockImport } = vi.hoisted(() => {
  const gmail = {
    currentHistoryId: vi.fn(),
    listHistorySince: vi.fn(),
    getMessage: vi.fn(),
  }
  return {
    gmail,
    mockGmailClient: vi.fn(() => gmail),
    mockFind: vi.fn(),
    mockSave: vi.fn(),
    mockStore: vi.fn(),
    mockImport: vi.fn(),
  }
})

vi.mock('@/lib/gmail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gmail')>()),
  gmailClient: mockGmailClient,
}))

vi.mock('@/lib/email-agent/gmail/import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-agent/gmail/import')>()),
  importPendingEmails: mockImport,
}))

vi.mock('@/db/support-email', () => ({
  findGmailHistoryId: mockFind,
  saveGmailHistoryId: mockSave,
  storeSupportEmail: mockStore,
}))

import { GET } from '../route'

const mailbox = 'demo@example.test'

function request(authorization?: string): NextRequest {
  return new NextRequest('http://localhost/api/cron/poll-gmail', {
    headers: authorization ? { authorization } : {},
  })
}

function poll() {
  return GET(request('Bearer cron_placeholder'))
}

function email(id: string, change: Partial<GmailEmail> = {}): GmailEmail {
  return {
    id,
    threadId: `thread_${id}`,
    labelIds: ['INBOX'],
    receivedAt: new Date('2026-12-05T10:40:00.000Z'),
    headers: {},
    fromAddress: 'patient@example.com',
    toAddress: mailbox,
    subject: `Subject ${id}`,
    bodyText: `Body ${id}`,
    ...change,
  }
}

function stored(message: GmailEmail, status = 'SKIPPED') {
  return {
    gmailMessageId: message.id,
    gmailThreadId: message.threadId,
    kind: 'PATIENT',
    fromAddress: message.fromAddress,
    fromHeader: message.fromAddress,
    toAddress: message.toAddress,
    subject: message.subject,
    bodyText: message.bodyText,
    rfcMessageId: null,
    referencesHeader: null,
    replyTo: null,
    dmarc: 'none',
    receivedAt: message.receivedAt,
    status,
  }
}

describe('GET /api/cron/poll-gmail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GMAIL_POLL_MAILBOX', mailbox)
    vi.stubEnv(
      'GMAIL_SERVICE_ACCOUNT_KEY',
      JSON.stringify({ client_email: 'poller@example.test', private_key: 'KEY' })
    )
    mockSave.mockResolvedValue(true)
    mockStore.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('rejects a request without the cron secret', async () => {
    const responses = [await GET(request()), await GET(request('Bearer wrong_secret'))]

    expect(responses.map((response) => response.status)).toEqual([401, 401])
    expect(mockGmailClient).not.toHaveBeenCalled()
    expect(mockFind).not.toHaveBeenCalled()
  })

  it('does nothing when no mailbox is configured', async () => {
    vi.stubEnv('GMAIL_POLL_MAILBOX', '')
    vi.stubEnv('GMAIL_SERVICE_ACCOUNT_KEY', '')

    const response = await poll()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true, enabled: false })
    expect(mockGmailClient).not.toHaveBeenCalled()
    expect(mockFind).not.toHaveBeenCalled()
  })

  it('starts from the mailbox’s current history id on the first run, with no backfill', async () => {
    mockFind.mockResolvedValue(null)
    gmail.currentHistoryId.mockResolvedValue('5000')

    const response = await poll()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      historyId: '5000',
      started: true,
      stored: 0,
    })
    expect(mockGmailClient).toHaveBeenCalledWith({
      mailbox,
      clientEmail: 'poller@example.test',
      privateKey: 'KEY',
    })
    expect(mockFind).toHaveBeenCalledWith(mailbox)
    expect(mockSave).toHaveBeenCalledWith(mailbox, '5000')
    expect(gmail.listHistorySince).not.toHaveBeenCalled()
    expect(mockStore).not.toHaveBeenCalled()
  })

  it('stores each new customer email, skips noise and missing messages, then saves the history id', async () => {
    const customer = email('m1')
    const second = email('m2', { fromAddress: 'other@example.com' })
    const messages: Record<string, GmailEmail | null> = {
      m1: customer,
      bounce: email('bounce', { fromAddress: 'mailer-daemon@googlemail.com' }),
      ours: email('ours', { fromAddress: 'hello@onlinedoctornote.com' }),
      gone: null,
      m2: second,
    }
    mockFind.mockResolvedValue('5000')
    gmail.listHistorySince.mockResolvedValue({
      expired: false,
      historyId: '5100',
      messageIds: Object.keys(messages),
    })
    gmail.getMessage.mockImplementation(async (id: string) => messages[id])

    const response = await poll()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      success: true,
      enabled: true,
      historyId: '5100',
      started: false,
      gap: null,
      stored: 2,
      duplicates: 0,
      gone: 1,
      skipped: { bounce: 1, 'own-domain': 1 },
      agent: false,
      imported: null,
    })
    expect(mockImport).not.toHaveBeenCalled()
    expect(gmail.listHistorySince).toHaveBeenCalledWith('5000')
    expect(mockStore.mock.calls).toEqual([[stored(customer)], [stored(second)]])
    expect(mockSave).toHaveBeenCalledExactlyOnceWith(mailbox, '5100')
    const lastStore = Math.max(...mockStore.mock.invocationCallOrder)
    expect(mockSave.mock.invocationCallOrder[0]).toBeGreaterThan(lastStore)
  })

  it('counts a message already stored as a duplicate and still moves the history id', async () => {
    mockFind.mockResolvedValue('5000')
    gmail.listHistorySince.mockResolvedValue({
      expired: false,
      historyId: '5100',
      messageIds: ['m1'],
    })
    gmail.getMessage.mockResolvedValue(email('m1'))
    mockStore.mockResolvedValue(false)

    const response = await poll()

    await expect(response.json()).resolves.toMatchObject({ stored: 0, duplicates: 1 })
    expect(mockSave).toHaveBeenCalledWith(mailbox, '5100')
  })

  it('keeps the old history id when storing an email fails, so the next poll reads it again', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFind.mockResolvedValue('5000')
    gmail.listHistorySince.mockResolvedValue({
      expired: false,
      historyId: '5100',
      messageIds: ['m1'],
    })
    gmail.getMessage.mockResolvedValue(email('m1'))
    mockStore.mockRejectedValue(new Error('database down'))

    const response = await poll()

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: 'Gmail poll failed',
    })
    expect(mockSave).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledWith('Gmail poll failed:', expect.any(Error))
  })

  it('starts from now and logs the gap when Gmail says the history id is too old', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFind.mockResolvedValue('5000')
    gmail.listHistorySince.mockResolvedValue({ expired: true })
    gmail.currentHistoryId.mockResolvedValue('9000')

    const response = await poll()

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      historyId: '9000',
      gap: { from: '5000', to: '9000' },
      stored: 0,
    })
    expect(consoleError).toHaveBeenCalledWith(
      `Gmail history 5000 of ${mailbox} is too old; emails between history 5000 and 9000 were not read`
    )
    expect(mockSave).toHaveBeenCalledExactlyOnceWith(mailbox, '9000')
    expect(gmail.getMessage).not.toHaveBeenCalled()
  })

  it('queues new emails and imports them into cases when the agent is on', async () => {
    vi.stubEnv('GMAIL_AGENT_ENABLED', 'true')
    vi.stubEnv('TELNYX_INFERENCE_API_KEY', 'telnyx_placeholder')
    const summary = { imported: 1, skipped: 0, parked: 0, retrying: 0, sent: 1, sendFailures: 0 }
    mockImport.mockResolvedValue(summary)
    mockFind.mockResolvedValue('5000')
    gmail.listHistorySince.mockResolvedValue({
      expired: false,
      historyId: '5100',
      messageIds: ['m1'],
    })
    gmail.getMessage.mockResolvedValue(email('m1'))

    const response = await poll()

    await expect(response.json()).resolves.toMatchObject({
      agent: true,
      stored: 1,
      imported: summary,
    })
    expect(mockStore).toHaveBeenCalledWith(stored(email('m1'), 'PENDING'))
    expect(mockImport).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ gmail, mailbox, mail: expect.objectContaining({ mailbox }) })
    )
    expect(mockImport.mock.invocationCallOrder[0]).toBeGreaterThan(
      mockSave.mock.invocationCallOrder[0]
    )
  })

  it('fails the poll when the agent is on without its model key', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('GMAIL_AGENT_ENABLED', 'true')

    const response = await poll()

    expect(response.status).toBe(500)
    expect(mockImport).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()
  })
})
