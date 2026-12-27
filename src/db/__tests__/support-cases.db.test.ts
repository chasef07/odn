import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll, set } from '../table'
import { changeRequests, replacedDrafts, supportCaseMessages } from '../tables'
import {
  addCaseMessage,
  findChangeRequest,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listChangeRequests,
  listDecidedChangeRequests,
  listEarlierCases,
  listOpenCasesForSubmission,
  listOpenChangeRequestsForSubmission,
  listReplacedDrafts,
} from '../support-cases'
import { closeCase, openSupportCase } from '../support-case-lifecycle'
import { seedSubmission } from './seed'
import { SubmissionStatus, type ChangeRequest, type ChangeRequestStatus } from '../types'

const at = new Date('2026-12-01T15:00:00.000Z')

function openCase() {
  return openSupportCase({
    channel: 'PLAYGROUND',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at,
  })
}

function message(caseId: string, body: string, sentAt: Date) {
  return addCaseMessage({
    caseId,
    direction: 'INBOUND',
    from: 'pat@example.com',
    subject: 'Note',
    body,
    sentAt,
    outcome: null,
  })
}

async function request(
  caseId: string,
  status: ChangeRequestStatus,
  createdAt: Date
): Promise<ChangeRequest> {
  const row = await db.one(
    sql`${insert(changeRequests, {
      caseId,
      submissionId: null,
      kind: 'REVIEW',
      proposed: {},
      summary: `${status} at ${createdAt.toISOString()}`,
      reason: 'test',
      status,
      createdAt,
    })} RETURNING ${selectAll(changeRequests)}`
  )
  if (!row) throw new Error('no change request')
  return row
}

describe('findSupportCase', () => {
  it('finds the case by id and nothing for another id', async () => {
    const opened = await openCase()
    await openCase()

    expect(await findSupportCase(opened.id)).toEqual(opened)
    expect(await findSupportCase('missing')).toBeNull()
  })
})

describe('addCaseMessage and listCaseMessages', () => {
  it('stores each message and lists only that case’s messages, oldest first', async () => {
    const one = await openCase()
    const other = await openCase()
    const later = await message(one.id, 'second', new Date('2026-12-01T16:00:00.000Z'))
    const earlier = await message(one.id, 'first', new Date('2026-12-01T15:00:00.000Z'))
    await message(other.id, 'elsewhere', new Date('2026-12-01T15:30:00.000Z'))

    expect(earlier).toEqual({
      id: expect.any(String),
      caseId: one.id,
      direction: 'INBOUND',
      from: 'pat@example.com',
      subject: 'Note',
      body: 'first',
      sentAt: new Date('2026-12-01T15:00:00.000Z'),
      outcome: null,
      writtenBy: null,
      templateId: null,
      createdAt: expect.any(Date),
    })
    expect(await listCaseMessages(one.id)).toEqual([earlier, later])
  })

  it('orders messages sent at the same moment by when they were stored, whatever the insert order', async () => {
    const opened = await openCase()
    const stored = async (body: string, createdAt: string) => {
      const row = await db.one(
        sql`${insert(supportCaseMessages, {
          caseId: opened.id,
          direction: 'OUTBOUND',
          from: 'Agent',
          subject: 'Re: Note',
          body,
          sentAt: at,
          outcome: null,
          createdAt: new Date(createdAt),
        })} RETURNING ${selectAll(supportCaseMessages)}`
      )
      if (!row) throw new Error('no message')
      return row
    }
    const second = await stored('second', '2026-12-01T15:00:02.000Z')
    const first = await stored('first', '2026-12-01T15:00:01.000Z')

    expect(await listCaseMessages(opened.id)).toEqual([first, second])
  })

  it('refuses a message on a case that does not exist', async () => {
    await expect(message('missing', 'hi', at)).rejects.toThrow()
  })
})

describe('listChangeRequests', () => {
  it('lists requests in that status only, oldest first', async () => {
    const opened = await openCase()
    const newer = await request(opened.id, 'PENDING', new Date('2026-12-02T10:00:00.000Z'))
    const older = await request(opened.id, 'PENDING', new Date('2026-12-01T10:00:00.000Z'))
    await request(opened.id, 'APPROVED', new Date('2026-12-01T09:00:00.000Z'))

    expect(await listChangeRequests('PENDING')).toEqual([older, newer])
  })
})

describe('listCaseChangeRequests', () => {
  it('lists that case’s requests only, oldest first', async () => {
    const one = await openCase()
    const other = await openCase()
    const newer = await request(one.id, 'APPROVED', new Date('2026-12-02T10:00:00.000Z'))
    const older = await request(one.id, 'PENDING', new Date('2026-12-01T10:00:00.000Z'))
    await request(other.id, 'PENDING', new Date('2026-12-01T09:00:00.000Z'))

    expect(await listCaseChangeRequests(one.id)).toEqual([older, newer])
  })
})

describe('check constraints', () => {
  it('refuses a request kind outside the list', async () => {
    const opened = await openCase()
    await expect(
      db.one(
        sql`${insert(changeRequests, {
          caseId: opened.id,
          submissionId: null,
          kind: 'OTHER' as 'REVIEW',
          proposed: {},
          summary: 's',
          reason: 'r',
          status: 'PENDING',
        })} RETURNING ${selectAll(changeRequests)}`
      )
    ).rejects.toThrow(/change_requests_kind_check/)
  })
})

describe('listDecidedChangeRequests', () => {
  it('lists approved and declined requests, last decided first, up to the limit', async () => {
    const opened = await openCase()
    const decide = async (status: ChangeRequestStatus, decidedAt: string) => {
      const row = await request(opened.id, status, new Date('2026-12-01T15:00:00.000Z'))
      await db.affected(
        sql`UPDATE change_requests SET ${set(changeRequests, { decidedBy: 'doc', decidedAt: new Date(decidedAt) })} WHERE id = ${row.id}`
      )
      return { ...row, decidedBy: 'doc', decidedAt: new Date(decidedAt) }
    }
    const approved = await decide('APPROVED', '2026-12-02T15:00:00.000Z')
    const declined = await decide('DECLINED', '2026-12-03T15:00:00.000Z')
    const oldest = await decide('HANDLED', '2026-12-01T16:00:00.000Z')
    await request(opened.id, 'PENDING', new Date('2026-12-04T15:00:00.000Z'))
    await request(opened.id, 'NEEDS_INFO', new Date('2026-12-04T15:00:00.000Z'))

    expect(await listDecidedChangeRequests(10)).toEqual([declined, approved, oldest])
    expect(await listDecidedChangeRequests(2)).toEqual([declined, approved])
  })
})

describe('findChangeRequest', () => {
  it('finds one request by id', async () => {
    const opened = await openCase()
    const wanted = await request(opened.id, 'PENDING', at)
    await request(opened.id, 'PENDING', at)

    expect(await findChangeRequest(wanted.id)).toEqual(wanted)
    expect(await findChangeRequest('missing')).toBeNull()
  })
})

describe('listReplacedDrafts', () => {
  it("lists one case's replaced drafts, oldest replacement first", async () => {
    const opened = await openCase()
    const other = await openCase()
    const draft = (caseId: string, body: string, minute: number, draftMinute = 0) =>
      db.one(
        sql`${insert(replacedDrafts, {
          caseId,
          subject: 'Re: Note',
          body,
          templateId: null,
          draftedAt: new Date(at.getTime() + draftMinute * 60_000),
          replacedAt: new Date(at.getTime() + minute * 60_000),
          reason: 'REDRAFTED',
          replacedBy: null,
        })} RETURNING ${selectAll(replacedDrafts)}`
      )
    const second = await draft(opened.id, 'second', 2)
    const first = await draft(opened.id, 'first', 1)
    const tieLate = await draft(opened.id, 'tie late', 3, 2)
    const tieEarly = await draft(opened.id, 'tie early', 3, 1)
    await draft(other.id, 'elsewhere', 0)

    expect(await listReplacedDrafts(opened.id)).toEqual([first, second, tieEarly, tieLate])
  })
})

describe('listOpenChangeRequestsForSubmission and listOpenCasesForSubmission', () => {
  it('lists only undecided change requests and open cases linked to a submission, oldest first', async () => {
    const subA = await seedSubmission(
      { status: SubmissionStatus.APPROVED, refund: 'none' },
      { email: 'a@example.com' }
    )
    const subB = await seedSubmission(
      { status: SubmissionStatus.APPROVED, refund: 'none' },
      { email: 'b@example.com' }
    )
    const earlier = new Date(at.getTime() + 60_000)
    const later = new Date(at.getTime() + 120_000)
    const openLaterA = await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'a@example.com',
      submissionId: subA.id,
      at: later,
    })
    const openEarlyA = await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'a@example.com',
      submissionId: subA.id,
      at: earlier,
    })
    const closedA = await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'a@example.com',
      submissionId: subA.id,
      at,
    })
    await closeCase(closedA.id, { at, by: 'doc@example.test' })
    await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'b@example.com',
      submissionId: subB.id,
      at,
    })

    const insertForSub = async (
      caseId: string,
      submissionId: string,
      status: ChangeRequestStatus,
      createdAt: Date
    ) => {
      const row = await db.one(
        sql`${insert(changeRequests, {
          caseId,
          submissionId,
          kind: 'DATES',
          proposed: {},
          summary: `${status}`,
          reason: 'r',
          status,
          createdAt,
        })} RETURNING ${selectAll(changeRequests)}`
      )
      if (!row) throw new Error('no change request')
      return row
    }

    const needsInfo = await insertForSub(openEarlyA.id, subA.id, 'NEEDS_INFO', later)
    const pending = await insertForSub(openEarlyA.id, subA.id, 'PENDING', earlier)
    await insertForSub(openEarlyA.id, subA.id, 'APPROVED', at)
    await insertForSub(openEarlyA.id, subA.id, 'DECLINED', at)
    await insertForSub(openEarlyA.id, subA.id, 'HANDLED', at)
    await insertForSub(openEarlyA.id, subB.id, 'PENDING', at)

    expect(await listOpenChangeRequestsForSubmission(subA.id)).toEqual([pending, needsInfo])
    expect(await listOpenCasesForSubmission(subA.id)).toEqual([openEarlyA, openLaterA])
  })
})

describe('listEarlierCases', () => {
  it("lists the patient's newest other cases on the channel inside the window", async () => {
    const minutes = (count: number) => new Date(at.getTime() + count * 60_000)
    const open = (createdAt: Date, patientEmail = 'pat@example.com') =>
      openSupportCase({ channel: 'EMAIL', patientEmail, submissionId: null, at: createdAt })
    await open(minutes(-1))
    const first = await open(minutes(0))
    const second = await open(minutes(1))
    const third = await open(minutes(2))
    const current = await open(minutes(3))
    await open(minutes(4))
    await open(minutes(2), 'other@example.com')
    await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'pat@example.com',
      submissionId: null,
      at: minutes(2),
    })
    const window = {
      patientEmail: 'pat@example.com',
      channel: 'EMAIL' as const,
      since: minutes(0),
      before: minutes(4),
    }

    expect(await listEarlierCases({ ...window, exceptCaseId: current.id, limit: 5 })).toEqual([
      third,
      second,
      first,
    ])
    expect(await listEarlierCases({ ...window, exceptCaseId: null, limit: 2 })).toEqual([
      current,
      third,
    ])
  })
})
