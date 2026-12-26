import { GoogleAuth } from 'google-auth-library'
import { instantOf } from '@/lib/dates'
import type { DmarcVerdict } from '@/db/types'
import type { GmailMailbox } from '@/lib/env'

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'
const MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify'
export const SEND_KEY_HEADER = 'X-ODN-Send-Key'
const GMAIL_TIMEOUT_MS = 15_000
const IAM_CREDENTIALS = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const TOKEN_LIFETIME_S = 3600
const TOKEN_MARGIN_MS = 60_000

export type GmailEmail = {
  id: string
  threadId: string
  labelIds: string[]
  receivedAt: Date
  headers: Record<string, string>
  fromAddress: string
  toAddress: string
  subject: string
  bodyText: string
}

export type GmailReply = {
  threadId: string
  from: string
  to: string
  subject: string
  body: string
  inReplyTo: string | null
  references: string | null
  sendKey: string
}

export type GmailSent = { id: string; threadId: string }

export class GmailSendRejected extends Error {}

export type GmailHistory =
  { expired: false; historyId: string; messageIds: string[] } | { expired: true }

export type GmailClient = {
  currentHistoryId(): Promise<string>
  listHistorySince(historyId: string): Promise<GmailHistory>
  getMessage(id: string): Promise<GmailEmail | null>
  getThread(threadId: string): Promise<GmailEmail[]>
  send(reply: GmailReply): Promise<GmailSent>
  markThreadRead(threadId: string): Promise<void>
}

type MessagePart = {
  mimeType?: string
  headers?: { name: string; value: string }[]
  body?: { data?: string }
  parts?: MessagePart[]
}

type MessageResponse = {
  id: string
  threadId: string
  labelIds?: string[]
  internalDate: string
  payload: MessagePart
}

export type HistoryResponse = {
  history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]
  historyId: string
  nextPageToken?: string
}

const IMPORTED_LABELS = ['INBOX', 'SPAM', 'SENT']

class GmailNotFound extends Error {}

let runtimeAuth: GoogleAuth | null = null

async function runtimeToken(): Promise<string> {
  runtimeAuth ??= new GoogleAuth({ scopes: CLOUD_SCOPE })
  const token = await runtimeAuth.getAccessToken()
  if (!token) throw new Error('Google returned no access token for the Cloud Run service account')
  return token
}

async function postJson<T>(url: string, init: RequestInit, what: string): Promise<T> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS) })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`${what} failed with HTTP ${response.status}: ${detail}`)
  }
  return (await response.json()) as T
}

export function delegatedToken(account: GmailMailbox, scope: string): () => Promise<string> {
  let cached: { token: string; expiresAt: number } | null = null
  return async () => {
    if (cached && cached.expiresAt - TOKEN_MARGIN_MS > Date.now()) return cached.token
    const iat = Math.floor(Date.now() / 1000)
    const claims = {
      iss: account.serviceAccountEmail,
      sub: account.mailbox,
      scope,
      aud: TOKEN_URL,
      iat,
      exp: iat + TOKEN_LIFETIME_S,
    }
    const { signedJwt } = await postJson<{ signedJwt: string }>(
      `${IAM_CREDENTIALS}/${encodeURIComponent(account.serviceAccountEmail)}:signJwt`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await runtimeToken()}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ payload: JSON.stringify(claims) }),
      },
      `Signing the Gmail JWT as ${account.serviceAccountEmail}`
    )
    const exchanged = await postJson<{ access_token?: string; expires_in?: number }>(
      TOKEN_URL,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: signedJwt,
        }).toString(),
      },
      `Getting a Gmail token for ${account.mailbox}`
    )
    if (!exchanged.access_token) {
      throw new Error(`Google returned no Gmail access token for ${account.mailbox}`)
    }
    cached = {
      token: exchanged.access_token,
      expiresAt: Date.now() + (exchanged.expires_in ?? TOKEN_LIFETIME_S) * 1000,
    }
    return cached.token
  }
}

export function gmailClient(account: GmailMailbox): GmailClient {
  const reader = delegatedToken(account, READ_SCOPE)
  const sender = delegatedToken(account, SEND_SCOPE)
  const modifier = delegatedToken(account, MODIFY_SCOPE)

  async function call(
    token: () => Promise<string>,
    path: string,
    init: RequestInit = {}
  ): Promise<Response> {
    return fetch(`${GMAIL_API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
    })
  }

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const response = await call(reader, `${path}?${new URLSearchParams(query)}`)
    if (response.status === 404) throw new GmailNotFound(path)
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`Gmail GET ${path} failed with HTTP ${response.status}: ${detail}`)
    }
    return (await response.json()) as T
  }

  return {
    async currentHistoryId() {
      const profile = await get<{ historyId: string }>('/profile')
      return profile.historyId
    },

    async listHistorySince(historyId) {
      const messageIds = new Set<string>()
      let pageToken: string | undefined
      let latest = historyId
      try {
        do {
          const page: HistoryResponse = await get('/history', {
            startHistoryId: historyId,
            historyTypes: 'messageAdded',
            ...(pageToken ? { pageToken } : {}),
          })
          for (const id of addedMessageIds(page)) messageIds.add(id)
          latest = page.historyId
          pageToken = page.nextPageToken
        } while (pageToken)
      } catch (error) {
        if (error instanceof GmailNotFound) return { expired: true }
        throw error
      }
      return { expired: false, historyId: latest, messageIds: [...messageIds] }
    },

    async getMessage(id) {
      try {
        return parseMessage(await get<MessageResponse>(`/messages/${id}`, { format: 'full' }))
      } catch (error) {
        if (error instanceof GmailNotFound) return null
        throw error
      }
    },

    async getThread(threadId) {
      const thread = await get<{ messages?: MessageResponse[] }>(`/threads/${threadId}`, {
        format: 'full',
      })
      return (thread.messages ?? []).map(parseMessage)
    },

    async send(reply) {
      try {
        await sender()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new GmailSendRejected(`No Gmail send token: ${message}`)
      }
      const response = await call(sender, '/messages/send', {
        method: 'POST',
        body: JSON.stringify({ threadId: reply.threadId, raw: replyMime(reply) }),
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        const message = `Gmail send failed with HTTP ${response.status}: ${detail}`
        if (response.status >= 400 && response.status < 500) throw new GmailSendRejected(message)
        throw new Error(message)
      }
      const sent = (await response.json()) as GmailSent
      return { id: sent.id, threadId: sent.threadId }
    },

    async markThreadRead(threadId) {
      const response = await call(modifier, `/threads/${encodeURIComponent(threadId)}/modify`, {
        method: 'POST',
        body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        throw new Error(
          `Gmail markThreadRead ${threadId} failed with HTTP ${response.status}: ${detail}`
        )
      }
    },
  }
}

export function addedMessageIds(page: HistoryResponse): string[] {
  return (page.history ?? []).flatMap((record) =>
    (record.messagesAdded ?? [])
      .filter(({ message }) => {
        const labels = message.labelIds ?? []
        return !labels.includes('DRAFT') && labels.some((label) => IMPORTED_LABELS.includes(label))
      })
      .map(({ message }) => message.id)
  )
}

function withoutNul(text: string): string {
  return text.replaceAll('\0', '')
}

export function parseMessage(message: MessageResponse): GmailEmail {
  const headers: Record<string, string> = {}
  for (const { name, value } of message.payload.headers ?? []) {
    const key = name.toLowerCase()
    headers[key] ??= withoutNul(value)
  }
  return {
    id: message.id,
    threadId: message.threadId,
    labelIds: message.labelIds ?? [],
    receivedAt: instantOf(new Date(Number(message.internalDate))),
    headers,
    fromAddress: emailAddress(headers.from ?? ''),
    toAddress: headers.to ?? '',
    subject: headers.subject ?? '',
    bodyText: bodyText(message.payload),
  }
}

export function emailAddress(header: string): string {
  const bracketed = /<([^<>]+)>/.exec(header)
  return (bracketed ? bracketed[1] : header).trim().toLowerCase()
}

function findPart(part: MessagePart, mimeType: string): MessagePart | null {
  if (part.mimeType === mimeType && part.body?.data) return part
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType)
    if (found) return found
  }
  return null
}

function decode(part: MessagePart): string {
  return withoutNul(Buffer.from(part.body?.data ?? '', 'base64url').toString('utf8'))
}

function bodyText(payload: MessagePart): string {
  const plain = findPart(payload, 'text/plain')
  if (plain) return decode(plain).trim()
  const html = findPart(payload, 'text/html')
  if (!html) return ''
  return decode(html)
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function dmarcVerdict(headers: Record<string, string>, fromAddress: string): DmarcVerdict {
  const results = headers['authentication-results']?.trim() ?? ''
  if (!/^mx\.google\.com\s*;/i.test(results)) return 'none'
  const found = /\bdmarc=(\w+)[^;]*?header\.from=([^\s;]+)/i.exec(results)
  if (!found) return 'none'
  const domain = fromAddress.slice(fromAddress.lastIndexOf('@') + 1)
  if (found[2].toLowerCase() !== domain) return 'fail'
  const verdict = found[1].toLowerCase()
  if (verdict === 'pass') return 'pass'
  return verdict === 'fail' ? 'fail' : 'none'
}

const QUOTE_HEADER_START = /^(On|El)\s/
const QUOTE_HEADER_END = /\b(wrote|escribi[oó]):$/i
const ORIGINAL_MESSAGE = /^-+\s*(Original Message|Mensaje original)\s*-+$/i
const OUTLOOK_FROM = /^(From|De): /
const OUTLOOK_NEXT = /^(Sent|Date|Enviado|Fecha): /
const OUTLOOK_RULE = /^_{8,}$/
const HEADER_LINES = 6
const INLINE_HEADER_END = /<[^\s<>@]{1,100}@[^\s<>@]{1,100}>\s{0,5}(?:wrote|escribi[oó]):/gi
const INLINE_HEADER_START =
  /(?:^|\s)(?:On|El)\s+(?=\d|(?:[Mm]on|[Tt]ue|[Ww]ed|[Tt]hu|[Ff]ri|[Ss]at|[Ss]un|[Jj]an|[Ff]eb|[Mm]ar|[Aa]pr|[Mm]ay|[Jj]un|[Jj]ul|[Aa]ug|[Ss]ep|[Oo]ct|[Nn]ov|[Dd]ec|[Ll]un|[Mm]i[eé]|[Jj]ue|[Vv]ie|[Ss][aá]b|[Dd]om))/g
const INLINE_HEADER_LENGTH = 200
const YAHOO_BANNER = /^Yahoo Mail: Search, Organize, Conquer$/i
const OUR_NAME = /online\s?doctor\s?note/i

function headerStart(lines: string[], end: number): number {
  for (let start = end; start > end - HEADER_LINES && start >= 0; start -= 1) {
    if (!QUOTE_HEADER_START.test(lines[start])) continue
    return /\d/.test(lines.slice(start, end + 1).join(' ')) ? start : -1
  }
  return -1
}

function quoteStart(lines: string[]): number {
  for (const [index, line] of lines.entries()) {
    const start = QUOTE_HEADER_END.test(line) ? headerStart(lines, index) : -1
    if (start !== -1) return start
    if (ORIGINAL_MESSAGE.test(line)) return index
    if (
      OUTLOOK_FROM.test(line) &&
      lines.slice(index + 1, index + 4).some((next) => OUTLOOK_NEXT.test(next))
    ) {
      return OUTLOOK_RULE.test(lines[index - 1] ?? '') ? index - 1 : index
    }
  }
  return -1
}

function withQuoteHeaderOnItsOwnLine(body: string): string {
  for (const sender of body.matchAll(INLINE_HEADER_END)) {
    const lineStart = body.lastIndexOf('\n', sender.index) + 1
    const from = Math.max(lineStart, sender.index - INLINE_HEADER_LENGTH)
    const start = [...body.slice(from, sender.index).matchAll(INLINE_HEADER_START)].at(-1)
    if (!start) continue
    const end = sender.index + sender[0].length
    const header = body.slice(from + start.index, end).trim()
    return `${body.slice(0, from + start.index)}\n${header}\n${body.slice(end)}`
  }
  return body
}

export function withoutQuotedReply(body: string): string {
  const lines = withQuoteHeaderOnItsOwnLine(body.replace(/\r\n?/g, '\n')).split('\n')
  const cut = quoteStart(lines.map((line) => line.trim()))
  const above = unquoted(cut === -1 ? lines : lines.slice(0, cut))
  if (above !== '' || cut === -1) return above
  const firstQuoted = lines.findIndex((line, index) => index > cut && line.startsWith('>'))
  const below = firstQuoted === -1 ? '' : unquoted(lines.slice(firstQuoted))
  if (below !== '') return below
  return quotesUs(lines.slice(cut, cut + HEADER_LINES)) ? '' : body.trim()
}

function unquoted(lines: string[]): string {
  return lines
    .filter((line) => !line.startsWith('>') && !YAHOO_BANNER.test(line.trim()))
    .join('\n')
    .trim()
}

function quotesUs(header: string[]): boolean {
  const end = header.findIndex((line) => QUOTE_HEADER_END.test(line.trim()))
  const sender =
    end === -1 ? header.filter((line) => OUTLOOK_FROM.test(line.trim())) : header.slice(0, end + 1)
  return OUR_NAME.test(sender.join('\n'))
}

function headerValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, ' ').trim()
  return /^[\x20-\x7e]*$/.test(flat)
    ? flat
    : `=?UTF-8?B?${Buffer.from(flat, 'utf8').toString('base64')}?=`
}

const ALTERNATIVE_BOUNDARY = 'odn_alternative'

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char])
}

function htmlLine(line: string): string {
  if (line === '') return '<div><br></div>'
  const linked = escapeHtml(line).replace(
    /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)]/g,
    (url) => `<a href="${url}">${url}</a>`
  )
  return `<div>${linked}</div>`
}

function replyHtml(body: string): string {
  const lines = body.split(/\r?\n/).map(htmlLine).join('')
  return `<div dir="ltr" style="font-family: Tahoma, sans-serif">${lines}</div>`
}

function base64Part(contentType: string, text: string): string {
  const encoded = Buffer.from(text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')
  return [
    `--${ALTERNATIVE_BOUNDARY}`,
    `Content-Type: ${contentType}; charset=UTF-8`,
    'Content-Transfer-Encoding: base64',
    '',
    encoded,
  ].join('\r\n')
}

export function replyMime(reply: GmailReply): string {
  const headers = [
    `From: ${headerValue(reply.from)}`,
    `To: ${headerValue(reply.to)}`,
    `Subject: ${headerValue(reply.subject)}`,
    ...(reply.inReplyTo ? [`In-Reply-To: ${headerValue(reply.inReplyTo)}`] : []),
    ...(reply.references ? [`References: ${headerValue(reply.references)}`] : []),
    `${SEND_KEY_HEADER}: ${headerValue(reply.sendKey)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${ALTERNATIVE_BOUNDARY}"`,
  ]
  const parts = [
    base64Part('text/plain', reply.body.replace(/\r?\n/g, '\r\n')),
    base64Part('text/html', replyHtml(reply.body)),
    `--${ALTERNATIVE_BOUNDARY}--`,
    '',
  ]
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`, 'utf8').toString(
    'base64url'
  )
}
