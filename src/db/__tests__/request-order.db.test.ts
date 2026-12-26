import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert } from '../table'
import { changeRequests, supportCases } from '../tables'
import type { ChangeRequest } from '../types'
import { findChangeRequest } from '../support-cases'
import { linkRequestOrder } from '../request-order'
import { seedSubmission } from './seed'

const at = new Date('2026-12-01T15:00:00.000Z')

async function seedRequest(change: Partial<ChangeRequest> = {}): Promise<string> {
  const caseId = randomUUID()
  const id = randomUUID()
  await db.affected(
    sql`${insert(supportCases, { id: caseId, channel: 'EMAIL', patientEmail: 'pat@example.com', status: 'WAITING_DOCTOR', createdAt: at, updatedAt: at })}`
  )
  await db.affected(
    sql`${insert(changeRequests, {
      id,
      caseId,
      kind: 'REFUND',
      submissionId: null,
      proposed: { reason: 'other', orderGuess: true },
      summary: 'Refund',
      reason: 'r',
      status: 'PENDING',
      createdAt: at,
      ...change,
    })}`
  )
  return id
}

const order = async () => (await seedSubmission({ status: 'APPROVED', refund: 'none' })).id

describe('linkRequestOrder', () => {
  it('points only the named requests at the order and stops calling it a guess', async () => {
    const to = await order()
    const [first, second, other] = [await seedRequest(), await seedRequest(), await seedRequest()]

    expect((await linkRequestOrder([first, second], { from: null, to })).sort()).toEqual(
      [first, second].sort()
    )

    expect(await findChangeRequest(first)).toMatchObject({
      submissionId: to,
      proposed: { reason: 'other' },
    })
    expect(await findChangeRequest(other)).toMatchObject({
      submissionId: null,
      proposed: { orderGuess: true },
    })
  })

  it('moves a request off the wrong order, and refuses when the order changed since it was shown', async () => {
    const [wrong, right, late] = [await order(), await order(), await order()]
    const id = await seedRequest({ submissionId: wrong })

    expect(await linkRequestOrder([id], { from: null, to: right })).toEqual([])
    expect(await linkRequestOrder([id], { from: wrong, to: right })).toEqual([id])
    expect(await linkRequestOrder([id], { from: wrong, to: late })).toEqual([])
    expect((await findChangeRequest(id))?.submissionId).toBe(right)
  })

  it('never changes a decided request, and still links one that waits on the patient', async () => {
    const to = await order()
    const approved = await seedRequest({ status: 'APPROVED' })
    const declined = await seedRequest({ status: 'DECLINED' })
    const asked = await seedRequest({ status: 'NEEDS_INFO' })
    const pending = await seedRequest()

    const linked = await linkRequestOrder([approved, declined, asked, pending], { from: null, to })

    expect(linked.sort()).toEqual([asked, pending].sort())
  })
})
