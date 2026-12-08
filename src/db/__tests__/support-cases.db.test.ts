import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll } from '../table'
import { changeRequests, supportCaseMessages } from '../tables'
import {
  addCaseMessage,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listChangeRequests,
  setMessageOutcome,
} from '../support-cases'
import { openSupportCase } from '../support-case-lifecycle'
import type { ChangeRequest, ChangeRequestStatus } from '../types'

const at = new Date('2026-12-01T15:00:00.000Z')

function openCase() {
  return openSupportCase({ channel: 'PLAYGROUND', submissionId: null, at })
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
      createdAt: expect.any(Date),
    })
    expect(await listCaseMessages(one.id)).toEqual([earlier, later])
  })

  it('refuses a message on a case that does not exist', async () => {
    await expect(message('missing', 'hi', at)).rejects.toThrow()
  })
})

describe('setMessageOutcome', () => {
  it('sets the outcome on that message only', async () => {
    const opened = await openCase()
    const target = await message(opened.id, 'target', at)
    const bystander = await message(opened.id, 'bystander', new Date('2026-12-01T16:00:00.000Z'))

    const updated = await setMessageOutcome(target.id, { toJason: { reason: 'no workflow' } })

    expect(updated).toEqual({ ...target, outcome: { toJason: { reason: 'no workflow' } } })
    expect(
      await db.rows(
        sql`SELECT ${selectAll(supportCaseMessages)} FROM support_case_messages ORDER BY sent_at`
      )
    ).toEqual([updated, bystander])
  })

  it('returns null for a message that does not exist', async () => {
    expect(await setMessageOutcome('missing', {})).toBeNull()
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
