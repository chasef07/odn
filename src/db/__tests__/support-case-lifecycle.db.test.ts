import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll, set } from '../table'
import { changeRequests, supportCaseMessages, supportCases } from '../tables'
import { findSupportCase } from '../support-cases'
import { seedSubmission } from './seed'
import {
  decideChangeRequest,
  describeRefusal,
  openSupportCase,
  recordCaseTurn,
  transitionCase,
  type CaseTurn,
  type CaseTransition,
  type RequestTransition,
} from '../support-case-lifecycle'
import type { ChangeRequestStatus, SupportCaseStatus } from '../types'

const openedAt = new Date('2026-12-01T15:00:00.000Z')
const at = new Date('2026-12-01T15:05:00.000Z')

async function caseIn(status: SupportCaseStatus) {
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at: openedAt,
  })
  if (status === 'OPEN') return opened
  await db.affected(
    sql`UPDATE support_cases SET ${set(supportCases, { status, updatedAt: openedAt })} WHERE id = ${opened.id}`
  )
  return { ...opened, status }
}

async function allMessages() {
  return db.rows(
    sql`SELECT ${selectAll(supportCaseMessages)} FROM support_case_messages ORDER BY sent_at`
  )
}

async function allRequests() {
  return db.rows(sql`SELECT ${selectAll(changeRequests)} FROM change_requests`)
}

describe('openSupportCase', () => {
  it('refuses a submission that does not exist', async () => {
    await expect(
      openSupportCase({
        channel: 'EMAIL',
        patientEmail: 'pat@example.com',
        submissionId: 'missing',
        at,
      })
    ).rejects.toThrow(/support_cases_submission_id_fkey/)
  })

  it('opens a case in OPEN with its channel, patient and submission', async () => {
    const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })
    const opened = await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: 'pat@example.com',
      submissionId: submission.id,
      at,
    })

    expect(opened).toEqual({
      id: expect.any(String),
      channel: 'PLAYGROUND',
      status: 'OPEN',
      patientEmail: 'pat@example.com',
      submissionId: submission.id,
      createdAt: at,
      updatedAt: at,
    })
    expect(await findSupportCase(opened.id)).toEqual(opened)
  })
})

describe('transitionCase', () => {
  const steps: [CaseTransition, SupportCaseStatus][] = [
    ['reopen', 'OPEN'],
    ['awaitPatient', 'WAITING_PATIENT'],
    ['awaitDoctor', 'WAITING_DOCTOR'],
  ]
  const active: SupportCaseStatus[] = ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR']

  describe.each(steps)('%s', (step, to) => {
    it.each(active)(`moves a %s case to ${to} and stamps updated_at`, async (from) => {
      const target = await caseIn(from)
      const bystander = await caseIn(from)

      const moved = await transitionCase(step, target.id, { at })

      expect(moved).toEqual({ ok: true, value: { ...target, status: to, updatedAt: at } })
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it.each(['CLOSED', 'NEEDS_HUMAN'] as const)(
      'refuses a %s case and leaves it alone',
      async (status) => {
        const held = await caseIn(status)

        expect(await transitionCase(step, held.id, { at })).toEqual({
          ok: false,
          refusal: { reason: 'status', status },
        })
        expect(await findSupportCase(held.id)).toEqual(held)
      }
    )
  })

  it('refuses a case that does not exist', async () => {
    await caseIn('OPEN')

    expect(await transitionCase('reopen', 'missing', { at })).toEqual({
      ok: false,
      refusal: { reason: 'missing' },
    })
  })
})

describe('decideChangeRequest', () => {
  async function requestIn(status: ChangeRequestStatus) {
    const opened = await caseIn('WAITING_DOCTOR')
    const row = await db.one(
      sql`${insert(changeRequests, {
        caseId: opened.id,
        submissionId: null,
        kind: 'DATES',
        proposed: { endDate: '2026-12-10' },
        summary: 'Extend to Dec 10',
        reason: 'patient asked',
        status,
        createdAt: openedAt,
      })} RETURNING ${selectAll(changeRequests)}`
    )
    if (!row) throw new Error('no request')
    return row
  }

  const decisions: [
    RequestTransition,
    ChangeRequestStatus,
    ChangeRequestStatus[],
    ChangeRequestStatus[],
  ][] = [
    ['approve', 'APPROVED', ['PENDING', 'NEEDS_INFO'], ['APPROVED', 'DECLINED']],
    ['decline', 'DECLINED', ['PENDING', 'NEEDS_INFO'], ['APPROVED', 'DECLINED']],
    ['needInfo', 'NEEDS_INFO', ['PENDING'], ['NEEDS_INFO', 'APPROVED', 'DECLINED']],
  ]

  describe.each(decisions)('%s', (step, to, admitted, refused) => {
    it.each(admitted)(`moves a %s request to ${to} and records who and when`, async (from) => {
      const target = await requestIn(from)
      const bystander = await requestIn(from)

      const decided = await decideChangeRequest(step, target.id, { at, decidedBy: 'doc-1' })

      expect(decided).toEqual({
        ok: true,
        value: { ...target, status: to, decidedBy: 'doc-1', decidedAt: at },
      })
      expect(await allRequests()).toContainEqual(bystander)
    })

    it.each(refused)('refuses a %s request and leaves it alone', async (from) => {
      const target = await requestIn(from)

      expect(await decideChangeRequest(step, target.id, { at, decidedBy: 'doc-1' })).toEqual({
        ok: false,
        refusal: { reason: 'status', status: from },
      })
      expect(await allRequests()).toEqual([target])
    })
  })

  it('refuses a request that does not exist', async () => {
    await requestIn('PENDING')

    expect(await decideChangeRequest('approve', 'missing', { at, decidedBy: 'doc-1' })).toEqual({
      ok: false,
      refusal: { reason: 'missing' },
    })
  })
})

describe('recordCaseTurn', () => {
  const inboundFields = {
    from: 'Pat <pat@example.com>',
    subject: 'Where is my note?',
    body: 'Please resend it.',
    sentAt: openedAt,
  }
  const reply = {
    from: 'support@example.com',
    subject: 'Re: Where is my note?',
    body: 'We have resent your note.',
    sentAt: at,
  }
  const outcome = { reply: 'note_resent' }
  const dates = {
    kind: 'DATES' as const,
    submissionId: null,
    proposed: { endDate: '2026-12-10' },
    summary: 'Extend to Dec 10',
    reason: 'patient asked',
  }

  function turn(change: Partial<CaseTurn> = {}): CaseTurn {
    return { at, inbound: inboundFields, outcome, reply, request: null, step: 'reopen', ...change }
  }

  async function requestOn(caseId: string, status: ChangeRequestStatus) {
    const row = await db.one(
      sql`${insert(changeRequests, { ...dates, caseId, status, createdAt: openedAt })} RETURNING ${selectAll(changeRequests)}`
    )
    if (!row) throw new Error('no request')
    return row
  }

  const inboundRow = (caseId: string, withOutcome: boolean) => ({
    id: expect.any(String),
    caseId,
    direction: 'INBOUND',
    ...inboundFields,
    outcome: withOutcome ? outcome : null,
    createdAt: expect.any(Date),
  })
  const replyRow = (caseId: string) => ({
    id: expect.any(String),
    caseId,
    direction: 'OUTBOUND',
    ...reply,
    outcome,
    createdAt: expect.any(Date),
  })
  const created = (caseId: string, request: object) => ({
    id: expect.any(String),
    caseId,
    status: 'PENDING',
    decidedBy: null,
    decidedAt: null,
    createdAt: at,
    ...request,
  })

  it('opens a case for the patient and stores both messages and the request', async () => {
    const recorded = await recordCaseTurn(
      { open: { channel: 'PLAYGROUND', patientEmail: 'pat@example.com', submissionId: null } },
      turn({ request: dates, step: 'awaitDoctor' })
    )

    const caseId = recorded.supportCase.id
    expect(recorded).toEqual({
      supportCase: {
        id: caseId,
        channel: 'PLAYGROUND',
        status: 'WAITING_DOCTOR',
        patientEmail: 'pat@example.com',
        submissionId: null,
        createdAt: at,
        updatedAt: at,
      },
      inbound: inboundRow(caseId, false),
      reply: replyRow(caseId),
      request: created(caseId, dates),
      move: { kind: 'moved' },
    })
    expect(await allMessages()).toEqual([recorded.inbound, recorded.reply])
    expect(await allRequests()).toEqual([recorded.request])
  })

  it('puts the outcome on the inbound message when there is no reply', async () => {
    const opened = await caseIn('WAITING_PATIENT')

    const recorded = await recordCaseTurn({ caseId: opened.id }, turn({ reply: null }))

    expect(recorded).toEqual({
      supportCase: { ...opened, status: 'OPEN', updatedAt: at },
      inbound: inboundRow(opened.id, true),
      reply: null,
      request: null,
      move: { kind: 'moved' },
    })
    expect(await allMessages()).toEqual([recorded.inbound])
  })

  it('keeps the turn and reports the refusal when the case is closed', async () => {
    const closed = await caseIn('CLOSED')

    const recorded = await recordCaseTurn({ caseId: closed.id }, turn({ request: dates }))

    expect(recorded).toEqual({
      supportCase: closed,
      inbound: inboundRow(closed.id, false),
      reply: replyRow(closed.id),
      request: created(closed.id, dates),
      move: { kind: 'refused', refusal: { reason: 'status', status: 'CLOSED' } },
    })
    expect(await findSupportCase(closed.id)).toEqual(closed)
    expect(await allMessages()).toHaveLength(2)
  })

  it('holds a NEEDS_HUMAN case and queues a REVIEW instead of the turn request', async () => {
    const held = await caseIn('NEEDS_HUMAN')

    const recorded = await recordCaseTurn(
      { caseId: held.id },
      turn({ request: dates, step: 'awaitDoctor' })
    )

    const review = {
      kind: 'REVIEW',
      submissionId: null,
      proposed: { queued: 'DATES', endDate: '2026-12-10' },
      summary: 'Extend to Dec 10',
      reason: 'patient wrote while the case is NEEDS_HUMAN',
    }
    expect(recorded).toEqual({
      supportCase: held,
      inbound: inboundRow(held.id, false),
      reply: replyRow(held.id),
      request: created(held.id, review),
      move: { kind: 'held', status: 'NEEDS_HUMAN' },
    })
    expect(await findSupportCase(held.id)).toEqual(held)
    expect(await allRequests()).toEqual([recorded.request])
  })

  it('keeps the submission of the turn request on the held REVIEW', async () => {
    const held = await caseIn('NEEDS_HUMAN')
    const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })

    const recorded = await recordCaseTurn(
      { caseId: held.id },
      turn({ request: { ...dates, submissionId: submission.id } })
    )

    expect(recorded.request).toMatchObject({ kind: 'REVIEW', submissionId: submission.id })
  })

  it('summarises a held turn without a request by its subject', async () => {
    const held = await caseIn('NEEDS_HUMAN')

    const recorded = await recordCaseTurn({ caseId: held.id }, turn())

    expect(recorded.request).toEqual(
      created(held.id, {
        kind: 'REVIEW',
        submissionId: null,
        proposed: {},
        summary: 'Where is my note?',
        reason: 'patient wrote while the case is NEEDS_HUMAN',
      })
    )
  })

  it('adds no request to a NEEDS_HUMAN case that already has one pending', async () => {
    const held = await caseIn('NEEDS_HUMAN')
    const pending = await requestOn(held.id, 'PENDING')

    const recorded = await recordCaseTurn({ caseId: held.id }, turn({ request: dates }))

    expect(recorded.request).toBeNull()
    expect(recorded.move).toEqual({ kind: 'held', status: 'NEEDS_HUMAN' })
    expect(await allRequests()).toEqual([pending])
  })

  it('holds a WAITING_DOCTOR case while a request on it is PENDING', async () => {
    const waiting = await caseIn('WAITING_DOCTOR')
    const pending = await requestOn(waiting.id, 'PENDING')

    const recorded = await recordCaseTurn({ caseId: waiting.id }, turn({ step: 'reopen' }))

    expect(recorded.move).toEqual({ kind: 'held', status: 'WAITING_DOCTOR' })
    expect(recorded.request).toBeNull()
    expect(await findSupportCase(waiting.id)).toEqual(waiting)
    expect(await allRequests()).toEqual([pending])
    expect(await allMessages()).toHaveLength(2)
  })

  it.each(['NEEDS_INFO', 'APPROVED', 'DECLINED'] as const)(
    'moves a WAITING_DOCTOR case whose only request is %s',
    async (status) => {
      const waiting = await caseIn('WAITING_DOCTOR')
      await requestOn(waiting.id, status)

      const recorded = await recordCaseTurn({ caseId: waiting.id }, turn({ request: dates }))

      expect(recorded.move).toEqual({ kind: 'moved' })
      expect(recorded.supportCase.status).toBe('OPEN')
      expect(recorded.request).toEqual(created(waiting.id, dates))
    }
  )

  it('moves a WAITING_DOCTOR case when only another case has a pending request', async () => {
    const waiting = await caseIn('WAITING_DOCTOR')
    const other = await caseIn('WAITING_DOCTOR')
    await requestOn(other.id, 'PENDING')

    const recorded = await recordCaseTurn({ caseId: waiting.id }, turn())

    expect(recorded.move).toEqual({ kind: 'moved' })
    expect(await findSupportCase(other.id)).toEqual(other)
  })

  it('writes nothing when a write fails part way', async () => {
    await expect(
      recordCaseTurn(
        { open: { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId: null } },
        turn({ request: { ...dates, submissionId: 'missing' } })
      )
    ).rejects.toThrow(/change_requests_submission_id_fkey/)

    expect(await db.rows(sql`SELECT ${selectAll(supportCases)} FROM support_cases`)).toEqual([])
    expect(await allMessages()).toEqual([])
  })

  it('throws for a case that does not exist and writes nothing', async () => {
    await caseIn('OPEN')

    await expect(recordCaseTurn({ caseId: 'missing' }, turn())).rejects.toThrow('does not exist')
    expect(await allMessages()).toEqual([])
  })
})

describe('describeRefusal', () => {
  it('names each refusal', () => {
    expect(describeRefusal({ reason: 'missing' })).toBe('the row was not found')
    expect(describeRefusal({ reason: 'status', status: 'CLOSED' })).toBe('the status is CLOSED')
    expect(describeRefusal({ reason: 'stale' })).toBe('the row changed while the write ran')
  })
})
