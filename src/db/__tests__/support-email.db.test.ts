import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { selectAll } from '../table'
import { gmailSync, supportEmailMessages } from '../tables'
import { addCaseMessage } from '../support-cases'
import { openSupportCase, transitionCase } from '../support-case-lifecycle'
import {
  claimPendingEmails,
  clearGmailAgentSince,
  findCaseThread,
  findGmailHistoryId,
  findOpenEmailCaseId,
  findSenderThreadCaseId,
  findSupportEmail,
  findThreadCaseId,
  finishClaimedEmail,
  linkClaimedEmail,
  markGmailAgentSince,
  listStaleClaims,
  releaseClaimedEmail,
  saveGmailHistoryId,
  storeSupportEmail,
  teamWroteAfter,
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
      {
        mailbox,
        lastHistoryId: '100',
        agentSince: null,
        updatedAt: new Date('2026-12-05T10:00:00.000Z'),
      },
    ])
  })

  it('moves the history id forward by number, not by text', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '9')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '10')).resolves.toBe(true)

    expect(await syncRows()).toEqual([
      {
        mailbox,
        lastHistoryId: '10',
        agentSince: null,
        updatedAt: new Date('2026-12-05T10:01:00.000Z'),
      },
    ])
  })

  it('never moves the history id backward, so a slow overlapping poll cannot undo a newer one', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '10')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '9')).resolves.toBe(false)

    expect(await syncRows()).toEqual([
      {
        mailbox,
        lastHistoryId: '10',
        agentSince: null,
        updatedAt: new Date('2026-12-05T10:00:00.000Z'),
      },
    ])
  })

  it('leaves the row untouched when the same history id is saved again', async () => {
    await saveAt('2026-12-05T10:00:00.000Z', '10')

    await expect(saveAt('2026-12-05T10:01:00.000Z', '10')).resolves.toBe(false)

    expect(await syncRows()).toEqual([
      {
        mailbox,
        lastHistoryId: '10',
        agentSince: null,
        updatedAt: new Date('2026-12-05T10:00:00.000Z'),
      },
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

describe('gmail agent start time', () => {
  const first = new Date('2026-12-05T10:00:00.000Z')
  const later = new Date('2026-12-05T11:00:00.000Z')

  it('marks nothing for a mailbox that was never polled', async () => {
    expect(await markGmailAgentSince(mailbox, first)).toBeNull()
    expect(await syncRows()).toEqual([])
  })

  it('keeps the first start time on every later poll, for that mailbox only', async () => {
    await saveGmailHistoryId(mailbox, '10')
    await saveGmailHistoryId('other@example.test', '20')

    expect(await markGmailAgentSince(mailbox, first)).toEqual(first)
    expect(await markGmailAgentSince(mailbox, later)).toEqual(first)
    expect((await syncRows()).map((row) => [row.mailbox, row.agentSince])).toEqual([
      [mailbox, first],
      ['other@example.test', null],
    ])
  })

  it('clears the start time of that mailbox only, so the next start begins anew', async () => {
    await saveGmailHistoryId(mailbox, '10')
    await saveGmailHistoryId('other@example.test', '20')
    await markGmailAgentSince(mailbox, first)
    await markGmailAgentSince('other@example.test', first)

    await clearGmailAgentSince(mailbox)

    expect((await syncRows()).map((row) => [row.mailbox, row.agentSince])).toEqual([
      [mailbox, null],
      ['other@example.test', first],
    ])
    expect(await markGmailAgentSince(mailbox, later)).toEqual(later)
  })
})

function newEmail(overrides: Partial<NewSupportEmail> = {}): NewSupportEmail {
  return {
    gmailMessageId: 'msg_1',
    gmailThreadId: 'thread_1',
    kind: 'PATIENT',
    fromAddress: 'patient@example.test',
    fromHeader: 'Pat Example <patient@example.test>',
    toAddress: 'demo@example.test',
    subject: 'Where is my note?',
    bodyText: 'I paid yesterday and have not received my note.',
    rfcMessageId: '<m1@example.test>',
    referencesHeader: '<m0@example.test>',
    replyTo: 'pat.reply@example.test',
    dmarc: 'pass',
    receivedAt: new Date('2026-12-05T09:59:00.000Z'),
    status: 'PENDING',
    ...overrides,
  }
}

async function emailRow(gmailMessageId: string) {
  const row = (await emailRows()).find((email) => email.gmailMessageId === gmailMessageId)
  if (!row) throw new Error(`no stored email ${gmailMessageId}`)
  return row
}

const claimAt = new Date('2026-12-05T10:00:00.000Z')

async function openCase(patientEmail: string, at: Date, channel: 'EMAIL' | 'PLAYGROUND' = 'EMAIL') {
  return openSupportCase({ channel, patientEmail, submissionId: null, at })
}

async function storeForCase(email: NewSupportEmail, caseId: string) {
  await storeSupportEmail(email)
  const [claimed] = await claimPendingEmails(1, claimAt)
  await finishClaimedEmail(claimed.id, {
    status: 'IMPORTED',
    caseId,
    caseMessageId: null,
    lastError: null,
  })
}

describe('storeSupportEmail', () => {
  const email = newEmail()

  it('stores a new email once with its own id, creation time and no claim yet', async () => {
    await expect(storeSupportEmail(email)).resolves.toBe(true)

    expect(await emailRows()).toEqual([
      {
        ...email,
        id: expect.any(String),
        attempts: 0,
        lastError: null,
        claimedAt: null,
        caseId: null,
        caseMessageId: null,
        createdAt: expect.any(Date),
      },
    ])
  })

  it('stores an email the poller skips as SKIPPED', async () => {
    await storeSupportEmail(newEmail({ status: 'SKIPPED', kind: 'TEAM', dmarc: 'none' }))

    expect(await emailRows()).toEqual([
      expect.objectContaining({ status: 'SKIPPED', kind: 'TEAM', dmarc: 'none' }),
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

describe('findSupportEmail', () => {
  it('finds the stored email with that Gmail id and no other', async () => {
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_1', subject: 'First' }))
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_2', subject: 'Second' }))

    expect(await findSupportEmail('msg_2')).toEqual(await emailRow('msg_2'))
    expect(await findSupportEmail('msg_1')).toEqual(await emailRow('msg_1'))
  })

  it('finds nothing for a Gmail id that was never stored', async () => {
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_1' }))

    expect(await findSupportEmail('msg_missing')).toBeNull()
  })
})

describe('claimPendingEmails', () => {
  it('claims the oldest pending emails first, breaking ties by Gmail id, up to the limit', async () => {
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_0', receivedAt: new Date('2026-12-05T09:03:00.000Z') })
    )
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_b', receivedAt: new Date('2026-12-05T09:02:00.000Z') })
    )
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_a', receivedAt: new Date('2026-12-05T09:02:00.000Z') })
    )
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_c', receivedAt: new Date('2026-12-05T09:01:00.000Z') })
    )

    const claimed = await claimPendingEmails(2, claimAt)

    expect(claimed.map((row) => row.gmailMessageId)).toEqual(['msg_c', 'msg_a'])
    expect(claimed).toEqual([
      expect.objectContaining({ status: 'CLAIMED', claimedAt: claimAt, attempts: 1 }),
      expect.objectContaining({ status: 'CLAIMED', claimedAt: claimAt, attempts: 1 }),
    ])
    expect((await emailRows()).map((row) => [row.gmailMessageId, row.status])).toEqual([
      ['msg_0', 'PENDING'],
      ['msg_a', 'CLAIMED'],
      ['msg_b', 'PENDING'],
      ['msg_c', 'CLAIMED'],
    ])
  })

  it('never claims an email that is not pending, however old it is', async () => {
    await storeSupportEmail(
      newEmail({
        gmailMessageId: 'msg_skipped',
        status: 'SKIPPED',
        receivedAt: new Date('2026-12-05T08:00:00.000Z'),
      })
    )
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_done', receivedAt: new Date('2026-12-05T08:01:00.000Z') })
    )
    const [done] = await claimPendingEmails(1, claimAt)
    await finishClaimedEmail(done.id, {
      status: 'IMPORTED',
      caseId: null,
      caseMessageId: null,
      lastError: null,
    })
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_new', receivedAt: new Date('2026-12-05T09:00:00.000Z') })
    )

    const claimed = await claimPendingEmails(5, new Date('2026-12-05T10:05:00.000Z'))

    expect(claimed.map((row) => row.gmailMessageId)).toEqual(['msg_new'])
    expect((await emailRows()).map((row) => [row.gmailMessageId, row.status])).toEqual([
      ['msg_done', 'IMPORTED'],
      ['msg_new', 'CLAIMED'],
      ['msg_skipped', 'SKIPPED'],
    ])
  })

  it('counts each claim, so a released email claimed again has two attempts', async () => {
    await storeSupportEmail(newEmail())
    const [first] = await claimPendingEmails(1, claimAt)
    await releaseClaimedEmail(first.id, 'Gmail timed out')
    const later = new Date('2026-12-05T10:10:00.000Z')

    const [again] = await claimPendingEmails(1, later)

    expect(again).toEqual(
      expect.objectContaining({ id: first.id, status: 'CLAIMED', claimedAt: later, attempts: 2 })
    )
  })

  it('claims nothing when nothing is pending', async () => {
    expect(await claimPendingEmails(5, claimAt)).toEqual([])
  })
})

describe('listStaleClaims', () => {
  it('lists claims made before the cutoff', async () => {
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_late', receivedAt: new Date('2026-12-05T09:05:00.000Z') })
    )
    await claimPendingEmails(1, new Date('2026-12-05T10:00:00.000Z'))
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_early', receivedAt: new Date('2026-12-05T09:00:00.000Z') })
    )
    await claimPendingEmails(1, new Date('2026-12-05T10:01:00.000Z'))
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_edge', receivedAt: new Date('2026-12-05T08:00:00.000Z') })
    )
    await claimPendingEmails(1, new Date('2026-12-05T10:02:00.000Z'))
    await storeSupportEmail(
      newEmail({ gmailMessageId: 'msg_fresh', receivedAt: new Date('2026-12-05T07:00:00.000Z') })
    )
    await claimPendingEmails(1, new Date('2026-12-05T10:03:00.000Z'))

    const stale = await listStaleClaims(new Date('2026-12-05T10:02:00.000Z'))

    expect(stale.map((row) => row.gmailMessageId).sort()).toEqual(['msg_early', 'msg_late'])
  })

  it('leaves out an old claim that already finished or was never claimed', async () => {
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_done' }))
    const [done] = await claimPendingEmails(1, claimAt)
    await finishClaimedEmail(done.id, {
      status: 'PARKED',
      caseId: null,
      caseMessageId: null,
      lastError: null,
    })
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_pending' }))

    expect(await listStaleClaims(new Date('2026-12-05T11:00:00.000Z'))).toEqual([])
  })
})

describe('finishClaimedEmail', () => {
  it('finishes only the named claimed email, with its case, message and error', async () => {
    const supportCase = await openCase('patient@example.test', claimAt)
    const message = await addCaseMessage({
      caseId: supportCase.id,
      direction: 'INBOUND',
      from: 'patient@example.test',
      subject: 'Where is my note?',
      body: 'I paid yesterday.',
      sentAt: claimAt,
      outcome: null,
    })
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_1' }))
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_2' }))
    const [first, second] = await claimPendingEmails(2, claimAt)

    await expect(
      finishClaimedEmail(first.id, {
        status: 'IMPORTED',
        caseId: supportCase.id,
        caseMessageId: message.id,
        lastError: 'retried once',
      })
    ).resolves.toBe(true)

    expect(await emailRow('msg_1')).toEqual({
      ...first,
      status: 'IMPORTED',
      caseId: supportCase.id,
      caseMessageId: message.id,
      lastError: 'retried once',
    })
    expect(await emailRow('msg_2')).toEqual(second)
  })

  it('refuses an email that is not claimed and leaves it as it was', async () => {
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_pending' }))
    const pending = await emailRow('msg_pending')

    await expect(
      finishClaimedEmail(pending.id, {
        status: 'SKIPPED',
        caseId: null,
        caseMessageId: null,
        lastError: null,
      })
    ).resolves.toBe(false)

    expect(await emailRow('msg_pending')).toEqual(pending)
  })

  it('refuses to finish an email twice', async () => {
    await storeSupportEmail(newEmail())
    const [claimed] = await claimPendingEmails(1, claimAt)
    await finishClaimedEmail(claimed.id, {
      status: 'PARKED',
      caseId: null,
      caseMessageId: null,
      lastError: 'needs a human',
    })
    const parked = await emailRow('msg_1')

    await expect(
      finishClaimedEmail(claimed.id, {
        status: 'SKIPPED',
        caseId: null,
        caseMessageId: null,
        lastError: null,
      })
    ).resolves.toBe(false)

    expect(await emailRow('msg_1')).toEqual(parked)
  })
})

describe('linkClaimedEmail', () => {
  async function caseWithMessage() {
    const supportCase = await openCase('patient@example.test', claimAt)
    const message = await addCaseMessage({
      caseId: supportCase.id,
      direction: 'INBOUND',
      from: 'patient@example.test',
      subject: 'Where is my note?',
      body: 'I paid yesterday.',
      sentAt: claimAt,
      outcome: null,
    })
    return { caseId: supportCase.id, caseMessageId: message.id }
  }

  it('links only the named claimed email to its case and message and keeps it claimed', async () => {
    const link = await caseWithMessage()
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_1' }))
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_2' }))
    const [first, second] = await claimPendingEmails(2, claimAt)

    await expect(linkClaimedEmail(first.id, link)).resolves.toBe(true)

    expect(await emailRow('msg_1')).toEqual({ ...first, ...link })
    expect(await emailRow('msg_2')).toEqual(second)
  })

  it('refuses an email that is not claimed and leaves it as it was', async () => {
    const link = await caseWithMessage()
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_pending' }))
    const pending = await emailRow('msg_pending')

    await expect(linkClaimedEmail(pending.id, link)).resolves.toBe(false)

    expect(await emailRow('msg_pending')).toEqual(pending)
  })
})

describe('releaseClaimedEmail', () => {
  it('puts only the named claimed email back to pending with its error and no claim time', async () => {
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_1' }))
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_2' }))
    const [first, second] = await claimPendingEmails(2, claimAt)

    await expect(releaseClaimedEmail(first.id, 'Gmail timed out')).resolves.toBe(true)

    expect(await emailRow('msg_1')).toEqual({
      ...first,
      status: 'PENDING',
      claimedAt: null,
      lastError: 'Gmail timed out',
    })
    expect(await emailRow('msg_2')).toEqual(second)
  })

  it('refuses an email that is not claimed and leaves it as it was', async () => {
    await storeSupportEmail(newEmail())
    const [claimed] = await claimPendingEmails(1, claimAt)
    await finishClaimedEmail(claimed.id, {
      status: 'IMPORTED',
      caseId: null,
      caseMessageId: null,
      lastError: null,
    })
    const imported = await emailRow('msg_1')

    await expect(releaseClaimedEmail(claimed.id, 'late failure')).resolves.toBe(false)

    expect(await emailRow('msg_1')).toEqual(imported)
  })
})

describe('findThreadCaseId', () => {
  it('finds the case of the latest received email on the thread that has one', async () => {
    const older = await openCase('patient@example.test', claimAt)
    const newer = await openCase('patient@example.test', claimAt)
    const other = await openCase('other@example.test', claimAt)
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_1',
        gmailThreadId: 'thread_m',
        receivedAt: new Date('2026-12-05T09:00:00.000Z'),
      }),
      older.id
    )
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_2',
        gmailThreadId: 'thread_m',
        receivedAt: new Date('2026-12-05T09:10:00.000Z'),
      }),
      newer.id
    )
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_4',
        gmailThreadId: 'thread_z',
        receivedAt: new Date('2026-12-05T09:30:00.000Z'),
      }),
      other.id
    )
    await storeSupportEmail(
      newEmail({
        gmailMessageId: 'msg_3',
        gmailThreadId: 'thread_m',
        receivedAt: new Date('2026-12-05T09:20:00.000Z'),
      })
    )

    expect(await findThreadCaseId('thread_m')).toBe(newer.id)
  })

  it('finds no case for a thread with no linked email', async () => {
    const other = await openCase('other@example.test', claimAt)
    await storeForCase(newEmail({ gmailThreadId: 'thread_z' }), other.id)
    await storeSupportEmail(newEmail({ gmailMessageId: 'msg_2', gmailThreadId: 'thread_m' }))

    expect(await findThreadCaseId('thread_m')).toBeNull()
  })
})

describe('findSenderThreadCaseId', () => {
  it("finds the sender's latest case on that thread, an open one first", async () => {
    const at = (minute: number) => new Date(`2026-12-05T09:${minute}:00.000Z`)
    const cases = [
      await openCase('patient@example.test', at(10)),
      await openCase('patient@example.test', at(30)),
      await openCase('patient@example.test', at(20)),
      await openCase('other@example.test', at(40)),
    ]
    for (const [index, { id }] of cases.entries()) {
      await storeForCase(
        newEmail({ gmailMessageId: `msg_${index}`, gmailThreadId: 'thread_m', receivedAt: at(50) }),
        id
      )
    }
    const elsewhere = await openCase('patient@example.test', at(45))
    await storeForCase(
      newEmail({ gmailMessageId: 'msg_9', gmailThreadId: 'thread_z' }),
      elsewhere.id
    )

    expect(await findSenderThreadCaseId('thread_m', 'patient@example.test')).toBe(cases[1].id)
    expect(await findSenderThreadCaseId('thread_m', 'nobody@example.test')).toBeNull()

    await transitionCase('close', cases[1].id, { at: at(55) })
    expect(await findSenderThreadCaseId('thread_m', 'patient@example.test')).toBe(cases[2].id)
  })
})

describe('teamWroteAfter', () => {
  const wrote = new Date('2026-12-05T10:05:00.000Z')
  const before = new Date('2026-12-05T10:04:00.000Z')
  const asked = (thread = 'thread_1', patient = 'patient@example.test', at = before) =>
    teamWroteAfter(thread, patient, at)

  it('sees a team email to that patient on that thread after that time, and nothing else', async () => {
    await storeSupportEmail(newEmail({ toAddress: 'patient@example.test', receivedAt: wrote }))
    expect(await asked()).toBe(false)

    await storeSupportEmail(
      newEmail({
        gmailMessageId: 'team',
        kind: 'TEAM',
        toAddress: 'Pat <Patient@Example.test>',
        receivedAt: wrote,
      })
    )
    expect(await asked()).toBe(true)
    expect(await asked('thread_1', 'PATIENT@example.test')).toBe(true)
    expect(await asked('thread_2')).toBe(false)
    expect(await asked('thread_1', 'other@example.test')).toBe(false)
    expect(await asked('thread_1', 'patient@example.test', wrote)).toBe(false)
  })
})

describe('findOpenEmailCaseId', () => {
  const patient = 'patient@example.test'

  it('finds the most recently updated open email case of that address', async () => {
    await openCase(patient, new Date('2026-12-05T09:00:00.000Z'))
    const newer = await openCase(patient, new Date('2026-12-05T09:10:00.000Z'))
    const closed = await openCase(patient, new Date('2026-12-05T09:20:00.000Z'))
    await transitionCase('close', closed.id, { at: new Date('2026-12-05T09:30:00.000Z') })
    await openCase(patient, new Date('2026-12-05T09:40:00.000Z'), 'PLAYGROUND')
    await openCase('other@example.test', new Date('2026-12-05T09:50:00.000Z'))

    expect(await findOpenEmailCaseId(patient)).toBe(newer.id)
  })

  it('finds a case that waits on someone, since only CLOSED counts as done', async () => {
    const waiting = await openCase(patient, new Date('2026-12-05T09:00:00.000Z'))
    await transitionCase('awaitPatient', waiting.id, { at: new Date('2026-12-05T09:05:00.000Z') })

    expect(await findOpenEmailCaseId(patient)).toBe(waiting.id)
  })

  it('finds nothing when the address has only closed or playground cases', async () => {
    const closed = await openCase(patient, new Date('2026-12-05T09:00:00.000Z'))
    await transitionCase('close', closed.id, { at: new Date('2026-12-05T09:30:00.000Z') })
    await openCase(patient, new Date('2026-12-05T09:40:00.000Z'), 'PLAYGROUND')

    expect(await findOpenEmailCaseId(patient)).toBeNull()
  })
})

describe('findCaseThread', () => {
  it('reads the thread headers of the latest received email of the case', async () => {
    const target = await openCase('patient@example.test', claimAt)
    const other = await openCase('other@example.test', claimAt)
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_1',
        gmailThreadId: 'thread_old',
        subject: 'First',
        rfcMessageId: '<first@example.test>',
        referencesHeader: null,
        receivedAt: new Date('2026-12-05T09:00:00.000Z'),
      }),
      target.id
    )
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_2',
        gmailThreadId: 'thread_new',
        subject: 'Re: First',
        rfcMessageId: '<second@example.test>',
        referencesHeader: '<first@example.test>',
        receivedAt: new Date('2026-12-05T09:10:00.000Z'),
      }),
      target.id
    )
    await storeForCase(
      newEmail({
        gmailMessageId: 'msg_3',
        gmailThreadId: 'thread_other',
        subject: 'Other',
        rfcMessageId: '<other@example.test>',
        referencesHeader: null,
        receivedAt: new Date('2026-12-05T09:20:00.000Z'),
      }),
      other.id
    )

    expect(await findCaseThread(target.id)).toEqual({
      gmailThreadId: 'thread_new',
      subject: 'Re: First',
      rfcMessageId: '<second@example.test>',
      referencesHeader: '<first@example.test>',
    })
  })

  it('finds no thread for a case with no stored email', async () => {
    const target = await openCase('patient@example.test', claimAt)
    const other = await openCase('other@example.test', claimAt)
    await storeForCase(newEmail(), other.id)

    expect(await findCaseThread(target.id)).toBeNull()
  })
})
