import { describe, expect, it } from 'vitest'
import { PANEL_ORDERS, loadPatientPanel } from '../patient-panel'
import { db } from '../pool'
import { sql } from '../sql'
import { createInboundSupportTicket, takeOver } from '../sms-support-lifecycle'
import { closeCase, openSupportCase } from '../support-case-lifecycle'
import { set } from '../table'
import { smsSupportTickets } from '../tables'
import type { Submission } from '../types'
import { seedSubmission } from './seed'

const START = new Date('2026-12-01T15:00:00.000Z').getTime()
const DAY = 24 * 60 * 60 * 1000

function day(n: number): Date {
  return new Date(START + n * DAY)
}

async function order(n: number, overrides: Partial<Submission> = {}) {
  return seedSubmission(
    { status: 'APPROVED', refund: 'none' },
    { email: 'pat@example.com', createdAt: day(n), ...overrides }
  )
}

async function caseFor(email: string, n: number) {
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: email,
    submissionId: null,
    at: day(n),
  })
  return { id: opened.id, patientEmail: email, status: opened.status, createdAt: day(n) }
}

async function ticket(phoneE164: string, n: number, submissionId?: string) {
  const created = await createInboundSupportTicket({
    phoneE164,
    submissionId,
    lastInboundAt: day(n),
  })
  await db.affected(
    sql`UPDATE sms_support_tickets SET ${set(smsSupportTickets, { createdAt: day(n) })} WHERE id = ${created.id}`
  )
  return {
    id: created.id,
    phoneE164,
    status: created.status,
    category: created.category,
    createdAt: day(n),
  }
}

const panelOrder = (submission: Submission) => ({
  id: submission.id,
  email: submission.email,
  status: submission.status,
  createdAt: submission.createdAt,
  notePurpose: submission.notePurpose,
  firstDayOff: submission.firstDayOff,
  lastDayOff: submission.lastDayOff,
  smsPhoneE164: submission.smsPhoneE164,
})

describe('loadPatientPanel', () => {
  it('lists the orders under the email or the same name and birth date, newest first', async () => {
    const own = await order(1, { smsPhoneE164: '+15555550100' })
    const sameIdentity = await order(3, {
      email: 'Pat.Work@example.com',
      patientFirstName: 'JOHN',
      patientLastName: 'doe',
      smsPhoneE164: '+15555550199',
    })
    const ownUpper = await order(2, { email: 'PAT@example.com', smsPhoneE164: '+15555550100' })
    await order(4, { email: 'twin@example.com', patientDateOfBirth: new Date('1991-05-15') })
    await order(5, { email: 'sib@example.com', patientFirstName: 'Jane' })
    await order(6, { email: 'cousin@example.com', patientLastName: 'Roe' })

    const panel = await loadPatientPanel('pat@example.com')

    expect(panel.orders).toEqual([sameIdentity, ownUpper, own].map(panelOrder))
    expect(panel.otherEmails).toEqual(['Pat.Work@example.com'])
    expect(panel.phones).toEqual(['+15555550199', '+15555550100'])
  })

  it('keeps at most the newest orders', async () => {
    for (let n = 0; n <= PANEL_ORDERS; n++) await order(n)

    const panel = await loadPatientPanel('pat@example.com')

    expect(panel.orders).toHaveLength(PANEL_ORDERS)
    expect(panel.orders[0].createdAt).toEqual(day(PANEL_ORDERS))
  })

  it('lists open email cases under any of the patient emails, newest first', async () => {
    await order(1, { email: 'pat@example.com' })
    await order(2, { email: 'pat.work@example.com' })
    const own = await caseFor('PAT@example.com', 1)
    const work = await caseFor('pat.work@example.com', 2)
    const closed = await caseFor('pat@example.com', 3)
    await closeCase(closed.id, { at: day(4), by: 'doc@example.com' })
    await caseFor('stranger@example.com', 5)

    const panel = await loadPatientPanel('pat@example.com')

    expect(panel.openCases).toEqual([work, own])
  })

  it('lists open text tickets on a linked phone or a linked order, newest first', async () => {
    const linked = await order(1, { smsPhoneE164: '+15555550100' })
    const byPhone = await ticket('+15555550100', 1)
    const byOrder = await ticket('+15555550177', 2, linked.id)
    const closed = await ticket('+15555550100', 3)
    await takeOver('closeByAdmin', closed.id, { at: day(3), lastError: 'test' })
    await ticket('+15555550999', 4)

    const panel = await loadPatientPanel('pat@example.com')

    expect(panel.openSmsTickets).toEqual([byOrder, byPhone])
  })

  it('returns an empty panel for an email with no orders', async () => {
    await order(1)
    await ticket('+15555550100', 1)

    expect(await loadPatientPanel('nobody@example.com')).toEqual({
      email: 'nobody@example.com',
      otherEmails: [],
      phones: [],
      orders: [],
      openCases: [],
      openSmsTickets: [],
    })
  })
})
