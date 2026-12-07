import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { selectAll } from '../table'
import { gmailSync, supportEmailMessages } from '../tables'
import {
  findGmailHistoryId,
  saveGmailHistoryId,
  storeSupportEmail,
  type NewSupportEmail,
} from '../support-email'

const mailbox = 'demo@example.test'

async function syncRows() {
  return db.rows(sql`SELECT ${selectAll(gmailSync)} FROM gmail_sync ORDER BY mailbox`)
}

async function emailRows() {
  return db.rows(
    sql`SELECT ${selectAll(supportEmailMessages)} FROM support_email_messages ORDER BY gmail_message_id`
  )
}

async function saveAt(at: string, historyId: string, forMailbox = mailbox) {
  vi.setSystemTime(new Date(at))
  return saveGmailHistoryId(forMailbox, historyId)
}

describe('gmail history id', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('finds no history id for a mailbox that was never polled', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '500', 'other@example.test')

    expect(await findGmailHistoryId(mailbox)).toBeNull()
  })

  it('stores the first history id of a mailbox with the time it was saved', async () => {
    await expect(saveAt('2026-12-05T10:00:00.000Z', '100')).resolves.toBe(true)

    expect(await findGmailHistoryId(mailbox)).toBe('100')
    expect(await syncRows()).toEqual([
      { mailbox, lastHistoryId: '100', updatedAt: new Date('2026-12-05T10:00:00.000Z') },
    ])
  })

  it('moves the history id forward by number, not by text', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '9')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '10')).resolves.toBe(true)

    expect(await syncRows()).toEqual([
      { mailbox, lastHistoryId: '10', updatedAt: new Date('2026-12-05T10:01:00.000Z') },
    ])
  })

  it('never moves the history id backward, so a slow overlapping poll cannot undo a newer one', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '10')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '9')).resolves.toBe(false)

    expect(await syncRows()).toEqual([
      { mailbox, lastHistoryId: '10', updatedAt: new Date('2026-12-05T10:00:00.000Z') },
    ])
  })

  it('leaves the row untouched when the same history id is saved again', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '10')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '10')).resolves.toBe(false)

    expect(await syncRows()).toEqual([
      { mailbox, lastHistoryId: '10', updatedAt: new Date('2026-12-05T10:00:00.000Z') },
    ])
  })

  it('keeps each mailbox apart', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '10')
    await saveAt('2026-12-05T10:01:00.000Z', '700', 'other@example.test')

    expect(await findGmailHistoryId(mailbox)).toBe('10')
    expect(await findGmailHistoryId('other@example.test')).toBe('700')
  })

  it('refuses a history id that is not a number', async () => {
    await expect(saveAt('2026-12-05T10:00:00.000Z', 'abc')).rejects.toThrow()

    expect(await syncRows()).toEqual([])
  })
})

describe('storeSupportEmail', () => {
  const email: NewSupportEmail = {
    gmailMessageId: 'msg_1',
    gmailThreadId: 'thread_1',
    fromAddress: 'patient@example.test',
    toAddress: 'demo@example.test',
    subject: 'Where is my note?',
    bodyText: 'I paid yesterday and have not received my note.',
    receivedAt: new Date('2026-12-05T09:59:00.000Z'),
  }

  it('stores a new email once with its own id and creation time', async () => {
    await expect(storeSupportEmail(email)).resolves.toBe(true)

    expect(await emailRows()).toEqual([
      { ...email, id: expect.any(String), createdAt: expect.any(Date) },
    ])
  })

  it('is idempotent on the Gmail message id and keeps the first copy', async () => {
    await storeSupportEmail(email)
    const [first] = await emailRows()

    await expect(
      storeSupportEmail({ ...email, subject: 'Changed', bodyText: 'Changed' })
    ).resolves.toBe(false)

    expect(await emailRows()).toEqual([first])
  })

  it('stores a second message of the same thread', async () => {
    await storeSupportEmail(email)

    await expect(storeSupportEmail({ ...email, gmailMessageId: 'msg_2' })).resolves.toBe(true)

    expect((await emailRows()).map((row) => row.gmailMessageId)).toEqual(['msg_1', 'msg_2'])
  })
})
