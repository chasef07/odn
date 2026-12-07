import { JWT } from 'google-auth-library'
import { instantOf } from '@/lib/dates'
import type { GmailMailbox } from '@/lib/env'

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me'
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly'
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

export type GmailHistory =
  { expired: false; historyId: string; messageIds: string[] } | { expired: true }

export type GmailClient = {
  currentHistoryId(): Promise<string>
  listHistorySince(historyId: string): Promise<GmailHistory>
  getMessage(id: string): Promise<GmailEmail | null>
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

type HistoryResponse = {
  history?: { messagesAdded?: { message: { id: string } }[] }[]
  historyId: string
  nextPageToken?: string
}

class GmailNotFound extends Error {}

export function gmailClient(account: GmailMailbox): GmailClient {
  const auth = new JWT({
    email: account.clientEmail,
    key: account.privateKey,
    scopes: [GMAIL_SCOPE],
    subject: account.mailbox,
  })

  async function get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
    const { token } = await auth.getAccessToken()
    if (!token) throw new Error(`Google returned no Gmail access token for ${account.mailbox}`)
    const url = `${GMAIL_API}${path}?${new URLSearchParams(query)}`
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(GMAIL_TIMEOUT_MS),
    })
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
            labelId: 'INBOX',
            ...(pageToken ? { pageToken } : {}),
          })
          for (const record of page.history ?? []) {
            for (const added of record.messagesAdded ?? []) messageIds.add(added.message.id)
          }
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
  }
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
