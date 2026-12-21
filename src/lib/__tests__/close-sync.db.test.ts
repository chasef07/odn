import { describe, expect, it, vi } from 'vitest'
import { seedSubmission } from '@/db/__tests__/seed'
import { listLinkedCloses } from '@/db/close-links'
import {
  findSupportTicketDetail,
  linkSmsMessageToSupportTicket,
  upsertInboundSmsMessage,
} from '@/db/sms-support'
import { createInboundSupportTicket, transition } from '@/db/sms-support-lifecycle'
import { findSupportCase } from '@/db/support-cases'
import { closeCase, openSupportCase, recordCaseTurn } from '@/db/support-case-lifecycle'
import { SubmissionStatus } from '@/db/types'
import { SMS_SUPPORT_STATUS } from '@/lib/sms-support-types'
import { SAME_REQUEST_QUESTION, syncClosedRequests, type SameRequestJudge } from '../close-sync'

const PHONE = '+15551234567'
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

const approved = { status: SubmissionStatus.APPROVED, refund: 'none' } as const

function after(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms)
}

async function ticketFor(phone = PHONE, submissionId?: string) {
  return createInboundSupportTicket({ phoneE164: phone, submissionId, lastInboundAt: new Date() })
}

async function textOn(ticketId: string, body: string, id: string) {
  await upsertInboundSmsMessage({
    providerMessageId: id,
    submissionId: undefined,
    to: '+15550001111',
    from: PHONE,
    body,
    providerStatus: 'received',
    receivedAt: new Date(),
  })
  await linkSmsMessageToSupportTicket(id, { supportTicketId: ticketId, submissionId: null })
}

async function closedEmailCase(patientEmail: string, submissionId: string | null, closedAt: Date) {
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail,
    submissionId,
    at: after(closedAt, -HOUR),
  })
  const closed = await closeCase(opened.id, { at: closedAt, by: 'doc@example.com' })
  if (!closed.ok) throw new Error('close failed')
  return closed.value
}

async function ticketStatus(id: string) {
  return (await findSupportTicketDetail(id))?.status
}

function judgeSaying(probability: number) {
  return vi.fn<SameRequestJudge>(async () => probability)
}

describe('SAME_REQUEST_QUESTION', () => {
  it('warns the judge that a name alone can belong to two people', () => {
    expect(SAME_REQUEST_QUESTION.instructions).toContain(
      'A name alone can belong to two different people: when state.matchedOn is name, answer yes only if the conversations themselves show the same order, dates or details.'
    )
  })
})

describe('syncClosedRequests', () => {
  it('closes the open SMS ticket on the phone of the closed email case order, and records why on both sides', async () => {
    const order = await seedSubmission(approved, {
      email: 'pat@example.com',
      phone: '(555) 123-4567',
    })
    const ticket = await ticketFor()
    await textOn(ticket.id, 'Where is my note?', 'msg-1')
    const closedAt = after(new Date(), MINUTE)
    const source = await closedEmailCase('PAT@example.com', null, closedAt)
    const judge = judgeSaying(0.93)
    const now = after(closedAt, MINUTE)

    const summary = await syncClosedRequests({ now: () => now, judge })

    expect(summary).toEqual({ checked: 1, closed: 1, held: 0, different: 0, failed: 0 })
    expect(judge).toHaveBeenCalledWith({
      sms: { topic: null, messages: ['Where is my note?'] },
      email: { topic: null, messages: [] },
      matchedOn: 'phone',
    })
    expect(await findSupportTicketDetail(ticket.id)).toMatchObject({
      status: 'CLOSED',
      closedAt: now,
      adminSummary: `Closed automatically: email case ${source.id} was closed and is about the same request (matched on phone, 93% sure). Return it to CSR if this is wrong.`,
    })
    expect(order.email).toBe('pat@example.com')
    expect(await listLinkedCloses(source.id)).toMatchObject([
      { targetId: ticket.id, outcome: 'CLOSED', matchedOn: 'PHONE', sameRequest: 93 },
    ])
    expect(await listLinkedCloses(ticket.id)).toMatchObject([
      { targetId: source.id, outcome: 'LINKED', matchedOn: 'PHONE', sameRequest: 93 },
    ])

    const again = await syncClosedRequests({ now: () => after(now, MINUTE), judge })
    expect(again).toEqual({ checked: 0, closed: 0, held: 0, different: 0, failed: 0 })
    expect(judge).toHaveBeenCalledTimes(1)
  })

  it.each([null, 'OTHER'] as const)(
    'closes a NEEDS_CSR ticket of only menu input (category %s) as a general help request, without the judge',
    async (category) => {
      await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
      const ticket = await ticketFor()
      await textOn(ticket.id, 'Help', 'msg-1')
      await textOn(ticket.id, ' 2 ', 'msg-2')
      const escalated = await transition('escalate', ticket.id, {
        at: new Date(),
        from: 'OPEN',
        category,
        adminSummary: 'Customer asked for help.',
        collectedData: {},
      })
      expect(escalated).toMatchObject({ ok: true, value: { status: 'NEEDS_CSR' } })
      const closedAt = after(new Date(), MINUTE)
      const source = await closedEmailCase('pat@example.com', null, closedAt)
      const judge = judgeSaying(0)
      const now = after(closedAt, MINUTE)

      const summary = await syncClosedRequests({ now: () => now, judge })

      expect(summary).toMatchObject({ checked: 1, closed: 1 })
      expect(judge).not.toHaveBeenCalled()
      expect(await findSupportTicketDetail(ticket.id)).toMatchObject({
        status: 'CLOSED',
        adminSummary: `Closed automatically: email case ${source.id} was closed, and this text ticket was only a general request for help (matched on phone). Return it to CSR if this is wrong.`,
      })
      expect(await listLinkedCloses(source.id)).toMatchObject([
        { targetId: ticket.id, outcome: 'CLOSED', matchedOn: 'PHONE', sameRequest: null },
      ])
    }
  )

  it('still asks the judge about a menu-only ticket that picked a category', async () => {
    await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
    const ticket = await ticketFor()
    await textOn(ticket.id, '1', 'msg-1')
    await transition('escalate', ticket.id, {
      at: new Date(),
      from: 'OPEN',
      category: 'REFUND',
      adminSummary: 'Refund requested',
      collectedData: {},
    })
    const closedAt = after(new Date(), MINUTE)
    await closedEmailCase('pat@example.com', null, closedAt)
    const judge = judgeSaying(0.2)

    await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge })

    expect(judge).toHaveBeenCalledWith(
      expect.objectContaining({ sms: { topic: 'REFUND: Refund requested', messages: ['1'] } })
    )
    expect(await ticketStatus(ticket.id)).toBe('NEEDS_CSR')
  })

  it('tells the judge the menu category is the main signal', () => {
    expect(SAME_REQUEST_QUESTION.instructions).toContain(
      'Treat the topic as the main signal of what the text ticket is about, because the texts are often only menu numbers or "Help".'
    )
  })

  it('matches on the phone of the ticket against the order of the email case', async () => {
    const order = await seedSubmission(approved, {
      email: 'order@example.com',
      phone: '555-123-4567',
    })
    const ticket = await ticketFor()
    const closedAt = after(new Date(), MINUTE)
    const source = await closedEmailCase('someone-else@example.com', order.id, closedAt)

    await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge: judgeSaying(0.9) })

    expect(await ticketStatus(ticket.id)).toBe('CLOSED')
    expect(await listLinkedCloses(source.id)).toMatchObject([{ matchedOn: 'PHONE' }])
  })

  it('matches on the full name on the two orders', async () => {
    const emailOrder = await seedSubmission(approved, {
      email: 'one@example.com',
      phone: '(555) 999-0000',
      patientFirstName: 'Ada',
      patientLastName: 'Lovelace',
    })
    const smsOrder = await seedSubmission(approved, {
      email: 'two@example.com',
      phone: '(555) 888-0000',
      patientFirstName: ' ada ',
      patientLastName: 'LOVELACE',
    })
    const ticket = await ticketFor('+15557770000', smsOrder.id)
    await textOn(ticket.id, 'Where is my note?', 'msg-real')
    const closedAt = after(new Date(), MINUTE)
    const source = await closedEmailCase('one@example.com', emailOrder.id, closedAt)
    const judge = judgeSaying(0.9)

    await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge })

    expect(judge).toHaveBeenCalledWith(expect.objectContaining({ matchedOn: 'name' }))

    expect(await ticketStatus(ticket.id)).toBe('CLOSED')
    expect(await listLinkedCloses(source.id)).toMatchObject([{ matchedOn: 'NAME' }])
  })

  it('never matches on a placeholder name', async () => {
    const emailOrder = await seedSubmission(approved, {
      email: 'one@example.com',
      phone: '(555) 999-0000',
      patientFirstName: 'Test',
      patientLastName: 'Patient',
    })
    const smsOrder = await seedSubmission(approved, {
      email: 'two@example.com',
      phone: '(555) 888-0000',
      patientFirstName: 'Test',
      patientLastName: 'Patient',
    })
    const ticket = await ticketFor('+15557770000', smsOrder.id)
    const closedAt = after(new Date(), MINUTE)
    await closedEmailCase('one@example.com', emailOrder.id, closedAt)
    const judge = judgeSaying(1)

    await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge })

    expect(judge).not.toHaveBeenCalled()
    expect(await ticketStatus(ticket.id)).toBe('OPEN')
  })

  it('leaves the ticket open when the judge is not sure it is the same request', async () => {
    await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
    const ticket = await ticketFor()
    await textOn(ticket.id, 'Where is my note?', 'msg-real')
    const closedAt = after(new Date(), MINUTE)
    await closedEmailCase('pat@example.com', null, closedAt)

    const summary = await syncClosedRequests({
      now: () => after(closedAt, MINUTE),
      judge: judgeSaying(0.795),
    })

    expect(summary).toMatchObject({ checked: 1, closed: 0, different: 1 })
    expect(await ticketStatus(ticket.id)).toBe('OPEN')
  })

  it('never asks the judge about another patient', async () => {
    await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
    const stranger = await ticketFor('+15550000000')
    const closedAt = after(new Date(), MINUTE)
    await closedEmailCase('pat@example.com', null, closedAt)
    const judge = judgeSaying(1)

    const summary = await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge })

    expect(summary).toMatchObject({ checked: 1, closed: 0 })
    expect(judge).not.toHaveBeenCalled()
    expect(await ticketStatus(stranger.id)).toBe('OPEN')
  })

  it('leaves a ticket opened after the email closed, and one idle for more than 72 hours', async () => {
    await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
    const ticket = await ticketFor()
    const judge = judgeSaying(1)

    const before = after(new Date(), -MINUTE)
    await closedEmailCase('pat@example.com', null, before)
    await syncClosedRequests({ now: () => after(before, 2 * MINUTE), judge })
    expect(await ticketStatus(ticket.id)).toBe('OPEN')

    const later = after(new Date(), 73 * HOUR)
    await closedEmailCase('pat@example.com', null, later)
    await syncClosedRequests({ now: () => after(later, MINUTE), judge })
    expect(await ticketStatus(ticket.id)).toBe('OPEN')
    expect(judge).not.toHaveBeenCalled()
  })

  it('closes the open email case when the SMS ticket closes, unless it waits on a decision', async () => {
    const order = await seedSubmission(approved, {
      email: 'pat@example.com',
      phone: '(555) 123-4567',
    })
    const openedAt = new Date()
    const free = await openSupportCase({
      channel: 'EMAIL',
      patientEmail: 'pat@example.com',
      submissionId: null,
      at: openedAt,
    })
    const waiting = await recordCaseTurn(
      { open: { channel: 'EMAIL', patientEmail: 'other@example.com', submissionId: order.id } },
      {
        at: openedAt,
        inbound: {
          from: 'other@example.com',
          subject: 'Refund',
          body: 'Refund please',
          sentAt: openedAt,
        },
        outcome: null,
        reply: null,
        request: {
          kind: 'REFUND',
          submissionId: order.id,
          summary: 'Refund',
          reason: 'asked',
          proposed: {},
        },
        step: 'awaitDoctor',
        draft: false,
        reopen: true,
        answers: true,
      }
    )
    const ticket = await ticketFor(PHONE, order.id)
    await textOn(ticket.id, 'Where is my note?', 'msg-real')
    const closedAt = after(new Date(), MINUTE)
    const closed = await transition('closeByAdmin', ticket.id, { at: closedAt })
    expect(closed.ok).toBe(true)
    const judge = judgeSaying(0.95)

    const summary = await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge })

    expect(summary).toEqual({ checked: 1, closed: 1, held: 1, different: 0, failed: 0 })
    expect(await findSupportCase(free.id)).toMatchObject({ status: 'CLOSED' })
    expect(await findSupportCase(waiting.supportCase.id)).toMatchObject({
      status: 'WAITING_DOCTOR',
    })
    expect(judge).toHaveBeenCalledWith({
      sms: { topic: null, messages: ['Where is my note?'] },
      email: { topic: null, messages: ['Refund please', 'Request: Refund'] },
      matchedOn: 'email',
    })
  })

  it('records nothing when the judge fails, so the next run tries again', async () => {
    await seedSubmission(approved, { email: 'pat@example.com', phone: '(555) 123-4567' })
    const ticket = await ticketFor()
    await textOn(ticket.id, 'Where is my note?', 'msg-real')
    const closedAt = after(new Date(), MINUTE)
    await closedEmailCase('pat@example.com', null, closedAt)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn<SameRequestJudge>(async () => {
      throw new Error('model down')
    })

    const summary = await syncClosedRequests({ now: () => after(closedAt, MINUTE), judge: failing })
    expect(summary).toMatchObject({ checked: 0, failed: 1 })
    expect(errors).toHaveBeenCalled()
    errors.mockRestore()

    await syncClosedRequests({ now: () => after(closedAt, 2 * MINUTE), judge: judgeSaying(0.9) })
    expect(await ticketStatus(ticket.id)).toBe(SMS_SUPPORT_STATUS.CLOSED)
  })
})
