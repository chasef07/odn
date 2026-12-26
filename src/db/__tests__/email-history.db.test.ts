import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { HISTORY_CASES, listOrderEmailCases } from '../email-history'
import { db } from '../pool'
import { sql } from '../sql'
import { insert } from '../table'
import { changeRequests, supportCases } from '../tables'
import { seedSubmission } from './seed'

const day = (date: number) => new Date(`2026-12-${String(date).padStart(2, '0')}T15:00:00.000Z`)

async function seedCase(patientEmail: string, createdAt: Date, submissionId: string | null = null) {
  const id = randomUUID()
  await db.affected(
    sql`${insert(supportCases, { id, channel: 'EMAIL', patientEmail, submissionId, status: 'OPEN', createdAt, updatedAt: createdAt })}`
  )
  return id
}

const order = async () => (await seedSubmission({ status: 'APPROVED', refund: 'none' })).id

describe('listOrderEmailCases', () => {
  it("lists the order's cases first, then the patient's other cases, newest first", async () => {
    const [id, other] = [await order(), await order()]
    const linked = await seedCase('elsewhere@example.com', day(1), id)
    const asked = await seedCase('elsewhere@example.com', day(2))
    const samePerson = await seedCase('PAT@example.com', day(4), other)
    const samePersonOlder = await seedCase('pat@example.com', day(3))
    const stranger = await seedCase('stranger@example.com', day(5), other)
    for (const [caseId, submissionId] of [
      [asked, id],
      [stranger, other],
    ]) {
      await db.affected(
        sql`${insert(changeRequests, { id: randomUUID(), caseId, kind: 'REFUND', submissionId, proposed: {}, summary: 's', reason: 'r', status: 'APPROVED', createdAt: day(5) })}`
      )
    }

    const found = await listOrderEmailCases({ id, email: 'Pat@example.com' })

    expect(found.map((row) => [row.id, row.aboutOrder])).toEqual([
      [asked, true],
      [linked, true],
      [samePerson, false],
      [samePersonOlder, false],
    ])
  })

  it('stops at the newest cases', async () => {
    const id = await order()
    for (let count = 0; count <= HISTORY_CASES; count += 1) {
      await seedCase('pat@example.com', day(count + 1))
    }

    const found = await listOrderEmailCases({ id, email: 'pat@example.com' })

    expect(found).toHaveLength(HISTORY_CASES)
    expect(found[0].createdAt).toEqual(day(HISTORY_CASES + 1))
  })
})
