import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll, set } from '../table'
import { changeRequests, supportCaseMessages, supportCases } from '../tables'
import { addCaseMessage, findSupportCase } from '../support-cases'
import {
  decideChangeRequest,
  describeRefusal,
  openSupportCase,
  recordAgentTurn,
  transitionCase,
  type AgentTurn,
  type CaseTransition,
  type RequestTransition,
} from '../support-case-lifecycle'
import type { ChangeRequestStatus, SupportCaseStatus } from '../types'

const openedAt = new Date('2026-12-01T15:00:00.000Z')
const at = new Date('2026-12-01T15:05:00.000Z')

async function caseIn(status: SupportCaseStatus) {
  const opened = await openSupportCase({ channel: 'EMAIL', submissionId: 'sub-1', at: openedAt })
  if (status === 'OPEN') return opened
  await db.affected(
    sql`UPDATE support_cases SET ${set(supportCases, { status, updatedAt: openedAt })} WHERE id = ${opened.id}`
  )
  return { ...opened, status }
}

async function inbound(caseId: string) {
  return addCaseMessage({
    caseId,
    direction: 'INBOUND',
    from: 'pat@example.com',
    subject: 'Where is my note?',
    body: 'Please resend it.',
    sentAt: openedAt,
    outcome: null,
  })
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
  it('opens a case in OPEN with its channel and submission', async () => {
    const opened = await openSupportCase({ channel: 'PLAYGROUND', submissionId: null, at })

    expect(opened).toEqual({
      id: expect.any(String),
      channel: 'PLAYGROUND',
      status: 'OPEN',
      submissionId: null,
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
  const active: SupportCaseStatus[] = ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN']

  describe.each(steps)('%s', (step, to) => {
    it.each(active)(`moves a %s case to ${to} and stamps updated_at`, async (from) => {
      const target = await caseIn(from)
      const bystander = await caseIn(from)

      const moved = await transitionCase(step, target.id, { at })

      expect(moved).toEqual({ ok: true, value: { ...target, status: to, updatedAt: at } })
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it('refuses a CLOSED case and leaves it alone', async () => {
      const closed = await caseIn('CLOSED')

      expect(await transitionCase(step, closed.id, { at })).toEqual({
        ok: false,
        refusal: { reason: 'status', status: 'CLOSED' },
      })
      expect(await findSupportCase(closed.id)).toEqual(closed)
    })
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
        submissionId: 'sub-1',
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

describe('recordAgentTurn', () => {
  const reply = {
    from: 'support@example.com',
    subject: 'Re: Where is my note?',
    body: 'We have resent your note.',
    sentAt: at,
  }
  const outcome = { reply: 'note_resent' }

  function turn(caseInbound: string, change: Partial<AgentTurn> = {}): AgentTurn {
    return {
      at,
      inboundId: caseInbound,
      outcome,
      reply,
      request: null,
      step: 'reopen',
      ...change,
    }
  }

  it('stores the reply with its outcome and moves the case', async () => {
    const opened = await caseIn('WAITING_PATIENT')
    const received = await inbound(opened.id)

    const recorded = await recordAgentTurn(opened.id, turn(received.id))

    const message = {
      id: expect.any(String),
      caseId: opened.id,
      direction: 'OUTBOUND',
      ...reply,
      outcome,
      createdAt: expect.any(Date),
    }
    expect(recorded).toEqual({
      ok: true,
      value: {
        supportCase: { ...opened, status: 'OPEN', updatedAt: at },
        message,
        request: null,
      },
    })
    expect(await allMessages()).toEqual([received, message])
    expect(await allRequests()).toEqual([])
  })

  it('puts the outcome on the inbound message when there is no reply', async () => {
    const opened = await caseIn('OPEN')
    const received = await inbound(opened.id)
    const request = {
      kind: 'REVIEW' as const,
      submissionId: null,
      proposed: {},
      summary: 'Needs a person',
      reason: 'no workflow',
    }

    const recorded = await recordAgentTurn(
      opened.id,
      turn(received.id, { reply: null, request, step: 'awaitDoctor' })
    )

    const created = {
      id: expect.any(String),
      caseId: opened.id,
      ...request,
      status: 'PENDING',
      decidedBy: null,
      decidedAt: null,
      createdAt: at,
    }
    expect(recorded).toEqual({
      ok: true,
      value: {
        supportCase: { ...opened, status: 'WAITING_DOCTOR', updatedAt: at },
        message: { ...received, outcome },
        request: created,
      },
    })
    expect(await allMessages()).toEqual([{ ...received, outcome }])
    expect(await allRequests()).toEqual([created])
  })

  it('writes nothing when the case refuses the move', async () => {
    const closed = await caseIn('CLOSED')
    const received = await inbound(closed.id)

    const recorded = await recordAgentTurn(
      closed.id,
      turn(received.id, {
        request: {
          kind: 'REVIEW',
          submissionId: null,
          proposed: {},
          summary: 's',
          reason: 'r',
        },
      })
    )

    expect(recorded).toEqual({ ok: false, refusal: { reason: 'status', status: 'CLOSED' } })
    expect(await allMessages()).toEqual([received])
    expect(await allRequests()).toEqual([])
    expect(await findSupportCase(closed.id)).toEqual(closed)
  })

  it('refuses when the inbound message to annotate does not exist', async () => {
    const opened = await caseIn('OPEN')

    expect(await recordAgentTurn(opened.id, turn('missing', { reply: null }))).toEqual({
      ok: false,
      refusal: { reason: 'missing' },
    })
    expect(await findSupportCase(opened.id)).toEqual(opened)
  })
})

describe('describeRefusal', () => {
  it('names each refusal', () => {
    expect(describeRefusal({ reason: 'missing' })).toBe('the row was not found')
    expect(describeRefusal({ reason: 'status', status: 'CLOSED' })).toBe('the status is CLOSED')
    expect(describeRefusal({ reason: 'stale' })).toBe('the row changed while the write ran')
  })
})
