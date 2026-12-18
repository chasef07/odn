import { JWT } from 'google-auth-library'
import { instantOf } from '@/lib/dates'
import type { DmarcVerdict } from '@/db/types'
import type { GmailMailbox } from '@/lib/env'

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'
export const SEND_KEY_HEADER = 'X-ODN-Send-Key'
const GMAIL_TIMEOUT_MS = 15_000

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

const IMPORTED_LABELS = ['INBOX', 'SENT']

class GmailNotFound extends Error {}

export function gmailClient(account: GmailMailbox): GmailClient {
  const reader = new JWT({
    email: account.clientEmail,
    key: account.privateKey,
    scopes: [READ_SCOPE],
    subject: account.mailbox,
  })
  const sender = new JWT({
    email: account.clientEmail,
    key: account.privateKey,
    scopes: [SEND_SCOPE],
    subject: account.mailbox,
  })

  async function call(auth: JWT, path: string, init: RequestInit = {}): Promise<Response> {
    const { token } = await auth.getAccessToken()
    if (!token) throw new Error(`Google returned no Gmail access token for ${account.mailbox}`)
    return fetch(`${GMAIL_API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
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

export function parseMessage(message: MessageResponse): GmailEmail {
  const headers: Record<string, string> = {}
  for (const { name, value } of message.payload.headers ?? []) {
    const key = name.toLowerCase()
    headers[key] ??= value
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
  return Buffer.from(part.body?.data ?? '', 'base64url').toString('utf8')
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

export function withoutQuotedReply(body: string): string {
  const lines = body.split('\n')
  const cut = lines.findIndex(
    (line, index) =>
      /^On .+wrote:\s*$/.test(line.trim()) ||
      (/^On .+/.test(line.trim()) && /wrote:\s*$/.test(lines[index + 1]?.trim() ?? '')) ||
      /^-+\s*Original Message\s*-+$/i.test(line.trim()) ||
      (/^From: .+/.test(line.trim()) &&
        lines.slice(index + 1, index + 4).some((next) => /^(Sent|Date): /.test(next.trim())))
  )
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter((line) => !line.startsWith('>'))
  const text = kept.join('\n').trim()
  return text === '' ? body.trim() : text
}

function headerValue(value: string): string {
  const flat = value.replace(/[\r\n]+/g, ' ').trim()
  return /^[\x20-\x7e]*$/.test(flat)
    ? flat
    : `=?UTF-8?B?${Buffer.from(flat, 'utf8').toString('base64')}?=`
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
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ]
  const body = Buffer.from(reply.body.replace(/\r?\n/g, '\r\n'), 'utf8')
    .toString('base64')
    .replace(/.{76}/g, '$&\r\n')
  return Buffer.from(`${headers.join('\r\n')}\r\n\r\n${body}`, 'utf8').toString('base64url')
}
