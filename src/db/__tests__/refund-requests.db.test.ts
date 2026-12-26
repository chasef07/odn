import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { listOpenRefundRequests } from '../refund-requests'
import { sql } from '../sql'
import { insert } from '../table'
import { changeRequests, supportCases } from '../tables'
import type { ChangeRequest } from '../types'
import { seedSubmission } from './seed'

const at = (hour: number) => new Date(`2026-12-01T0${hour}:00:00.000Z`)

async function seedRequest(
  patientEmail: string,
  change: Partial<ChangeRequest> = {}
): Promise<string> {
  const caseId = randomUUID()
  const id = randomUUID()
  await db.affected(
    sql`${insert(supportCases, { id: caseId, channel: 'EMAIL', patientEmail, status: 'WAITING_DOCTOR', createdAt: at(1), updatedAt: at(1) })}`
  )
  await db.affected(
    sql`${insert(changeRequests, {
      id,
      caseId,
      kind: 'REFUND',
      submissionId: null,
      proposed: {},
      summary: 'Refund',
      reason: 'r',
      status: 'PENDING',
      createdAt: at(1),
      ...change,
    })}`
  )
  return id
}

describe('listOpenRefundRequests', () => {
  it('finds undecided refunds of the patient or the order on any case, oldest first', async () => {
    const order = (await seedSubmission({ status: 'MAYBE', refund: 'none' })).id
    const newer = await seedRequest('Pat@Example.com', { createdAt: at(3), status: 'NEEDS_INFO' })
    const older = await seedRequest('other-address@example.com', {
      createdAt: at(2),
      submissionId: order,
    })
    await seedRequest('stranger@example.com')
    await seedRequest('pat@example.com', { kind: 'DATES' })
    await seedRequest('pat@example.com', { status: 'APPROVED' })

    const found = await listOpenRefundRequests('pat@example.com', [order])

    expect(found.map((request) => request.id)).toEqual([older, newer])
  })
})
