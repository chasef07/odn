import { describe, expect, it } from 'vitest'
import {
  SMS_SUPPORT_SOURCE,
  SMS_SUPPORT_STATE,
  SMS_SUPPORT_STATUS,
  type SmsSupportStatus,
} from '@/lib/sms-support-types'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll, type Patch } from '../table'
import {
  changeRequests,
  closeLinks,
  smsMessages,
  smsSupportTickets,
  supportCaseMessages,
  supportCases,
} from '../tables'
import type {
  ChangeRequestStatus,
  CloseLink,
  SmsSupportTicket,
  SupportCase,
  SupportCaseStatus,
} from '../types'
import { findSupportCase } from '../support-cases'
import {
  closeLinked,
  findPatientSubmissions,
  listCaseTexts,
  listLinkedCloses,
  listOpenEmailCases,
  listOpenTickets,
  listTicketTexts,
  listUncheckedCloses,
  recordCloseCheck,
  type ClosedRequest,
  type OpenRequest,
} from '../close-links'
import { seedSubmission } from './seed'

const PHONE = '+15551234567'
const T0 = new Date('2026-12-18T15:00:00.000Z')
const T1 = new Date('2026-12-19T15:00:00.000Z')
const T2 = new Date('2026-12-20T15:00:00.000Z')
const T3 = new Date('2026-12-21T15:00:00.000Z')
const NOW = new Date('2026-12-21T16:00:00.000Z')

const paid = { status: 'APPROVED', refund: 'none' } as const

async function seedTicket(patch: Patch<SmsSupportTicket> = {}): Promise<SmsSupportTicket> {
  const row = await db.one(
    sql`${insert(smsSupportTickets, {
      phoneE164: PHONE,
      status: SMS_SUPPORT_STATUS.OPEN,
      state: SMS_SUPPORT_STATE.INTRO_MENU,
      source: SMS_SUPPORT_SOURCE.INBOUND_SMS,
      createdAt: T1,
      updatedAt: T1,
      ...patch,
    })} RETURNING ${selectAll(smsSupportTickets)}`
  )
  if (!row) throw new Error('no ticket')
  return row
}

async function seedCase(patch: Patch<SupportCase> = {}): Promise<SupportCase> {
  const row = await db.one(
    sql`${insert(supportCases, {
      channel: 'EMAIL',
      status: 'OPEN',
      patientEmail: 'pat@example.com',
      createdAt: T1,
      updatedAt: T1,
      ...patch,
    })} RETURNING ${selectAll(supportCases)}`
  )
  if (!row) throw new Error('no case')
  return row
}

async function check(source: ClosedRequest, sourceClosedAt = source.closedAt) {
  await recordCloseCheck(
    { ...source, closedAt: sourceClosedAt },
    { targetId: null, outcome: 'NONE', matchedOn: null, sameRequest: null },
    NOW
  )
}

async function allLinks(): Promise<CloseLink[]> {
  return db.rows(sql`SELECT ${selectAll(closeLinks)} FROM close_links ORDER BY outcome`)
}

function topicOf(row: SmsSupportTicket): string | null {
  return [row.category, row.adminSummary].filter(Boolean).join(': ') || null
}

function closedCase(row: SupportCase): ClosedRequest {
  return {
    channel: 'EMAIL',
    id: row.id,
    email: row.patientEmail,
    phone: null,
    submissionId: row.submissionId,
    topic: null,
    category: null,
    closedAt: row.closedAt ?? T2,
  }
}

function closedTicket(row: SmsSupportTicket): ClosedRequest {
  return {
    channel: 'SMS',
    id: row.id,
    email: null,
    phone: row.phoneE164,
    submissionId: row.submissionId,
    topic: topicOf(row),
    category: row.category,
    closedAt: row.closedAt ?? T2,
  }
}

function openTicket(row: SmsSupportTicket): OpenRequest {
  return {
    channel: 'SMS',
    id: row.id,
    email: null,
    phone: row.phoneE164,
    submissionId: row.submissionId,
    topic: topicOf(row),
    category: row.category,
  }
}

function openCase(row: SupportCase): OpenRequest {
  return {
    channel: 'EMAIL',
    id: row.id,
    email: row.patientEmail,
    phone: null,
    submissionId: row.submissionId,
    topic: null,
    category: null,
  }
}

describe('listUncheckedCloses', () => {
  it('lists email cases and SMS tickets closed since the cut-off that no check covers, oldest first', async () => {
    const lateCase = await seedCase({ status: 'CLOSED', closedAt: T3 })
    const ticket = await seedTicket({
      status: SMS_SUPPORT_STATUS.CLOSED,
      closedAt: T2,
      category: 'REFUND',
      adminSummary: 'Refund requested',
    })
    await seedCase({ status: 'CLOSED', closedAt: T0 })
    await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T0 })
    await seedCase({ status: 'OPEN' })
    await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR, closedAt: T3 })
    await seedCase({ channel: 'PLAYGROUND', status: 'CLOSED', closedAt: T3 })

    expect(await listUncheckedCloses(T2)).toEqual([closedTicket(ticket), closedCase(lateCase)])
  })

  it('includes a close at the cut-off', async () => {
    const found = await seedCase({ status: 'CLOSED', closedAt: T2 })
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T2 })

    expect(await listUncheckedCloses(T2)).toEqual([closedCase(found), closedTicket(ticket)])
  })

  it('does not let a check of a later close cover an earlier one', async () => {
    const found = await seedCase({ status: 'CLOSED', closedAt: T2 })
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T2 })
    await check(closedCase(found), T3)
    await check(closedTicket(ticket), T3)

    expect(await listUncheckedCloses(T1)).toEqual([closedCase(found), closedTicket(ticket)])
  })

  it('skips a close a check already covers, but not an earlier close of the same request', async () => {
    const checkedCase = await seedCase({ status: 'CLOSED', closedAt: T2 })
    const checkedTicket = await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T2 })
    const reclosedCase = await seedCase({ status: 'CLOSED', closedAt: T3 })
    const reclosedTicket = await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T3 })
    await check(closedCase(checkedCase))
    await check(closedTicket(checkedTicket))
    await check(closedCase(reclosedCase), T2)
    await check(closedTicket(reclosedTicket), T2)
    await check({ ...closedTicket(reclosedTicket), id: reclosedCase.id, channel: 'SMS' })
    await check({ ...closedCase(reclosedCase), id: reclosedTicket.id, channel: 'EMAIL' })

    expect(await listUncheckedCloses(T1)).toEqual([
      closedCase(reclosedCase),
      closedTicket(reclosedTicket),
    ])
  })
})

describe('listOpenTickets', () => {
  const window = { openedBy: T2, activeSince: T1 }

  it('lists conversing tickets opened by the close and active since the cut-off, oldest first', async () => {
    const waiting = await seedTicket({
      status: SMS_SUPPORT_STATUS.WAITING_CUSTOMER,
      createdAt: T2,
      updatedAt: T3,
      category: 'REFUND',
    })
    const open = await seedTicket({
      status: SMS_SUPPORT_STATUS.OPEN,
      createdAt: T0,
      adminSummary: 'Asked about dates',
    })
    const csr = await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR, createdAt: T1 })
    for (const status of [
      SMS_SUPPORT_STATUS.RUNNING_AUTOMATION,
      SMS_SUPPORT_STATUS.CLOSED,
    ] as SmsSupportStatus[]) {
      await seedTicket({ status })
    }
    await seedTicket({ createdAt: T3, updatedAt: T3 })
    await seedTicket({ createdAt: T0, updatedAt: T0 })

    expect(await listOpenTickets(window)).toEqual([
      openTicket(open),
      openTicket(csr),
      openTicket(waiting),
    ])
  })
})

describe('listOpenEmailCases', () => {
  const window = { openedBy: T2, activeSince: T1 }

  it('lists open email cases opened by the close and active since the cut-off, oldest first', async () => {
    const statuses: SupportCaseStatus[] = [
      'OPEN',
      'WAITING_PATIENT',
      'WAITING_DOCTOR',
      'NEEDS_HUMAN',
    ]
    const late = await seedCase({ status: 'NEEDS_HUMAN', createdAt: T2, updatedAt: T3 })
    const listed = [] as SupportCase[]
    for (const status of statuses) listed.push(await seedCase({ status, createdAt: T0 }))
    await seedCase({ status: 'CLOSED', closedAt: T2 })
    await seedCase({ channel: 'PLAYGROUND' })
    await seedCase({ createdAt: T3, updatedAt: T3 })
    await seedCase({ createdAt: T0, updatedAt: T0 })

    expect(await listOpenEmailCases(window)).toEqual([...listed, late].map(openCase))
  })
})

describe('findPatientSubmissions', () => {
  it('finds orders by id, by email in any case, and by either phone', async () => {
    const byId = await seedSubmission(paid, { email: 'a@example.com', phone: '1' })
    const byEmail = await seedSubmission(paid, { email: 'Pat@Example.com', phone: '2' })
    const bySmsPhone = await seedSubmission(paid, {
      email: 'b@example.com',
      phone: '3',
      smsPhoneE164: PHONE,
    })
    const byTenDigits = await seedSubmission(paid, {
      email: 'c@example.com',
      phone: '(555) 123-4567',
    })
    const byElevenDigits = await seedSubmission(paid, {
      email: 'd@example.com',
      phone: '1 555 123 4567',
    })
    await seedSubmission(paid, { email: 'other@example.com', phone: '(555) 000-0000' })

    const found = await findPatientSubmissions({
      ids: [byId.id],
      emails: ['PAT@example.com'],
      phones: [PHONE],
    })

    const pick = (row: typeof byId) => ({
      id: row.id,
      email: row.email,
      phone: row.phone,
      smsPhoneE164: row.smsPhoneE164,
      patientFirstName: row.patientFirstName,
      patientLastName: row.patientLastName,
    })
    expect(found).toEqual([byId, byEmail, bySmsPhone, byTenDigits, byElevenDigits].map(pick))
    expect(await findPatientSubmissions({ ids: [], emails: [], phones: [] })).toEqual([])
  })
})

describe('listTicketTexts', () => {
  it('reads the patient texts on the ticket, oldest first', async () => {
    const ticket = await seedTicket()
    const other = await seedTicket()
    const message = (supportTicketId: string, direction: string, body: string, createdAt: Date) =>
      db.affected(
        sql`${insert(smsMessages, { supportTicketId, type: 'INBOUND', direction, body, createdAt, updatedAt: createdAt })}`
      )
    await message(ticket.id, 'inbound', 'second', T2)
    await message(ticket.id, 'inbound', 'first', T1)
    await message(ticket.id, 'outbound', 'our reply', T1)
    await message(other.id, 'inbound', 'other ticket', T1)

    expect(await listTicketTexts(ticket.id)).toEqual(['first', 'second'])
  })
})

describe('listCaseTexts', () => {
  it('reads the patient emails on the case, oldest first, then its requests, oldest first', async () => {
    const found = await seedCase()
    const other = await seedCase()
    const message = (
      caseId: string,
      direction: 'INBOUND' | 'OUTBOUND',
      body: string,
      sentAt: Date
    ) =>
      db.affected(
        sql`${insert(supportCaseMessages, { caseId, direction, from: 'pat@example.com', subject: 'Help', body, sentAt, createdAt: sentAt })}`
      )
    const request = (caseId: string, summary: string, createdAt: Date) =>
      db.affected(
        sql`${insert(changeRequests, { kind: 'REFUND', submissionId: null, proposed: {}, summary, reason: 'asked', caseId, status: 'PENDING' as ChangeRequestStatus, createdAt })}`
      )
    await message(found.id, 'INBOUND', 'second', T2)
    await message(found.id, 'INBOUND', 'first', T1)
    await message(found.id, 'OUTBOUND', 'our reply', T1)
    await message(other.id, 'INBOUND', 'other case', T1)
    await request(found.id, 'Refund later', T2)
    await request(found.id, 'Refund', T1)
    await request(other.id, 'Other refund', T1)

    expect(await listCaseTexts(found.id)).toEqual([
      'first',
      'second',
      'Request: Refund',
      'Request: Refund later',
    ])
  })
})

describe('recordCloseCheck', () => {
  it('records each check once', async () => {
    const found = await seedCase({ status: 'CLOSED', closedAt: T2 })
    const source = closedCase(found)
    const result = {
      targetId: 't-1',
      outcome: 'DIFFERENT',
      matchedOn: 'PHONE',
      sameRequest: 12,
    } as const

    await recordCloseCheck(source, result, NOW)
    await recordCloseCheck(source, result, NOW)

    expect(await allLinks()).toEqual([
      {
        id: expect.any(String),
        sourceChannel: 'EMAIL',
        sourceId: found.id,
        sourceClosedAt: T2,
        targetId: 't-1',
        outcome: 'DIFFERENT',
        matchedOn: 'PHONE',
        sameRequest: 12,
        createdAt: NOW,
      },
    ])
  })
})

describe('closeLinked', () => {
  const evidence = {
    matchedOn: 'EMAIL',
    sameRequest: 91,
    adminSummary: 'Closed with email case: same request.',
    by: 'close-sync',
    at: NOW,
  } as const

  it('closes a conversing SMS ticket for a closed email case and records both sides', async () => {
    const source = closedCase(await seedCase({ status: 'CLOSED', closedAt: T2 }))
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR })
    const bystander = await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR })

    expect(await closeLinked({ ...evidence, source, target: openTicket(ticket) })).toBe('CLOSED')

    const closedRow = await db.one(
      sql`SELECT ${selectAll(smsSupportTickets)} FROM sms_support_tickets WHERE id = ${ticket.id}`
    )
    expect(closedRow).toMatchObject({
      status: 'CLOSED',
      closedAt: NOW,
      adminSummary: 'Closed with email case: same request.',
    })
    expect(
      await db.one(
        sql`SELECT ${selectAll(smsSupportTickets)} FROM sms_support_tickets WHERE id = ${bystander.id}`
      )
    ).toEqual(bystander)
    const common = { matchedOn: 'EMAIL', sameRequest: 91, createdAt: NOW, id: expect.any(String) }
    expect(await allLinks()).toEqual([
      {
        ...common,
        sourceChannel: 'EMAIL',
        sourceId: source.id,
        sourceClosedAt: T2,
        targetId: ticket.id,
        outcome: 'CLOSED',
      },
      {
        ...common,
        sourceChannel: 'SMS',
        sourceId: ticket.id,
        sourceClosedAt: NOW,
        targetId: source.id,
        outcome: 'LINKED',
      },
    ])
  })

  it('leaves an SMS ticket with a running automation open and records it as held', async () => {
    const source = closedCase(await seedCase({ status: 'CLOSED', closedAt: T2 }))
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.RUNNING_AUTOMATION })

    expect(await closeLinked({ ...evidence, source, target: openTicket(ticket) })).toBe('HELD')

    expect(
      await db.one(
        sql`SELECT ${selectAll(smsSupportTickets)} FROM sms_support_tickets WHERE id = ${ticket.id}`
      )
    ).toEqual(ticket)
    expect(await allLinks()).toMatchObject([
      { sourceId: source.id, targetId: ticket.id, outcome: 'HELD' },
    ])
  })

  it('closes an email case for a closed SMS ticket, and holds one waiting on a decision', async () => {
    const source = closedTicket(
      await seedTicket({ status: SMS_SUPPORT_STATUS.CLOSED, closedAt: T2 })
    )
    const found = await seedCase()
    const waiting = await seedCase({ status: 'WAITING_DOCTOR' })
    await db.affected(
      sql`${insert(changeRequests, { kind: 'REFUND', submissionId: null, proposed: {}, summary: 'Refund', reason: 'asked', caseId: waiting.id, status: 'PENDING', createdAt: T1 })}`
    )

    expect(await closeLinked({ ...evidence, source, target: openCase(found) })).toBe('CLOSED')
    expect(await closeLinked({ ...evidence, source, target: openCase(waiting) })).toBe('HELD')

    expect(await findSupportCase(found.id)).toMatchObject({ status: 'CLOSED', closedAt: NOW })
    expect(await findSupportCase(waiting.id)).toEqual(waiting)
    expect(await allLinks()).toMatchObject([
      { sourceId: source.id, targetId: found.id, outcome: 'CLOSED' },
      { sourceId: source.id, targetId: waiting.id, outcome: 'HELD' },
      { sourceChannel: 'EMAIL', sourceId: found.id, targetId: source.id, outcome: 'LINKED' },
    ])
  })

  it('holds a target another run already closed', async () => {
    const source = closedCase(await seedCase({ status: 'CLOSED', closedAt: T2 }))
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR })
    await closeLinked({ ...evidence, source, target: openTicket(ticket) })

    expect(await closeLinked({ ...evidence, source, target: openTicket(ticket) })).toBe('HELD')
    expect(await allLinks()).toHaveLength(2)
  })

  it('keeps the target open when the close cannot be recorded', async () => {
    const source = closedCase(await seedCase({ status: 'CLOSED', closedAt: T2 }))
    const ticket = await seedTicket({ status: SMS_SUPPORT_STATUS.NEEDS_CSR })
    await db.affected(
      sql`${insert(closeLinks, { sourceChannel: 'EMAIL', sourceId: source.id, sourceClosedAt: T2, targetId: ticket.id, outcome: 'DIFFERENT', matchedOn: 'EMAIL', sameRequest: 10, createdAt: T2 })}`
    )

    await expect(closeLinked({ ...evidence, source, target: openTicket(ticket) })).rejects.toThrow()

    expect(
      await db.one(
        sql`SELECT ${selectAll(smsSupportTickets)} FROM sms_support_tickets WHERE id = ${ticket.id}`
      )
    ).toEqual(ticket)
  })
})

describe('listLinkedCloses', () => {
  it('lists the linked closes recorded on a request, newest first', async () => {
    const insertLink = (sourceId: string, outcome: string, createdAt: Date) =>
      db.affected(
        sql`${insert(closeLinks, { sourceChannel: 'SMS', sourceId, sourceClosedAt: createdAt, targetId: outcome, outcome: outcome as CloseLink['outcome'], matchedOn: 'NAME', sameRequest: 90, createdAt })}`
      )
    await insertLink('r-1', 'LINKED', T1)
    await insertLink('r-1', 'CLOSED', T2)
    await insertLink('r-1', 'DIFFERENT', T3)
    await insertLink('r-1', 'HELD', T3)
    await db.affected(
      sql`${insert(closeLinks, { sourceChannel: 'SMS', sourceId: 'r-1', sourceClosedAt: T3, targetId: null, outcome: 'NONE', matchedOn: null, sameRequest: null, createdAt: T3 })}`
    )
    await insertLink('r-2', 'CLOSED', T3)

    expect(await listLinkedCloses('r-1')).toMatchObject([
      { sourceId: 'r-1', outcome: 'CLOSED', createdAt: T2 },
      { sourceId: 'r-1', outcome: 'LINKED', createdAt: T1 },
    ])
  })
})
