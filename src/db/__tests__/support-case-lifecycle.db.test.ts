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
  discardDraft,
  recordTeamReply,
  sendDraft,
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
  const closedAt = status === 'CLOSED' ? openedAt : null
  await db.affected(
    sql`UPDATE support_cases SET ${set(supportCases, { status, closedAt, updatedAt: openedAt })} WHERE id = ${opened.id}`
  )
  return { ...opened, status, closedAt }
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
      draftSubject: null,
      draftBody: null,
      draftedAt: null,
      closedAt: null,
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

  const jasonSteps: [CaseTransition, SupportCaseStatus[], SupportCaseStatus[], object][] = [
    [
      'takeOver',
      ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR'],
      ['NEEDS_HUMAN', 'CLOSED'],
      { status: 'NEEDS_HUMAN' },
    ],
    [
      'handBack',
      ['NEEDS_HUMAN'],
      ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'CLOSED'],
      { status: 'OPEN' },
    ],
    [
      'close',
      ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN'],
      ['CLOSED'],
      { status: 'CLOSED', closedAt: at },
    ],
    [
      'reopenClosed',
      ['CLOSED'],
      ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN'],
      { status: 'OPEN', closedAt: null },
    ],
  ]

  describe.each(jasonSteps)('%s', (step, admitted, refused, written) => {
    it.each(admitted)('moves a %s case and stamps updated_at', async (from) => {
      const target = await caseIn(from)
      const bystander = await caseIn(from)

      expect(await transitionCase(step, target.id, { at })).toEqual({
        ok: true,
        value: { ...target, ...written, updatedAt: at },
      })
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it.each(refused)('refuses a %s case and leaves it alone', async (status) => {
      const held = await caseIn(status)

      expect(await transitionCase(step, held.id, { at })).toEqual({
        ok: false,
        refusal: { reason: 'status', status },
      })
      expect(await findSupportCase(held.id)).toEqual(held)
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
    return {
      at,
      inbound: inboundFields,
      outcome,
      reply,
      request: null,
      step: 'reopen',
      draft: false,
      ...change,
    }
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
    writtenBy: null,
    createdAt: expect.any(Date),
  })
  const replyRow = (caseId: string) => ({
    id: expect.any(String),
    caseId,
    direction: 'OUTBOUND',
    ...reply,
    outcome,
    writtenBy: null,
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
        draftSubject: null,
        draftBody: null,
        draftedAt: null,
        closedAt: null,
        createdAt: at,
        updatedAt: at,
      },
      inbound: inboundRow(caseId, false),
      reply: replyRow(caseId),
      drafted: false,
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
      drafted: false,
      request: null,
      move: { kind: 'moved' },
    })
    expect(await allMessages()).toEqual([recorded.inbound])
  })

  it('reopens a closed case and records the turn', async () => {
    const closed = await caseIn('CLOSED')

    const recorded = await recordCaseTurn({ caseId: closed.id }, turn({ request: dates }))

    expect(recorded).toMatchObject({
      inbound: inboundRow(closed.id, false),
      reply: replyRow(closed.id),
      drafted: false,
      request: created(closed.id, dates),
      move: { kind: 'moved' },
    })
    expect(recorded.supportCase.status).not.toBe('CLOSED')
    expect(recorded.supportCase.closedAt).toBeNull()
    expect(await findSupportCase(closed.id)).toEqual(recorded.supportCase)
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
      drafted: false,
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

describe('drafts', () => {
  const inbound = {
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
  const drafting: CaseTurn = {
    at,
    inbound,
    outcome,
    reply,
    request: null,
    step: 'awaitPatient',
    draft: true,
  }
  const later = new Date('2026-12-01T15:30:00.000Z')

  async function drafted(status: SupportCaseStatus = 'OPEN') {
    const opened = await caseIn(status === 'CLOSED' ? 'OPEN' : status)
    const recorded = await recordCaseTurn({ caseId: opened.id }, drafting)
    if (status === 'CLOSED') await transitionCase('close', opened.id, { at })
    const found = await findSupportCase(opened.id)
    if (!found) throw new Error('no case')
    return { found, recorded }
  }

  it('saves the reply as the case draft, keeps the outcome on the inbound message and still moves', async () => {
    const bystander = await caseIn('OPEN')
    const { found, recorded } = await drafted()

    expect(recorded.reply).toBeNull()
    expect(recorded.drafted).toBe(true)
    expect(recorded.supportCase).toEqual({
      ...found,
      status: 'WAITING_PATIENT',
      draftSubject: reply.subject,
      draftBody: reply.body,
      draftedAt: at,
      updatedAt: at,
    })
    expect(found).toEqual(recorded.supportCase)
    expect(await allMessages()).toEqual([
      expect.objectContaining({ direction: 'INBOUND', outcome }),
    ])
    expect(await findSupportCase(bystander.id)).toEqual(bystander)
  })

  it('returns the drafted case when a held case keeps its status', async () => {
    const { found, recorded } = await drafted('NEEDS_HUMAN')

    expect(recorded.move).toEqual({ kind: 'held', status: 'NEEDS_HUMAN' })
    expect(recorded.supportCase).toEqual(found)
    expect(found).toMatchObject({ status: 'NEEDS_HUMAN', draftBody: reply.body, updatedAt: at })
  })

  it('stores no draft for a turn without a reply', async () => {
    const opened = await caseIn('OPEN')

    const recorded = await recordCaseTurn({ caseId: opened.id }, { ...drafting, reply: null })

    expect(recorded.drafted).toBe(false)
    expect(await findSupportCase(opened.id)).toMatchObject({ draftedAt: null, draftBody: null })
  })

  it('drops the draft when a later turn sends its reply itself', async () => {
    const { found } = await drafted()
    const bystander = await drafted()

    const recorded = await recordCaseTurn(
      { caseId: found.id },
      { ...drafting, at: later, draft: false, step: 'reopen' }
    )

    expect(recorded.reply).toMatchObject({ direction: 'OUTBOUND', body: reply.body })
    expect(recorded.supportCase).toMatchObject({
      status: 'OPEN',
      draftSubject: null,
      draftBody: null,
      draftedAt: null,
    })
    expect(await findSupportCase(found.id)).toEqual(recorded.supportCase)
    expect(await findSupportCase(bystander.found.id)).toEqual(bystander.found)
  })

  describe('sendDraft', () => {
    const sending = {
      at: later,
      draftedAt: at,
      from: 'Agent',
      sentBy: 'doc@example.com',
      step: null,
    }

    it('moves the case as the sent reply says', async () => {
      const { found } = await drafted()

      await sendDraft(found.id, { ...sending, body: reply.body, step: 'close' })

      expect(await findSupportCase(found.id)).toMatchObject({
        status: 'CLOSED',
        closedAt: later,
        draftedAt: null,
      })
    })

    it('leaves a case Jason took over where it is', async () => {
      const { found } = await drafted('NEEDS_HUMAN')

      await sendDraft(found.id, { ...sending, body: reply.body, step: 'close' })

      expect(await findSupportCase(found.id)).toMatchObject({
        status: 'NEEDS_HUMAN',
        closedAt: null,
      })
    })

    it('sends the draft as written, clears it and leaves the message unattributed', async () => {
      const { found } = await drafted()
      const bystander = await drafted()

      const sent = await sendDraft(found.id, { ...sending, body: reply.body })

      expect(sent).toEqual({
        ok: true,
        value: {
          id: expect.any(String),
          caseId: found.id,
          direction: 'OUTBOUND',
          from: 'Agent',
          subject: reply.subject,
          body: reply.body,
          sentAt: later,
          outcome: null,
          writtenBy: null,
          createdAt: expect.any(Date),
        },
      })
      expect(await findSupportCase(found.id)).toEqual({
        ...found,
        draftSubject: null,
        draftBody: null,
        draftedAt: null,
        updatedAt: later,
      })
      expect(await findSupportCase(bystander.found.id)).toEqual(bystander.found)
    })

    it('records who edited a draft before sending it', async () => {
      const { found } = await drafted()

      const sent = await sendDraft(found.id, { ...sending, body: 'Edited by Jason.' })

      expect(sent).toMatchObject({
        ok: true,
        value: { body: 'Edited by Jason.', writtenBy: 'doc@example.com' },
      })
    })

    it('keeps the draft when the message cannot be stored', async () => {
      const { found } = await drafted()

      await expect(
        sendDraft(found.id, { ...sending, from: null as never, body: reply.body })
      ).rejects.toThrow()
      expect(await findSupportCase(found.id)).toEqual(found)
      expect(await allMessages()).toHaveLength(1)
    })

    it('drops the draft when the case is closed', async () => {
      const { found } = await drafted()

      expect(await transitionCase('close', found.id, { at: later })).toMatchObject({
        ok: true,
        value: { status: 'CLOSED', draftSubject: null, draftBody: null, draftedAt: null },
      })
    })

    it('refuses a draft that was replaced since it was read', async () => {
      const { found } = await drafted()

      expect(await sendDraft(found.id, { ...sending, draftedAt: openedAt, body: 'x' })).toEqual({
        ok: false,
        refusal: { reason: 'stale' },
      })
      expect(await findSupportCase(found.id)).toEqual(found)
    })

    it('refuses a case without a draft, a closed case and a missing case', async () => {
      const plain = await caseIn('OPEN')
      const { found: closed } = await drafted('CLOSED')

      expect(await sendDraft(plain.id, { ...sending, body: 'x' })).toEqual({
        ok: false,
        refusal: { reason: 'stale' },
      })
      expect(await sendDraft(closed.id, { ...sending, body: 'x' })).toEqual({
        ok: false,
        refusal: { reason: 'status', status: 'CLOSED' },
      })
      expect(await sendDraft('missing', { ...sending, body: 'x' })).toEqual({
        ok: false,
        refusal: { reason: 'missing' },
      })
      expect(await allMessages()).toHaveLength(1)
    })
  })

  describe('discardDraft', () => {
    it('clears only the draft that was read', async () => {
      const { found } = await drafted()
      const bystander = await drafted()

      expect(await discardDraft(found.id, { at: later, draftedAt: at })).toEqual({
        ok: true,
        value: { ...found, draftSubject: null, draftBody: null, draftedAt: null, updatedAt: later },
      })
      expect(await findSupportCase(bystander.found.id)).toEqual(bystander.found)
    })

    it('refuses a replaced draft and a missing case', async () => {
      const { found } = await drafted()

      expect(await discardDraft(found.id, { at: later, draftedAt: openedAt })).toEqual({
        ok: false,
        refusal: { reason: 'stale' },
      })
      expect(await discardDraft(found.id, { at: later, draftedAt: later })).toEqual({
        ok: false,
        refusal: { reason: 'stale' },
      })
      expect(await findSupportCase(found.id)).toEqual(found)
      expect(await discardDraft('missing', { at: later, draftedAt: at })).toEqual({
        ok: false,
        refusal: { reason: 'missing' },
      })
    })
  })
})

describe('recordTeamReply', () => {
  const written = {
    at,
    from: 'Jason',
    subject: 'Re: your note',
    body: 'I have updated your note.',
    writtenBy: 'doc@example.com',
  }

  it('stores the reply on the case, attributed to the admin, without moving the case', async () => {
    const opened = await caseIn('WAITING_DOCTOR')

    const sent = await recordTeamReply(opened.id, written)

    expect(sent).toEqual({
      ok: true,
      value: {
        id: expect.any(String),
        caseId: opened.id,
        direction: 'OUTBOUND',
        from: 'Jason',
        subject: 'Re: your note',
        body: 'I have updated your note.',
        sentAt: at,
        outcome: null,
        writtenBy: 'doc@example.com',
        createdAt: expect.any(Date),
      },
    })
    expect(await findSupportCase(opened.id)).toEqual(opened)
  })

  it('refuses a closed case and a missing case', async () => {
    const closed = await caseIn('CLOSED')

    expect(await recordTeamReply(closed.id, written)).toEqual({
      ok: false,
      refusal: { reason: 'status', status: 'CLOSED' },
    })
    expect(await recordTeamReply('missing', written)).toEqual({
      ok: false,
      refusal: { reason: 'missing' },
    })
    expect(await allMessages()).toEqual([])
  })
})
