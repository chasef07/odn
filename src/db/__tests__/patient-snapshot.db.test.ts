import { describe, expect, it } from 'vitest'
import {
  SNAPSHOT_CASES,
  SNAPSHOT_ORDERS,
  SNAPSHOT_REPLIES,
  loadPatientSnapshot,
} from '../patient-snapshot'
import { db } from '../pool'
import { sql } from '../sql'
import { addCaseMessage } from '../support-cases'
import { openSupportCase } from '../support-case-lifecycle'
import { insert } from '../table'
import { changeRequests, submissions } from '../tables'
import { PASSED_TO_TEAM } from '../types'
import type { ChangeRequestKind, ChangeRequestStatus, Submission } from '../types'

const SENDER = 'pat.example@example.com'
const START = new Date('2026-12-01T15:00:00.000Z').getTime()
const HOUR = 60 * 60 * 1000

function hour(n: number): Date {
  return new Date(START + n * HOUR)
}

async function seedOrder(id: string, overrides: Partial<Submission> = {}) {
  await db.affected(
    sql`${insert(submissions, {
      id,
      stripePaymentIntentId: `pi_${id}`,
      status: 'PENDING_REVIEW',
      state: 'CA',
      recipient: 'Employer',
      patientFirstName: 'Pat',
      patientLastName: 'Example',
      patientDateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
      email: SENDER,
      phone: '5555550100',
      notePurpose: 'work',
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
      absenceReason: 'illness',
      createdAt: hour(0),
      ...overrides,
    })}`
  )
}

async function openCase(at: Date, patientEmail = SENDER) {
  return openSupportCase({ channel: 'PLAYGROUND', patientEmail, submissionId: null, at })
}

async function seedRequest(
  caseId: string,
  status: ChangeRequestStatus,
  at: Date,
  kind: ChangeRequestKind = 'DATES'
) {
  await db.affected(
    sql`${insert(changeRequests, {
      caseId,
      submissionId: null,
      kind,
      proposed: {},
      summary: `${kind} ${status}`,
      reason: 'test',
      status,
      createdAt: at,
    })}`
  )
}

async function seedMessage(caseId: string, direction: 'INBOUND' | 'OUTBOUND', at: Date) {
  return addCaseMessage({
    caseId,
    direction,
    from: direction === 'INBOUND' ? SENDER : 'OnlineDoctorNote Support',
    subject: 'Re: My note',
    body: `${direction} at ${at.toISOString()}`,
    sentAt: at,
    outcome: null,
  })
}

describe('loadPatientSnapshot', () => {
  it('lists only the sender orders, matched without regard to case, newest first', async () => {
    await seedOrder('older', {
      createdAt: hour(1),
      status: 'MAYBE',
      maybeReason: 'MORE_INFO_NEEDED',
    })
    await seedOrder('newer', { createdAt: hour(2), email: 'PAT.Example@example.com' })
    await seedOrder('someone-else', { createdAt: hour(3), email: 'other@example.com' })

    const snapshot = await loadPatientSnapshot(SENDER)

    expect(snapshot.email).toBe(SENDER)
    expect(snapshot.orders.map((order) => order.id)).toEqual(['newer', 'older'])
    expect(snapshot.orders[1]).toMatchObject({
      status: 'MAYBE',
      maybeReason: 'MORE_INFO_NEEDED',
      notePurpose: 'work',
      state: 'CA',
    })
    expect(snapshot.openCases).toEqual([])
  })

  it('keeps only the newest orders', async () => {
    for (let n = 0; n <= SNAPSHOT_ORDERS; n++) await seedOrder(`order-${n}`, { createdAt: hour(n) })
    const { orders } = await loadPatientSnapshot(SENDER)
    expect(orders).toHaveLength(SNAPSHOT_ORDERS)
    expect(orders[0].id).toBe(`order-${SNAPSHOT_ORDERS}`)
  })

  it('lists open cases of the sender, newest first, without closed or other cases', async () => {
    const older = await openCase(hour(1))
    const newer = await openCase(hour(2))
    const closed = await openCase(hour(3))
    await db.affected(
      sql`UPDATE support_cases SET status = 'CLOSED', closed_at = now() WHERE id = ${closed.id}`
    )
    await openCase(hour(4), 'other@example.com')

    const { openCases } = await loadPatientSnapshot(SENDER.toUpperCase())

    expect(openCases.map((found) => found.id)).toEqual([newer.id, older.id])
    expect(openCases[0]).toMatchObject({ status: 'OPEN', createdAt: hour(2) })
  })

  it('keeps only the newest open cases', async () => {
    for (let n = 0; n <= SNAPSHOT_CASES; n++) await openCase(hour(n))
    const { openCases } = await loadPatientSnapshot(SENDER)
    expect(openCases).toHaveLength(SNAPSHOT_CASES)
    expect(openCases[0].createdAt).toEqual(hour(SNAPSHOT_CASES))
  })

  it('attaches each case its open requests, oldest first, and no decided ones', async () => {
    const mine = await openCase(hour(1))
    const other = await openCase(hour(2), 'other@example.com')
    await seedRequest(mine.id, 'PENDING', hour(4), 'REFUND')
    await seedRequest(mine.id, 'NEEDS_INFO', hour(3), 'FORM')
    await seedRequest(mine.id, 'APPROVED', hour(5))
    await seedRequest(mine.id, 'DECLINED', hour(6))
    await seedRequest(other.id, 'PENDING', hour(7))

    const [found] = (await loadPatientSnapshot(SENDER)).openCases

    expect(found.openRequests).toEqual([
      {
        caseId: mine.id,
        submissionId: null,
        kind: 'FORM',
        status: 'NEEDS_INFO',
        summary: 'FORM NEEDS_INFO',
        createdAt: hour(3),
      },
      {
        caseId: mine.id,
        submissionId: null,
        kind: 'REFUND',
        status: 'PENDING',
        summary: 'REFUND PENDING',
        createdAt: hour(4),
      },
    ])
  })

  it('attaches each case its newest outbound replies only', async () => {
    const mine = await openCase(hour(1))
    const other = await openCase(hour(0), 'other@example.com')
    await seedMessage(mine.id, 'INBOUND', hour(2))
    const first = await seedMessage(mine.id, 'OUTBOUND', hour(3))
    const second = await seedMessage(mine.id, 'OUTBOUND', hour(4))
    await seedMessage(other.id, 'OUTBOUND', hour(5))

    const [found] = (await loadPatientSnapshot(SENDER)).openCases

    expect(found.lastReplies).toEqual(
      [second, first].map(({ caseId, from, subject, sentAt }) => ({
        caseId,
        from,
        subject,
        sentAt,
      }))
    )
  })

  it("does not let another patient's newer replies crowd out the sender's", async () => {
    const mine = await openCase(hour(0))
    const other = await openCase(hour(0), 'other@example.com')
    const reply = await seedMessage(mine.id, 'OUTBOUND', hour(1))
    for (let n = 2; n <= SNAPSHOT_REPLIES + 2; n++) await seedMessage(other.id, 'OUTBOUND', hour(n))
    const [found] = (await loadPatientSnapshot(SENDER)).openCases
    expect(found.lastReplies.map((message) => message.sentAt)).toEqual([reply.sentAt])
  })

  it('leaves out the line that the team has the message, so the last real reply shows', async () => {
    const mine = await openCase(hour(1))
    const reply = await seedMessage(mine.id, 'OUTBOUND', hour(2))
    await addCaseMessage({
      caseId: mine.id,
      direction: 'OUTBOUND',
      from: 'OnlineDoctorNote Support',
      subject: 'Re: My note',
      body: 'The team has it.',
      sentAt: hour(3),
      outcome: null,
      templateId: PASSED_TO_TEAM,
    })

    const [found] = (await loadPatientSnapshot(SENDER)).openCases

    expect(found.lastReplies.map((message) => message.sentAt)).toEqual([reply.sentAt])
  })

  it('keeps only the newest replies across the open cases', async () => {
    const mine = await openCase(hour(0))
    for (let n = 1; n <= SNAPSHOT_REPLIES + 1; n++) await seedMessage(mine.id, 'OUTBOUND', hour(n))
    const [found] = (await loadPatientSnapshot(SENDER)).openCases
    expect(found.lastReplies).toHaveLength(SNAPSHOT_REPLIES)
    expect(found.lastReplies[0].sentAt).toEqual(hour(SNAPSHOT_REPLIES + 1))
  })
})
