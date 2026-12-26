import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addedMessageIds,
  dmarcVerdict,
  emailAddress,
  gmailClient,
  GmailSendRejected,
  parseMessage,
  replyMime,
  withoutQuotedReply,
} from '@/lib/gmail'

const runtime = vi.hoisted(() => ({ getAccessToken: vi.fn(async () => 'runtime-token') }))

vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    getAccessToken = runtime.getAccessToken
  },
}))

function base64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url')
}

describe('emailAddress', () => {
  it('extracts and lowercases email addresses from header formats', () => {
    expect(emailAddress('Jane Roe <Jane.Roe@Example.com>')).toBe('jane.roe@example.com')
    expect(emailAddress('jane@example.com')).toBe('jane@example.com')
    expect(emailAddress('"Roe, Jane" <jane@example.com>')).toBe('jane@example.com')
    expect(emailAddress('')).toBe('')
  })
})

describe('parseMessage', () => {
  const headers = [
    { name: 'From', value: 'Jane Roe <jane@example.com>' },
    { name: 'To', value: 'demo@example.test' },
    { name: 'Subject', value: 'My note' },
    { name: 'List-Unsubscribe', value: '<mailto:u@example.com>' },
  ]

  it('drops NUL bytes, which Postgres refuses and which would stop every later poll', () => {
    const parsed = parseMessage({
      id: 'msg_1',
      threadId: 'thread_1',
      internalDate: '1796467200000',
      payload: {
        mimeType: 'text/plain',
        headers: [{ name: 'Subject', value: 'My\0 note' }],
        body: { data: base64url('Hel\0lo') },
      },
    })

    expect(parsed).toMatchObject({ subject: 'My note', bodyText: 'Hello' })
  })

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

describe('addedMessageIds', () => {
  it('keeps inbox, spam and sent messages and drops drafts and other labels', () => {
    expect(
      addedMessageIds({
        historyId: '9',
        history: [
          {
            messagesAdded: [
              { message: { id: 'in', labelIds: ['INBOX', 'UNREAD'] } },
              { message: { id: 'spam', labelIds: ['SPAM', 'UNREAD'] } },
              { message: { id: 'sent', labelIds: ['SENT'] } },
              { message: { id: 'draft', labelIds: ['DRAFT'] } },
              { message: { id: 'sent-draft', labelIds: ['SENT', 'DRAFT'] } },
              { message: { id: 'archived', labelIds: ['CATEGORY_UPDATES'] } },
              { message: { id: 'bare' } },
            ],
          },
          {},
        ],
      })
    ).toEqual(['in', 'spam', 'sent'])
  })
})

describe('dmarcVerdict', () => {
  const pass =
    'mx.google.com; dkim=pass header.i=@example.com; spf=pass smtp.mailfrom=jane@example.com; dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=example.com'

  it('passes a dmarc pass from Google for the From domain', () => {
    expect(dmarcVerdict({ 'authentication-results': pass }, 'jane@example.com')).toBe('pass')
  })

  it('fails when the passing domain is not the From domain', () => {
    expect(dmarcVerdict({ 'authentication-results': pass }, 'jane@other.example')).toBe('fail')
  })

  it('reads a dmarc fail', () => {
    const results = 'mx.google.com; dmarc=fail (p=REJECT) header.from=example.com'
    expect(dmarcVerdict({ 'authentication-results': results }, 'jane@example.com')).toBe('fail')
  })

  it('returns none when authentication-results are missing, non-Google, or have no DMARC verdict', () => {
    for (const headers of [
      {},
      { 'authentication-results': `evil.example; ${pass}` },
      { 'authentication-results': 'mx.google.com; spf=pass' },
      { 'authentication-results': 'mx.google.com; dmarc=none header.from=example.com' },
    ] as Record<string, string>[]) {
      expect(dmarcVerdict(headers, 'jane@example.com')).toBe('none')
    }
  })
})

describe('withoutQuotedReply', () => {
  it('cuts the quoted thread under an "On ... wrote:" line', () => {
    const body =
      'Thanks, got it.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Support <hello@example.test> wrote:\n> Your note is attached.'
    expect(withoutQuotedReply(body)).toBe('Thanks, got it.')
  })

  it('cuts an "On ..." line that wraps before "wrote:"', () => {
    const body =
      'Still waiting.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Support\n<hello@example.test> wrote:\n> Hi'
    expect(withoutQuotedReply(body)).toBe('Still waiting.')
  })

  it('cuts an Outlook header block and drops quoted lines', () => {
    const body =
      'Please resend.\n> old line\n\nFrom: Support <hello@example.test>\nSent: Monday\nSubject: Note'
    expect(withoutQuotedReply(body)).toBe('Please resend.')
  })

  it.each([
    [
      'Spanish Gmail',
      'Gracias.\n\nEl lun, 14 dic 2026 a las 9:00, Soporte (<hola@example.test>) escribió:\n> Hola',
    ],
    [
      'Spanish Gmail mobile, wrapped, with "El El" and CRLF',
      'Gracias.\r\n\r\nEl El lun, dic 14, 2026 a la(s) 9:00\u202fa.m., Soporte <\r\nhola@example.test> escribió:',
    ],
    [
      'Spanish Outlook',
      'Gracias.\n\nDe: Soporte <hola@example.test>\nEnviado: lunes, 14 de diciembre de 2026 9:00\nPara: yo@example.test\nAsunto: Nota',
    ],
  ])('cuts the quoted thread under %s', (_, body) => {
    expect(['Gracias.', 'Thanks.']).toContain(withoutQuotedReply(body))
  })

  it.each([
    ['Hola\nEl médico escribió:\nreposo 3 dias', 'Hola\nEl médico escribió:\nreposo 3 dias'],
    [
      'El doctor me dijo que descanse.\nOn Monday I was sick.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Support <hello@example.test> wrote:\n> Hi',
      'El doctor me dijo que descanse.\nOn Monday I was sick.',
    ],
  ])('keeps patient lines that only look like a quote header', (body, kept) => {
    expect(withoutQuotedReply(body)).toBe(kept)
  })

  it.each([
    [
      'Yahoo, with the quote on the same line',
      'The 3rd please.\n \n \n  On Monday, December 14, 2026 at 09:00 AM EST, Support<hello@onlinedoctornote.com> wrote:   Please let us know if you prefer a refund.\n\nThank you',
      'The 3rd please.',
    ],
    [
      'Yahoo, after its own banner and mid-line',
      '12/3/26     On Monday, December 14, 2026 at 09:00:40 AM PST, <hello@onlinedoctornote.com> wrote:  \n \n Do you prefer a refund?',
      '12/3/26',
    ],
    [
      'the Yahoo app banner',
      'Thanks\n\nYahoo Mail: Search, Organize, Conquer \n \n  On Monday, December 14, 2026, 9:00 AM, Support <hello@onlinedoctornote.com> wrote: Hello',
      'Thanks',
    ],
  ])('cuts the quote from %s', (_name, body, kept) => {
    expect(withoutQuotedReply(body)).toBe(kept)
  })

  it.each([
    [
      'a date first',
      'On December 1 I was sick but the note says December 2, please fix it.',
      '   On Monday, December 14, 2026 at 09:00 AM EST, Support <hello@onlinedoctornote.com> wrote:   What dates?',
    ],
    [
      'a date later',
      'I was out on December 1 and 2, not 3. Please fix it.',
      '   On Monday, December 14, 2026 at 09:00 AM EST, Support <hello@onlinedoctornote.com> wrote:   What dates?',
    ],
    [
      'a Spanish date first',
      'El 3 de diciembre estuve enferma, no el 4.',
      '  El lunes, 14 de diciembre de 2026, Support <hello@onlinedoctornote.com> escribió: Hola',
    ],
  ])('keeps the words before a header on the same line: %s', (_name, words, quote) => {
    expect(withoutQuotedReply(words + quote)).toBe(words)
  })

  it('keeps an answer typed below the quote', () => {
    const quote =
      'On Mon, Dec 14, 2026 at 9:00 AM Support <hello@onlinedoctornote.com> wrote:\n> What are the correct dates?'
    expect(withoutQuotedReply(`${quote}\n\nDecember 1 to December 4 please.`)).toBe(
      'December 1 to December 4 please.'
    )
  })

  it("keeps an employer's forwarded email about our note", () => {
    const body =
      'From: HR <hr@example.test>\nSent: Monday\nTo: Sam\nSubject: Your OnlineDoctorNote note\n\nWe cannot accept this note.'
    expect(withoutQuotedReply(body)).toBe(body)
  })

  it('reads a very long line quickly', { timeout: 1000 }, () => {
    const body = 'I was out on 12/01/2026 and need it. On 1 '.repeat(1000).trim()
    expect(withoutQuotedReply(body)).toBe(body)
  })

  it('keeps what the patient says someone wrote', () => {
    const body = 'On December 14, 2026 my manager wrote: this note is not valid. Can you help?'
    expect(withoutQuotedReply(body)).toBe(body)
  })

  it.each([
    'On Mon, Dec 14, 2026 at 9:00 AM Support <hello@onlinedoctornote.com> wrote:\n\n> Do you prefer a refund?',
    'On Monday, December 14, 2026 at 09:00 AM EST, Support<hello@onlinedoctornote.com> wrote:   Do you prefer a refund?',
    '> Do you prefer a refund?',
  ])('leaves nothing of a reply that is only our quoted email', (body) => {
    expect(withoutQuotedReply(body)).toBe('')
  })

  it("keeps a forward of someone else's email that has no words above it", () => {
    const body =
      'From: HR <hr@example.test>\nSent: Monday\nTo: Sam\n\nWe need the dates on the note.'
    expect(withoutQuotedReply(body)).toBe(body)
  })
})

describe('replyMime', () => {
  type Part = { headers: string[]; body: string }

  function decodePart(part: string): Part {
    const [head, encoded] = part.split('\r\n\r\n')
    return {
      headers: head.split('\r\n'),
      body: Buffer.from(encoded.replace(/\r\n/g, ''), 'base64').toString('utf8'),
    }
  }

  function decoded(raw: string): { headers: string[]; plain: Part; html: Part; text: string } {
    const text = Buffer.from(raw, 'base64url').toString('utf8')
    const split = text.indexOf('\r\n\r\n')
    const headers = text.slice(0, split).split('\r\n')
    const parts = text
      .slice(split + 4)
      .split(/\r\n--odn_alternative(?:--)?\r\n|--odn_alternative\r\n/)
      .filter((part) => part.trim() !== '')
    return { headers, plain: decodePart(parts[0]), html: decodePart(parts[1]), text }
  }

  const reply = {
    threadId: 'thread_1',
    from: 'OnlineDoctorNote Support <demo@example.test>',
    to: 'jane@example.com',
    subject: 'Re: My note',
    body: 'Hi Jane,\nYour note is attached ✓',
    inReplyTo: '<abc@mail.example.com>',
    references: '<first@mail.example.com> <abc@mail.example.com>',
    sendKey: 'draft:case_1:2026-12-14T09:00:00.000Z',
  }

  it('writes a threaded reply with a plain text part and a Tahoma HTML part', () => {
    const { headers, plain, html, text } = decoded(replyMime(reply))
    expect(headers).toEqual([
      'From: OnlineDoctorNote Support <demo@example.test>',
      'To: jane@example.com',
      'Subject: Re: My note',
      'In-Reply-To: <abc@mail.example.com>',
      'References: <first@mail.example.com> <abc@mail.example.com>',
      'X-ODN-Send-Key: draft:case_1:2026-12-14T09:00:00.000Z',
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="odn_alternative"',
    ])
    expect(text.endsWith('\r\n--odn_alternative--\r\n')).toBe(true)
    expect(plain.headers).toEqual([
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ])
    expect(plain.body).toBe('Hi Jane,\r\nYour note is attached ✓')
    expect(html.headers).toEqual([
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ])
    expect(html.body).toBe(
      '<div dir="ltr" style="font-family: Tahoma, sans-serif">' +
        '<div>Hi Jane,</div><div>Your note is attached ✓</div></div>'
    )
  })

  it('keeps one blank line between paragraphs and none inside one, like a Gmail reply', () => {
    const { html } = decoded(
      replyMime({ ...reply, body: 'Hi there,\n\nLine one\r\nline two\n\nThank you,\nThe Team' })
    )
    expect(html.body).toBe(
      '<div dir="ltr" style="font-family: Tahoma, sans-serif">' +
        '<div>Hi there,</div><div><br></div><div>Line one</div><div>line two</div>' +
        '<div><br></div><div>Thank you,</div><div>The Team</div></div>'
    )
  })

  it('escapes the text in the HTML part and links web addresses', () => {
    const { html } = decoded(
      replyMime({
        ...reply,
        body: 'Use <b>&</b> "this" \'one\'. Dial 988 or visit https://988lifeline.org.',
      })
    )
    expect(html.body).toContain(
      '<div>Use &lt;b&gt;&amp;&lt;/b&gt; &quot;this&quot; &#39;one&#39;. Dial 988 or visit ' +
        '<a href="https://988lifeline.org">https://988lifeline.org</a>.</div>'
    )
  })

  it('leaves out threading headers it does not have', () => {
    const { headers } = decoded(replyMime({ ...reply, inReplyTo: null, references: null }))
    expect(headers.some((line) => /^(In-Reply-To|References):/.test(line))).toBe(false)
  })

  it('flattens line breaks in headers so a value cannot add a header', () => {
    const { headers } = decoded(
      replyMime({ ...reply, to: 'jane@example.com\r\nBcc: x@example.com' })
    )
    expect(headers).toContain('To: jane@example.com Bcc: x@example.com')
    expect(headers.some((line) => line.startsWith('Bcc:'))).toBe(false)
  })

  it('encodes a subject that is not ASCII', () => {
    const { headers } = decoded(replyMime({ ...reply, subject: 'Re: Nota médica' }))
    expect(headers).toContain(
      `Subject: =?UTF-8?B?${Buffer.from('Re: Nota médica').toString('base64')}?=`
    )
  })
})

describe('gmailClient', () => {
  const account = { mailbox: 'demo@example.test', serviceAccountEmail: 'odn-gmail@example.test' }
  const SIGN_URL =
    'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/odn-gmail%40example.test:signJwt'
  const TOKEN_URL = 'https://oauth2.googleapis.com/token'
  const fetchMock = vi.fn()
  let gmailReplies: Response[]
  let tokenStatus: number

  function json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status })
  }

  beforeEach(() => {
    fetchMock.mockReset()
    gmailReplies = []
    tokenStatus = 200
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url === SIGN_URL) {
        const claims = JSON.parse(JSON.parse(String(init.body)).payload) as { scope: string }
        return json(200, { signedJwt: `signed:${claims.scope.split('/').at(-1)}` })
      }
      if (url === TOKEN_URL) {
        const assertion = new URLSearchParams(String(init.body)).get('assertion') ?? ''
        return json(tokenStatus, {
          access_token: assertion.replace('signed:', 'token:'),
          expires_in: 3600,
        })
      }
      const next = gmailReplies.shift()
      if (!next) throw new Error(`unexpected fetch ${url}`)
      return next
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function gmailCalls() {
    return fetchMock.mock.calls.filter(([url]) => url !== SIGN_URL && url !== TOKEN_URL) as [
      string,
      RequestInit,
    ][]
  }

  const reply = {
    threadId: 'thread_1',
    from: 'Support <demo@example.test>',
    to: 'jane@example.com',
    subject: 'Re: Hi',
    body: 'Hello',
    inReplyTo: null,
    references: null,
    sendKey: 'k',
  }

  it('signs a delegation JWT as the Gmail service account without a key and exchanges it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T10:00:00.000Z'))
    gmailReplies.push(json(200, { historyId: '7' }))

    await gmailClient(account).currentHistoryId()

    const [signUrl, signInit] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(signUrl).toBe(SIGN_URL)
    expect(signInit.headers).toMatchObject({ authorization: 'Bearer runtime-token' })
    expect(JSON.parse(JSON.parse(String(signInit.body)).payload)).toEqual({
      iss: 'odn-gmail@example.test',
      sub: 'demo@example.test',
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      aud: TOKEN_URL,
      iat: 1797760800,
      exp: 1797764400,
    })
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(tokenUrl).toBe(TOKEN_URL)
    expect(Object.fromEntries(new URLSearchParams(String(tokenInit.body)))).toEqual({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: 'signed:gmail.readonly',
    })
    expect(gmailCalls()[0][1].headers).toMatchObject({
      authorization: 'Bearer token:gmail.readonly',
    })
    vi.useRealTimers()
  })

  it('reuses a token until it is about to expire', async () => {
    gmailReplies.push(json(200, { historyId: '7' }), json(200, { historyId: '8' }))
    const client = gmailClient(account)

    await client.currentHistoryId()
    await client.currentHistoryId()

    expect(fetchMock.mock.calls.filter(([url]) => url === SIGN_URL)).toHaveLength(1)
  })

  it('sends a reply in the thread with the send scope and returns the Gmail ids', async () => {
    gmailReplies.push(json(200, { id: 'sent_1', threadId: 'thread_1' }))

    expect(await gmailClient(account).send(reply)).toEqual({ id: 'sent_1', threadId: 'thread_1' })

    const [url, init] = gmailCalls()[0]
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toMatchObject({ threadId: 'thread_1' })
    expect(init.headers).toMatchObject({ authorization: 'Bearer token:gmail.send' })
  })

  it('marks a 4xx refusal as rejected and a 5xx as unknown', async () => {
    gmailReplies.push(json(400, { error: 'bad' }))
    await expect(gmailClient(account).send(reply)).rejects.toBeInstanceOf(GmailSendRejected)
    gmailReplies.push(json(503, { error: 'down' }))
    const error = await gmailClient(account)
      .send(reply)
      .catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(GmailSendRejected)
  })

  it('treats a send scope that was not delegated as a definite refusal', async () => {
    tokenStatus = 401

    const error = await gmailClient(account)
      .send(reply)
      .catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(GmailSendRejected)
    expect(gmailCalls()).toEqual([])
  })

  it('reads history without a label filter and with the read-only scope', async () => {
    gmailReplies.push(
      json(200, {
        historyId: '12',
        history: [{ messagesAdded: [{ message: { id: 'm1', labelIds: ['SENT'] } }] }],
      })
    )
    const history = await gmailClient(account).listHistorySince('10')
    expect(history).toEqual({ expired: false, historyId: '12', messageIds: ['m1'] })
    const [url, init] = gmailCalls()[0]
    expect(new URL(url).searchParams.get('labelId')).toBeNull()
    expect(init.headers).toMatchObject({ authorization: 'Bearer token:gmail.readonly' })
  })

  it('reads every message of a thread', async () => {
    gmailReplies.push(
      json(200, {
        messages: [
          {
            id: 'a',
            threadId: 'thread_1',
            internalDate: '1796467200000',
            payload: { headers: [{ name: 'From', value: 'jane@example.com' }] },
          },
        ],
      })
    )
    const thread = await gmailClient(account).getThread('thread_1')
    expect(thread.map((email) => [email.id, email.fromAddress])).toEqual([
      ['a', 'jane@example.com'],
    ])
    expect(gmailCalls()[0][0]).toBe(
      'https://gmail.googleapis.com/gmail/v1/users/me/threads/thread_1?format=full'
    )
  })

  it('marks a thread read with the modify scope', async () => {
    gmailReplies.push(json(200, { id: 'thread_1' }))

    await gmailClient(account).markThreadRead('thread_1')

    const [url, init] = gmailCalls()[0]
    expect(url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/threads/thread_1/modify')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ removeLabelIds: ['UNREAD'] })
    expect(init.headers).toMatchObject({ authorization: 'Bearer token:gmail.modify' })
  })

  it('throws when marking a thread read fails', async () => {
    gmailReplies.push(json(403, { error: 'forbidden' }))

    await expect(gmailClient(account).markThreadRead('thread_1')).rejects.toThrow(
      /markThreadRead thread_1 failed with HTTP 403/
    )
  })
})
