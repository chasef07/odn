import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll, set } from '../table'
import {
  agentReplyFlags,
  changeRequests,
  replacedDrafts,
  supportCaseMessages,
  supportCases,
} from '../tables'
import { findSupportCase } from '../support-cases'
import { seedSubmission } from './seed'
import {
  closeCase,
  closeLinkedCase,
  decideChangeRequest,
  PATIENT_WROTE_AGAIN_REASON,
  describeRefusal,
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

async function allFlags() {
  return db.rows(sql`SELECT ${selectAll(agentReplyFlags)} FROM agent_reply_flags`)
}

async function allReplaced() {
  return db.rows(sql`SELECT ${selectAll(replacedDrafts)} FROM replaced_drafts ORDER BY replaced_at`)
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
      draftTemplateId: null,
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
    Exclude<RequestTransition, 'answered'>,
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

  it('decides one request among requests on other cases', async () => {
    const first = await requestIn('PENDING')
    const target = await requestIn('PENDING')
    const last = await requestIn('PENDING')

    const decided = await decideChangeRequest('approve', target.id, { at, decidedBy: 'doc-1' })

    expect(decided).toEqual({
      ok: true,
      value: { ...target, status: 'APPROVED', decidedBy: 'doc-1', decidedAt: at },
    })
    expect(await allRequests()).toEqual(expect.arrayContaining([first, last]))
  })

  it('opens a follow-up hand-off with the decision and keeps the case open for it', async () => {
    const target = await requestIn('PENDING')
    const followUp = { summary: 'Resend the new note', reason: 'note email failed' }

    const decided = await decideChangeRequest(
      'approve',
      target.id,
      { at, decidedBy: 'doc-1' },
      {
        subject: 'Re: dates',
        body: 'The doctor is sending an updated note now.',
        templateId: 'decision_note_updated',
      },
      followUp
    )

    expect(decided.ok).toBe(true)
    const opened = (await allRequests()).filter((row) => row.id !== target.id)
    expect(opened).toEqual([
      {
        id: expect.any(String),
        caseId: target.caseId,
        submissionId: target.submissionId,
        kind: 'REVIEW',
        proposed: {},
        summary: 'Resend the new note',
        reason: 'note email failed',
        status: 'PENDING',
        decidedBy: null,
        decidedAt: null,
        createdAt: at,
      },
    ])
    expect(await findSupportCase(target.caseId)).toMatchObject({ status: 'WAITING_DOCTOR' })
  })

  it('opens no follow-up without one and closes the decided case', async () => {
    const target = await requestIn('PENDING')

    await decideChangeRequest(
      'approve',
      target.id,
      { at, decidedBy: 'doc-1' },
      {
        subject: 'Re: dates',
        body: 'The doctor is sending an updated note now.',
        templateId: 'decision_note_updated',
      }
    )

    expect(await allRequests()).toHaveLength(1)
    expect(await findSupportCase(target.caseId)).toMatchObject({ status: 'CLOSED' })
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
    templateId: 'note_resent',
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
      reopen: true,
      answers: true,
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
    templateId: null,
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
        draftTemplateId: null,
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

  it('keeps a closed case closed when the turn does not reopen it, recording only the message', async () => {
    const closed = await caseIn('CLOSED')
    const asked = await requestOn(closed.id, 'NEEDS_INFO')

    const recorded = await recordCaseTurn(
      { caseId: closed.id },
      turn({ request: dates, reopen: false })
    )

    expect(recorded).toEqual({
      supportCase: closed,
      inbound: inboundRow(closed.id, true),
      reply: null,
      drafted: false,
      request: null,
      move: { kind: 'held', status: 'CLOSED' },
    })
    expect(await findSupportCase(closed.id)).toEqual(closed)
    expect(await allMessages()).toEqual([recorded.inbound])
    expect(await allRequests()).toEqual([asked])
  })

  it.each(['WAITING_DOCTOR', 'WAITING_PATIENT', 'NEEDS_HUMAN'] as const)(
    'leaves a %s case as it is when the turn does not reopen it, recording only the message',
    async (status) => {
      const waiting = await caseIn(status)

      const recorded = await recordCaseTurn(
        { caseId: waiting.id },
        turn({ request: dates, reopen: false })
      )

      expect(recorded).toEqual({
        supportCase: waiting,
        inbound: inboundRow(waiting.id, true),
        reply: null,
        drafted: false,
        request: null,
        move: { kind: 'held', status },
      })
      expect(await findSupportCase(waiting.id)).toEqual(waiting)
      expect(await allMessages()).toEqual([recorded.inbound])
      expect(await allRequests()).toEqual([])
    }
  )

  it('closes an open case when the turn does not reopen it, recording only the message', async () => {
    const opened = await caseIn('OPEN')

    const recorded = await recordCaseTurn({ caseId: opened.id }, turn({ reopen: false }))

    expect(recorded).toMatchObject({
      supportCase: { id: opened.id, status: 'CLOSED', closedAt: at },
      inbound: inboundRow(opened.id, true),
      reply: null,
      request: null,
      move: { kind: 'moved' },
    })
    expect(await findSupportCase(opened.id)).toEqual(recorded.supportCase)
    expect(await allMessages()).toEqual([recorded.inbound])
  })

  it.each(['PENDING', 'NEEDS_INFO'] as const)(
    'keeps an open case with a %s request open when the turn does not reopen it',
    async (status) => {
      const opened = await caseIn('OPEN')
      const waiting = await requestOn(opened.id, status)

      const recorded = await recordCaseTurn({ caseId: opened.id }, turn({ reopen: false }))

      expect(recorded).toEqual({
        supportCase: opened,
        inbound: inboundRow(opened.id, true),
        reply: null,
        drafted: false,
        request: null,
        move: { kind: 'held', status: 'OPEN' },
      })
      expect(await findSupportCase(opened.id)).toEqual(opened)
      expect(await allRequests()).toEqual([waiting])
    }
  )

  it('lets the doctor ask the patient on a case a thank-you left open', async () => {
    const opened = await caseIn('OPEN')
    const waiting = await requestOn(opened.id, 'PENDING')
    await recordCaseTurn({ caseId: opened.id }, turn({ reopen: false }))

    const decided = await decideChangeRequest(
      'needInfo',
      waiting.id,
      { at, decidedBy: 'jason@example.com' },
      { subject: 'Re: Dates', body: 'Which day?', templateId: 'decision_needs_info' }
    )

    expect(decided.ok).toBe(true)
    expect(await findSupportCase(opened.id)).toMatchObject({
      status: 'WAITING_PATIENT',
      draftTemplateId: 'decision_needs_info',
    })
  })

  it('opens and closes a new case for a first message that does not reopen anything', async () => {
    const recorded = await recordCaseTurn(
      { open: { channel: 'EMAIL', patientEmail: 'new.sender@example.com', submissionId: null } },
      turn({ reopen: false })
    )

    expect(recorded.supportCase).toMatchObject({ status: 'CLOSED', closedAt: at })
    expect(recorded.reply).toBeNull()
    expect(await allMessages()).toEqual([recorded.inbound])
    expect(await allRequests()).toEqual([])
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

  it('adds one new-message item to a held case, not one per message', async () => {
    const waiting = await caseIn('WAITING_DOCTOR')
    const pending = await requestOn(waiting.id, 'PENDING')
    const again = { ...dates, kind: 'REVIEW' as const, reason: PATIENT_WROTE_AGAIN_REASON }

    const first = await recordCaseTurn({ caseId: waiting.id }, turn({ request: again }))
    const second = await recordCaseTurn(
      { caseId: waiting.id },
      turn({ request: again, at: new Date(at.getTime() + 60_000) })
    )

    expect(first.request).toEqual(created(waiting.id, again))
    expect(second.request).toBeNull()
    expect(await allRequests()).toEqual([pending, first.request])
  })

  it('keeps a NEEDS_INFO request waiting when the message does not answer it', async () => {
    const waiting = await caseIn('WAITING_PATIENT')
    const asked = await requestOn(waiting.id, 'NEEDS_INFO')

    await recordCaseTurn({ caseId: waiting.id }, turn({ answers: false }))

    expect(await allRequests()).toEqual([asked])
  })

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
    templateId: 'note_resent',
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
    reopen: true,
    answers: true,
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
      draftTemplateId: 'note_resent',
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
      tag: 'note_status',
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
          templateId: 'note_resent',
          createdAt: expect.any(Date),
        },
      })
      expect(await findSupportCase(found.id)).toEqual({
        ...found,
        draftSubject: null,
        draftBody: null,
        draftedAt: null,
        draftTemplateId: null,
        updatedAt: later,
      })
      expect(await allFlags()).toEqual([])
      expect(await findSupportCase(bystander.found.id)).toEqual(bystander.found)
    })

    it('records who edited a draft before sending it', async () => {
      const { found } = await drafted()

      const sent = await sendDraft(found.id, { ...sending, body: 'Edited by Jason.' })

      expect(sent).toMatchObject({
        ok: true,
        value: { body: 'Edited by Jason.', writtenBy: 'doc@example.com' },
      })
      expect(await allFlags()).toEqual([
        {
          id: expect.any(String),
          caseId: found.id,
          messageId: sent.ok ? sent.value.id : null,
          replyBody: reply.body,
          tag: 'note_status',
          templateId: 'note_resent',
          reason: 'EDITED',
          note: '',
          suggestedBody: 'Edited by Jason.',
          flaggedBy: 'doc@example.com',
          createdAt: later,
        },
      ])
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
})

describe('recordTeamReply', () => {
  const written = {
    at,
    from: 'Jason',
    subject: 'Re: your note',
    body: 'I have updated your note.',
    writtenBy: 'doc@example.com',
  }

  async function itemOn(caseId: string, kind: 'REVIEW' | 'REFUND', status: ChangeRequestStatus) {
    const row = await db.one(
      sql`${insert(changeRequests, { kind, submissionId: null, proposed: {}, summary: kind, reason: 'patient asked', caseId, status, createdAt: openedAt })} RETURNING ${selectAll(changeRequests)}`
    )
    if (!row) throw new Error('no request')
    return row
  }

  async function requestStatus(id: string) {
    return (await allRequests()).find((row) => row.id === id)
  }

  it('stores the reply on the case, attributed to the admin, and closes the case', async () => {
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
        templateId: null,
        createdAt: expect.any(Date),
      },
    })
    expect(await findSupportCase(opened.id)).toEqual({
      ...opened,
      status: 'CLOSED',
      closedAt: at,
      updatedAt: at,
    })
  })

  it.each(['OPEN', 'WAITING_PATIENT', 'NEEDS_HUMAN'] as const)(
    'closes a %s case',
    async (status) => {
      const opened = await caseIn(status)

      await recordTeamReply(opened.id, written)

      expect(await findSupportCase(opened.id)).toMatchObject({ status: 'CLOSED', closedAt: at })
    }
  )

  it("marks this case's open hand-offs handled by the admin, then closes it", async () => {
    const opened = await caseIn('WAITING_DOCTOR')
    const other = await caseIn('WAITING_DOCTOR')
    const handOff = await itemOn(opened.id, 'REVIEW', 'PENDING')
    const dismissed = await itemOn(opened.id, 'REVIEW', 'DECLINED')
    const elsewhere = await itemOn(other.id, 'REVIEW', 'PENDING')

    await recordTeamReply(opened.id, written)

    expect(await requestStatus(handOff.id)).toMatchObject({
      status: 'APPROVED',
      decidedBy: 'doc@example.com',
      decidedAt: at,
    })
    expect(await requestStatus(dismissed.id)).toEqual(dismissed)
    expect(await requestStatus(elsewhere.id)).toEqual(elsewhere)
    expect(await findSupportCase(opened.id)).toMatchObject({ status: 'CLOSED' })
    expect(await findSupportCase(other.id)).toEqual(other)
  })

  it.each(['PENDING', 'NEEDS_INFO'] as const)(
    "keeps the case open while a doctor decision is %s, and leaves it in Jason's queue",
    async (status) => {
      const opened = await caseIn('WAITING_DOCTOR')
      const refund = await itemOn(opened.id, 'REFUND', status)
      const handOff = await itemOn(opened.id, 'REVIEW', 'PENDING')

      await recordTeamReply(opened.id, written)

      expect(await requestStatus(refund.id)).toEqual(refund)
      expect(await requestStatus(handOff.id)).toMatchObject({ status: 'APPROVED' })
      expect(await findSupportCase(opened.id)).toMatchObject({
        status: 'WAITING_DOCTOR',
        closedAt: null,
      })
    }
  )

  it("closes the case when another case's doctor decision or this case's decided one is open", async () => {
    const opened = await caseIn('WAITING_DOCTOR')
    const other = await caseIn('WAITING_DOCTOR')
    await itemOn(other.id, 'REFUND', 'PENDING')
    await itemOn(opened.id, 'REFUND', 'APPROVED')

    await recordTeamReply(opened.id, written)

    expect(await findSupportCase(opened.id)).toMatchObject({ status: 'CLOSED' })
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

describe('draft history and decisions', () => {
  const later = new Date('2026-12-01T15:30:00.000Z')
  const latest = new Date('2026-12-01T16:00:00.000Z')
  const inbound = {
    from: 'Pat <pat@example.com>',
    subject: 'Dates',
    body: 'My dates are wrong.',
    sentAt: openedAt,
  }
  const reply = {
    from: 'Agent',
    subject: 'Re: Dates',
    body: 'What should the dates be?',
    sentAt: at,
    templateId: 'ask_correct_dates',
  }
  const drafting: CaseTurn = {
    at,
    inbound,
    outcome: { reply: 'ask_correct_dates' },
    reply,
    request: null,
    step: 'awaitPatient',
    draft: true,
    reopen: true,
    answers: true,
  }

  async function draftedCase(status: SupportCaseStatus = 'OPEN') {
    const opened = await caseIn(status)
    await recordCaseTurn({ caseId: opened.id }, drafting)
    const found = await findSupportCase(opened.id)
    if (!found) throw new Error('no case')
    return found
  }

  const archived = (
    caseId: string,
    reason: string,
    replacedBy: string | null,
    replacedAt = later
  ) => ({
    id: expect.any(String),
    caseId,
    subject: reply.subject,
    body: reply.body,
    templateId: 'ask_correct_dates',
    draftedAt: at,
    replacedAt,
    reason,
    replacedBy,
  })

  it('keeps the old draft in history when a new turn drafts again', async () => {
    const found = await draftedCase()
    await draftedCase()

    const recorded = await recordCaseTurn(
      { caseId: found.id },
      { ...drafting, at: later, reply: { ...reply, body: 'Newer draft.', templateId: 'clarify' } }
    )

    expect(recorded.supportCase).toMatchObject({
      draftBody: 'Newer draft.',
      draftedAt: later,
      draftTemplateId: 'clarify',
    })
    expect(await allReplaced()).toEqual([archived(found.id, 'REDRAFTED', null)])
  })

  it('keeps the draft in history when a later turn sends its reply itself', async () => {
    const found = await draftedCase()

    await recordCaseTurn({ caseId: found.id }, { ...drafting, at: later, draft: false })

    expect(await allReplaced()).toEqual([archived(found.id, 'AGENT_SENT', null)])
  })

  it('drops a stale draft into history when a new message gets no reply', async () => {
    const found = await draftedCase()

    const recorded = await recordCaseTurn(
      { caseId: found.id },
      { ...drafting, at: later, reply: null }
    )

    expect(recorded.supportCase).toMatchObject({
      draftBody: null,
      draftedAt: null,
      draftTemplateId: null,
    })
    expect(await allReplaced()).toEqual([archived(found.id, 'REDRAFTED', null)])
  })

  it('records nothing in history for a case without a draft', async () => {
    const opened = await caseIn('OPEN')

    await recordCaseTurn({ caseId: opened.id }, { ...drafting, draft: false })
    await recordCaseTurn({ caseId: opened.id }, { ...drafting, at: later, reply: null })

    expect(await allReplaced()).toEqual([])
  })

  it('drops the draft into history when the team replies', async () => {
    const found = await draftedCase()
    const bystander = await draftedCase()

    const sent = await recordTeamReply(found.id, {
      at: later,
      from: 'Jason',
      subject: 'Re: Dates',
      body: 'I fixed it.',
      writtenBy: 'doc@example.com',
    })

    expect(sent.ok).toBe(true)
    expect(await findSupportCase(found.id)).toMatchObject({
      draftBody: null,
      draftedAt: null,
      draftTemplateId: null,
      status: 'CLOSED',
    })
    expect(await findSupportCase(bystander.id)).toEqual(bystander)
    expect(await allReplaced()).toEqual([archived(found.id, 'TEAM_REPLIED', 'doc@example.com')])
  })

  describe('closeCase', () => {
    it('keeps the draft in history and closes the case', async () => {
      const found = await draftedCase()
      const bystander = await draftedCase()

      const closed = await closeCase(found.id, { at: later, by: 'doc@example.com' })

      expect(closed).toEqual({
        ok: true,
        value: {
          ...found,
          status: 'CLOSED',
          closedAt: later,
          draftSubject: null,
          draftBody: null,
          draftedAt: null,
          draftTemplateId: null,
          updatedAt: later,
        },
      })
      expect(await allReplaced()).toEqual([archived(found.id, 'CLOSED', 'doc@example.com')])
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it.each(['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN'] as const)(
      'closes a %s case',
      async (status) => {
        const opened = await caseIn(status)

        expect(await closeCase(opened.id, { at: later, by: 'doc@example.com' })).toMatchObject({
          ok: true,
          value: { status: 'CLOSED' },
        })
      }
    )

    it('refuses a closed case and a missing one without touching history', async () => {
      const closed = await caseIn('CLOSED')

      expect(await closeCase(closed.id, { at: later, by: 'doc@example.com' })).toEqual({
        ok: false,
        refusal: { reason: 'status', status: 'CLOSED' },
      })
      expect(await closeCase('missing', { at: later, by: 'doc@example.com' })).toEqual({
        ok: false,
        refusal: { reason: 'missing' },
      })
      expect(await findSupportCase(closed.id)).toEqual(closed)
      expect(await allReplaced()).toEqual([])
    })
  })

  describe('closeLinkedCase', () => {
    async function requestFor(caseId: string, status: ChangeRequestStatus) {
      await db.affected(
        sql`${insert(changeRequests, { kind: 'REFUND', submissionId: null, proposed: {}, summary: 'Refund', reason: 'patient asked', caseId, status, createdAt: openedAt })}`
      )
    }

    it('keeps the agent draft in history and closes the case', async () => {
      const found = await draftedCase()
      const bystander = await draftedCase()

      const closed = await closeLinkedCase(found.id, { at: later, by: 'sms-sync' })

      expect(closed).toEqual({
        ok: true,
        value: {
          ...found,
          status: 'CLOSED',
          closedAt: later,
          draftSubject: null,
          draftBody: null,
          draftedAt: null,
          draftTemplateId: null,
          updatedAt: later,
        },
      })
      expect(await allReplaced()).toEqual([archived(found.id, 'CLOSED', 'sms-sync')])
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it.each(['WAITING_DOCTOR', 'NEEDS_HUMAN'] as const)(
      'leaves a %s case open for the person handling it',
      async (status) => {
        const opened = await caseIn(status)

        expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toEqual({
          ok: false,
          refusal: { reason: 'waiting' },
        })
        expect(await findSupportCase(opened.id)).toEqual(opened)
      }
    )

    it.each(['OPEN', 'WAITING_PATIENT'] as const)(
      'closes a %s case with no undecided request',
      async (status) => {
        const opened = await caseIn(status)
        await requestFor(opened.id, 'APPROVED')
        await requestFor(opened.id, 'DECLINED')

        expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toMatchObject({
          ok: true,
          value: { status: 'CLOSED', closedAt: later },
        })
      }
    )

    it.each(['PENDING', 'NEEDS_INFO'] as const)(
      'leaves a case open while a request is %s',
      async (status) => {
        const opened = await caseIn('WAITING_PATIENT')
        const other = await caseIn('OPEN')
        await requestFor(opened.id, status)
        await requestFor(other.id, status)

        expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toEqual({
          ok: false,
          refusal: { reason: 'waiting' },
        })
        expect(await findSupportCase(opened.id)).toEqual(opened)
      }
    )

    it('closes a case whose undecided request belongs to another case', async () => {
      const opened = await caseIn('OPEN')
      const other = await caseIn('OPEN')
      await requestFor(other.id, 'PENDING')

      expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toMatchObject({
        ok: true,
      })
    })

    it('leaves a case open while it holds an unsent decision reply', async () => {
      const opened = await caseIn('WAITING_PATIENT')
      await db.affected(
        sql`UPDATE support_cases SET ${set(supportCases, { draftSubject: 'Re: Refund', draftBody: 'Refunded.', draftedAt: openedAt, draftTemplateId: 'decision_refund_issued' })} WHERE id = ${opened.id}`
      )
      const held = await findSupportCase(opened.id)

      expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toEqual({
        ok: false,
        refusal: { reason: 'waiting' },
      })
      expect(await findSupportCase(opened.id)).toEqual(held)
      expect(await allReplaced()).toEqual([])
    })

    it('refuses a closed case and a missing one', async () => {
      const closed = await caseIn('CLOSED')

      expect(await closeLinkedCase(closed.id, { at: later, by: 'sms-sync' })).toEqual({
        ok: false,
        refusal: { reason: 'status', status: 'CLOSED' },
      })
      expect(await closeLinkedCase('missing', { at: later, by: 'sms-sync' })).toEqual({
        ok: false,
        refusal: { reason: 'missing' },
      })
      expect(await findSupportCase(closed.id)).toEqual(closed)
    })
  })

  describe('decisions with a drafted reply', () => {
    async function requestOn(caseId: string, status: ChangeRequestStatus) {
      const row = await db.one(
        sql`${insert(changeRequests, {
          kind: 'DATES',
          submissionId: null,
          proposed: {},
          summary: 'Change dates',
          reason: 'patient asked',
          caseId,
          status,
          createdAt: openedAt,
        })} RETURNING ${selectAll(changeRequests)}`
      )
      if (!row) throw new Error('no request')
      return row
    }

    const decisionDraft = {
      subject: 'Re: Dates',
      body: 'The doctor is sending an updated note now.',
      templateId: 'decision_note_updated',
    }

    it('records the decision, drafts the reply on its case keeping the old draft, and closes it', async () => {
      const found = await draftedCase('WAITING_DOCTOR')
      const other = await draftedCase('WAITING_DOCTOR')
      const request = await requestOn(found.id, 'PENDING')
      await requestOn(found.id, 'DECLINED')
      await requestOn(other.id, 'PENDING')

      const decided = await decideChangeRequest(
        'approve',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        decisionDraft
      )

      expect(decided).toEqual({
        ok: true,
        value: { ...request, status: 'APPROVED', decidedBy: 'doc@example.com', decidedAt: later },
      })
      expect(await findSupportCase(found.id)).toEqual({
        ...found,
        status: 'CLOSED',
        closedAt: later,
        draftSubject: decisionDraft.subject,
        draftBody: decisionDraft.body,
        draftedAt: later,
        draftTemplateId: 'decision_note_updated',
        updatedAt: later,
      })
      expect(await findSupportCase(other.id)).toEqual(other)
      expect(await allReplaced()).toEqual([archived(found.id, 'REDRAFTED', 'doc@example.com')])
    })

    it('moves the case to waiting on the patient when Jason asks for more', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'PENDING')

      await decideChangeRequest(
        'needInfo',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        { ...decisionDraft, templateId: 'decision_needs_info' }
      )

      expect(await findSupportCase(opened.id)).toMatchObject({
        status: 'WAITING_PATIENT',
        closedAt: null,
        draftTemplateId: 'decision_needs_info',
      })
    })

    it.each(['PENDING', 'NEEDS_INFO'] as const)(
      'keeps the case open while another request is %s',
      async (status) => {
        const opened = await caseIn('WAITING_DOCTOR')
        const request = await requestOn(opened.id, 'PENDING')
        await requestOn(opened.id, status)

        await decideChangeRequest(
          'decline',
          request.id,
          { at: later, decidedBy: 'doc@example.com' },
          decisionDraft
        )

        expect(await findSupportCase(opened.id)).toMatchObject({
          status: 'WAITING_DOCTOR',
          draftTemplateId: 'decision_note_updated',
        })
      }
    )

    it.each(['NEEDS_HUMAN', 'CLOSED'] as const)('leaves a %s case where it is', async (status) => {
      const opened = await caseIn(status)
      const request = await requestOn(opened.id, 'PENDING')

      await decideChangeRequest(
        'needInfo',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        decisionDraft
      )

      expect(await findSupportCase(opened.id)).toMatchObject({ status })
    })

    it('refuses a reply that is not a decision template', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'PENDING')

      await expect(
        decideChangeRequest(
          'approve',
          request.id,
          { at: later, decidedBy: 'doc@example.com' },
          { ...decisionDraft, templateId: 'note_resent' }
        )
      ).rejects.toThrow('decision_')
      expect(await allRequests()).toEqual([request])
    })

    it('sends the unsent reply of a closed case without moving it or flagging the agent', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'PENDING')
      await decideChangeRequest(
        'approve',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        decisionDraft
      )

      const sent = await sendDraft(opened.id, {
        at: latest,
        draftedAt: later,
        from: 'Agent',
        body: 'Edited by Jason.',
        sentBy: 'doc@example.com',
        tag: null,
        step: 'reopen',
      })

      expect(sent).toMatchObject({ ok: true, value: { body: 'Edited by Jason.' } })
      expect(await findSupportCase(opened.id)).toMatchObject({
        status: 'CLOSED',
        closedAt: later,
        draftedAt: null,
      })
      expect(await allFlags()).toEqual([])
    })

    it('lets the team write its own reply instead on a closed case holding an unsent decision', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'PENDING')
      await decideChangeRequest(
        'approve',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        decisionDraft
      )

      const sent = await recordTeamReply(opened.id, {
        at: latest,
        from: 'Jason',
        subject: 'Re: Dates',
        body: 'Done.',
        writtenBy: 'doc@example.com',
      })

      expect(sent).toMatchObject({ ok: true, value: { body: 'Done.' } })
      expect(await findSupportCase(opened.id)).toMatchObject({ status: 'CLOSED', draftedAt: null })
    })

    async function closedWithUnsentDecision() {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'PENDING')
      await decideChangeRequest(
        'approve',
        request.id,
        { at: later, decidedBy: 'doc@example.com' },
        { ...decisionDraft, templateId: 'decision_refund_issued' }
      )
      const found = await findSupportCase(opened.id)
      if (!found) throw new Error('no case')
      return found
    }

    it("keeps Jason's unsent decision email when the patient writes, sends nothing and flags the case", async () => {
      const found = await closedWithUnsentDecision()
      const sending = { ...drafting, at: latest, draft: false, step: 'awaitDoctor' as const }

      const recorded = await recordCaseTurn(
        { caseId: found.id, seen: { status: 'WAITING_DOCTOR', updatedAt: openedAt } },
        sending
      )

      expect(recorded.reply).toBeNull()
      expect(recorded.request).toMatchObject({
        kind: 'REVIEW',
        status: 'PENDING',
        reason: 'patient wrote while a decision email is unsent',
      })
      expect(await findSupportCase(found.id)).toMatchObject({
        status: 'OPEN',
        closedAt: null,
        draftBody: decisionDraft.body,
        draftTemplateId: 'decision_refund_issued',
        draftedAt: later,
      })
      expect(await allReplaced()).toEqual([])
      expect((await allMessages()).map((message) => message.direction)).toEqual(['INBOUND'])
    })

    it('adds no second hand-off while one is already pending', async () => {
      const found = await closedWithUnsentDecision()
      await requestOn(found.id, 'PENDING')

      const recorded = await recordCaseTurn(
        { caseId: found.id },
        { ...drafting, at: latest, draft: false }
      )

      expect(recorded.request).toBeNull()
      expect(
        (await allRequests()).filter((row) => row.caseId === found.id && row.status === 'PENDING')
      ).toHaveLength(1)
    })

    it('flags instead of replying when the case changed after the agent read it', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const other = await caseIn('OPEN')

      const recorded = await recordCaseTurn(
        { caseId: opened.id, seen: { status: 'OPEN', updatedAt: openedAt } },
        { ...drafting, at: latest, draft: false }
      )
      const moved = await recordCaseTurn(
        { caseId: other.id, seen: { status: 'OPEN', updatedAt: later } },
        { ...drafting, at: latest, draft: false }
      )

      expect(recorded.reply).toBeNull()
      expect(recorded.request?.reason).toBe('the case changed while the agent read it')
      expect(await findSupportCase(opened.id)).toMatchObject({ status: 'WAITING_DOCTOR' })
      expect(moved.reply).toBeNull()
      expect(moved.request?.reason).toBe('the case changed while the agent read it')
    })

    it('replies as usual when the case is as the agent read it', async () => {
      const opened = await caseIn('OPEN')

      const recorded = await recordCaseTurn(
        { caseId: opened.id, seen: { status: 'OPEN', updatedAt: openedAt } },
        { ...drafting, at: latest, draft: false }
      )

      expect(recorded.reply).not.toBeNull()
      expect(recorded.request).toBeNull()
    })

    it('drafts nothing when the decision is refused', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const request = await requestOn(opened.id, 'APPROVED')

      expect(
        await decideChangeRequest(
          'decline',
          request.id,
          { at: later, decidedBy: 'doc@example.com' },
          decisionDraft
        )
      ).toEqual({ ok: false, refusal: { reason: 'status', status: 'APPROVED' } })
      expect(await findSupportCase(opened.id)).toEqual(opened)
    })

    describe('when writing the draft fails', () => {
      async function refuseDraftWrites<T>(run: () => Promise<T>) {
        try {
          await db.affected(
            sql`CREATE FUNCTION refuse_draft_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'draft write refused'; END $$`
          )
          await db.affected(
            sql`CREATE TRIGGER refuse_draft_write BEFORE UPDATE ON support_cases FOR EACH ROW WHEN (NEW.draft_body IS DISTINCT FROM OLD.draft_body) EXECUTE FUNCTION refuse_draft_write()`
          )
          await expect(run()).rejects.toThrow('draft write refused')
        } finally {
          await db.affected(sql`DROP TRIGGER IF EXISTS refuse_draft_write ON support_cases`)
          await db.affected(sql`DROP FUNCTION IF EXISTS refuse_draft_write()`)
        }
      }

      async function withDraft() {
        const opened = await caseIn('WAITING_PATIENT')
        await recordCaseTurn({ caseId: opened.id }, drafting)
        const found = await findSupportCase(opened.id)
        if (!found) throw new Error('no case')
        return found
      }

      it('keeps the request undecided', async () => {
        const opened = await caseIn('WAITING_DOCTOR')
        const request = await requestOn(opened.id, 'PENDING')
        await refuseDraftWrites(() =>
          decideChangeRequest(
            'approve',
            request.id,
            { at: later, decidedBy: 'doc@example.com' },
            decisionDraft
          )
        )
        expect(await allRequests()).toEqual([request])
      })

      it('keeps the draft out of history and the case open on close', async () => {
        const found = await withDraft()
        await refuseDraftWrites(() => closeCase(found.id, { at: later, by: 'doc@example.com' }))
        expect(await allReplaced()).toEqual([])
        expect(await findSupportCase(found.id)).toEqual(found)
      })

      it('records neither the team reply nor the history', async () => {
        const found = await withDraft()
        const before = await allMessages()
        await refuseDraftWrites(() =>
          recordTeamReply(found.id, {
            at: later,
            from: 'Jason',
            subject: 'Re: Dates',
            body: 'Done.',
            writtenBy: 'doc@example.com',
          })
        )
        expect(await allMessages()).toEqual(before)
        expect(await allReplaced()).toEqual([])
      })
    })

    it('sends a NEEDS_INFO request back to PENDING when the patient writes again', async () => {
      const opened = await caseIn('WAITING_PATIENT')
      const other = await caseIn('WAITING_PATIENT')
      const asked = await requestOn(opened.id, 'PENDING')
      await decideChangeRequest('needInfo', asked.id, { at, decidedBy: 'doc@example.com' })
      const declined = await requestOn(opened.id, 'DECLINED')
      const approved = await requestOn(opened.id, 'APPROVED')
      const elsewhere = await requestOn(other.id, 'PENDING')
      await decideChangeRequest('needInfo', elsewhere.id, { at, decidedBy: 'doc@example.com' })

      await recordCaseTurn(
        { caseId: opened.id },
        { ...drafting, at: latest, reply: null, step: 'awaitDoctor' }
      )

      const rows = await allRequests()
      expect(rows).toContainEqual({ ...asked, status: 'PENDING', decidedBy: null, decidedAt: null })
      expect(rows).toContainEqual(declined)
      expect(rows).toContainEqual(approved)
      expect(rows).toContainEqual({
        ...elsewhere,
        status: 'NEEDS_INFO',
        decidedBy: 'doc@example.com',
        decidedAt: at,
      })
    })
  })
})
