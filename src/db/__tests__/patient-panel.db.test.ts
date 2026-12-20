import { describe, expect, it } from 'vitest'
import { PANEL_ORDERS, POSSIBLE_MATCH_ORDERS, loadPatientPanel } from '../patient-panel'
import { db } from '../pool'
import { sql } from '../sql'
import { createInboundSupportTicket, takeOver } from '../sms-support-lifecycle'
import { closeCase, openSupportCase } from '../support-case-lifecycle'
import { insert, set } from '../table'
import { changeRequests, smsSupportTickets } from '../tables'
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
  return {
    id: opened.id,
    patientEmail: email,
    status: opened.status,
    createdAt: day(n),
    decisions: 0,
  }
}

async function request(caseId: string, kind: 'DATES' | 'REVIEW', status: 'PENDING' | 'APPROVED') {
  await db.affected(
    sql`${insert(changeRequests, {
      caseId,
      submissionId: null,
      kind,
      proposed: {},
      summary: 's',
      reason: 'r',
      status,
      createdAt: day(1),
    })}`
  )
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
  it("lists this email's orders in any case and the case's linked order, newest first", async () => {
    const own = await order(1, { smsPhoneE164: '+15555550100' })
    const ownUpper = await order(2, { email: 'PAT@example.com', smsPhoneE164: '+15555550100' })
    const linked = await order(3, { email: 'pat.work@example.com', smsPhoneE164: '+15555550199' })
    await order(4, { email: 'stranger@example.com', patientFirstName: 'Sam' })

    const panel = await loadPatientPanel('pat@example.com', linked.id)

    expect(panel.orders).toEqual([linked, ownUpper, own].map(panelOrder))
    expect(panel.phones).toEqual(['+15555550199', '+15555550100'])
    expect(panel.possibleMatch.orders).toEqual([])
  })

  it('keeps at most the newest orders', async () => {
    for (let n = 0; n <= PANEL_ORDERS; n++) await order(n)

    const panel = await loadPatientPanel('pat@example.com', null)

    expect(panel.orders).toHaveLength(PANEL_ORDERS)
    expect(panel.orders[0].createdAt).toEqual(day(PANEL_ORDERS))
    expect(panel.possibleMatch.orders).toEqual([])
  })

  it("lists this email's open cases, newest first, with their open decisions for Jason", async () => {
    const own = await caseFor('PAT@example.com', 1)
    const later = await caseFor('pat@example.com', 2)
    const closed = await caseFor('pat@example.com', 3)
    await closeCase(closed.id, { at: day(4), by: 'doc@example.com' })
    await caseFor('pat.work@example.com', 5)
    await request(own.id, 'DATES', 'PENDING')
    await request(own.id, 'REVIEW', 'PENDING')

    const panel = await loadPatientPanel('pat@example.com', null)

    expect(panel.openCases).toEqual([later, { ...own, decisions: 1 }])
  })

  it('lists open text tickets on a linked phone or a linked order, newest first', async () => {
    const linked = await order(1, { smsPhoneE164: '+15555550100' })
    const byPhone = await ticket('+15555550100', 1)
    const byOrder = await ticket('+15555550177', 2, linked.id)
    const closed = await ticket('+15555550100', 3)
    await takeOver('closeByAdmin', closed.id, { at: day(3), lastError: 'test' })
    await ticket('+15555550999', 4)

    const panel = await loadPatientPanel('pat@example.com', null)

    expect(panel.openSmsTickets).toEqual([byOrder, byPhone])
  })

  it('lists the newest orders under other emails with the same name and birth date as a possible match', async () => {
    const linked = await order(1, { email: 'linked@example.com' })
    await order(2)
    await order(3, { email: 'Pat.Work@example.com' })
    const second = await order(4, { email: 'pat.work@example.com', patientLastName: 'doe' })
    const third = await order(5, { email: 'pat.school@example.com' })
    const newest = await order(6, { email: 'pat.home@example.com', patientFirstName: ' JOHN ' })
    await order(7, { email: 'twin@example.com', patientDateOfBirth: new Date('1991-05-15') })
    await order(8, { email: 'sib@example.com', patientFirstName: 'Jane' })
    await order(9, { email: 'stranger@example.com', patientFirstName: 'Sam' })
    await order(10, { email: 'stranger.too@example.com', patientFirstName: 'Sam' })

    const panel = await loadPatientPanel('pat@example.com', linked.id)

    expect(POSSIBLE_MATCH_ORDERS).toBe(3)
    expect(panel.possibleMatch.orders).toEqual([newest, third, second].map(panelOrder))
    expect(panel.possibleMatch.emails).toEqual([
      'pat.home@example.com',
      'pat.school@example.com',
      'pat.work@example.com',
    ])
  })

  it.each([
    ['an empty first name', { patientFirstName: '  ' }],
    ['a placeholder first name', { patientFirstName: 'Unknown', patientLastName: 'Smith' }],
    ['a placeholder last name', { patientFirstName: 'Pat', patientLastName: 'Unknown' }],
    ['a placeholder name', { patientFirstName: 'Unknown', patientLastName: 'Patient' }],
  ])('looks for no possible match under %s', async (_, name) => {
    await order(1, name)
    await order(2, { email: 'someone@example.com', ...name })

    expect((await loadPatientPanel('pat@example.com', null)).possibleMatch).toEqual({
      emails: [],
      orders: [],
    })
  })

  it('returns an empty panel for an email with no orders', async () => {
    await order(1)
    await ticket('+15555550100', 1)

    expect(await loadPatientPanel('nobody@example.com', null)).toEqual({
      email: 'nobody@example.com',
      phones: [],
      orders: [],
      openCases: [],
      openSmsTickets: [],
      possibleMatch: { emails: [], orders: [] },
    })
  })
})
