import { describe, expect, it } from 'vitest'
import { emailAddress, parseMessage } from '@/lib/gmail'

function base64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url')
}

describe('emailAddress', () => {
  it.each([
    ['Jane Roe <Jane.Roe@Example.com>', 'jane.roe@example.com'],
    ['jane@example.com', 'jane@example.com'],
    ['"Roe, Jane" <jane@example.com>', 'jane@example.com'],
    ['', ''],
  ])('reads %o as %o', (header, address) => {
    expect(emailAddress(header)).toBe(address)
  })
})

describe('parseMessage', () => {
  const headers = [
    { name: 'From', value: 'Jane Roe <jane@example.com>' },
    { name: 'To', value: 'demo@example.test' },
    { name: 'Subject', value: 'My note' },
    { name: 'List-Unsubscribe', value: '<mailto:u@example.com>' },
  ]

  it('reads the headers, the time Gmail received it and the plain text body', () => {
    const parsed = parseMessage({
      id: 'msg_1',
      threadId: 'thread_1',
      labelIds: ['INBOX', 'UNREAD'],
      internalDate: '1796467200000',
      payload: {
        mimeType: 'multipart/alternative',
        headers,
        parts: [
          { mimeType: 'text/plain', body: { data: base64url('Hello ✓\n') } },
          { mimeType: 'text/html', body: { data: base64url('<p>Hello</p>') } },
        ],
      },
    })

    expect(parsed).toEqual({
      id: 'msg_1',
      threadId: 'thread_1',
      labelIds: ['INBOX', 'UNREAD'],
      receivedAt: new Date('2026-12-05T10:40:00.000Z'),
      headers: {
        from: 'Jane Roe <jane@example.com>',
        to: 'demo@example.test',
        subject: 'My note',
        'list-unsubscribe': '<mailto:u@example.com>',
      },
      fromAddress: 'jane@example.com',
      toAddress: 'demo@example.test',
      subject: 'My note',
      bodyText: 'Hello ✓',
    })
  })

  it('reads the HTML part with its tags removed when there is no plain text', () => {
    const parsed = parseMessage({
      id: 'msg_2',
      threadId: 'thread_2',
      internalDate: '1796467200000',
      payload: {
        mimeType: 'multipart/mixed',
        headers,
        parts: [
          {
            mimeType: 'multipart/alternative',
            parts: [
              {
                mimeType: 'text/html',
                body: {
                  data: base64url('<style>p{}</style><p>Line one</p><div>Line&nbsp;two</div>'),
                },
              },
            ],
          },
        ],
      },
    })

    expect(parsed.labelIds).toEqual([])
    expect(parsed.bodyText).toBe('Line one\nLine two')
  })

  it('stores an empty body when the email has no text part', () => {
    const parsed = parseMessage({
      id: 'msg_3',
      threadId: 'thread_3',
      internalDate: '1796467200000',
      payload: { mimeType: 'image/png', headers: [] },
    })

    expect(parsed).toMatchObject({ fromAddress: '', toAddress: '', subject: '', bodyText: '' })
  })
})
