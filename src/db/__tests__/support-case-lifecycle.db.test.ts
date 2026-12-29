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
import { addCaseMessage, findSupportCase } from '../support-cases'
import { seedSubmission } from './seed'
import {
  closeCase,
  closeLinkedCase,
  decideChangeRequest,
  PATIENT_WROTE_AGAIN_REASON,
  describeRefusal,
  flagUndelivered,
  handleCase,
  queueNoReplyRefund,
  recordHandOff,
  recordPassedOn,
  recordTeamReply,
  sendDraft,
  openSupportCase,
  recordCaseTurn,
  transitionCase,
  type CaseTurn,
  type CaseTransition,
  type RequestTransition,
} from '../support-case-lifecycle'
import type { ChangeRequestKind, ChangeRequestStatus, SupportCaseStatus } from '../types'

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
  const active: SupportCaseStatus[] = ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR']
  const steps: [CaseTransition, SupportCaseStatus[], SupportCaseStatus[], object][] = [
    ['reopen', active, ['CLOSED', 'NEEDS_HUMAN'], { status: 'OPEN' }],
    ['awaitPatient', active, ['CLOSED', 'NEEDS_HUMAN'], { status: 'WAITING_PATIENT' }],
    ['awaitDoctor', active, ['CLOSED', 'NEEDS_HUMAN'], { status: 'WAITING_DOCTOR' }],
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

  it.each(steps)(
    '%s moves exactly the cases it admits, stamps updated_at and leaves the rest alone',
    async (step, admitted, refused, written) => {
      for (const from of admitted) {
        const target = await caseIn(from)
        const bystander = await caseIn(from)

        expect(await transitionCase(step, target.id, { at }), from).toEqual({
          ok: true,
          value: { ...target, ...written, updatedAt: at },
        })
        expect(await findSupportCase(bystander.id)).toEqual(bystander)
      }
      for (const status of refused) {
        const held = await caseIn(status)

        expect(await transitionCase(step, held.id, { at })).toEqual({
          ok: false,
          refusal: { reason: 'status', status },
        })
        expect(await findSupportCase(held.id)).toEqual(held)
      }
    }
  )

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
    ['approve', 'APPROVED', ['PENDING', 'NEEDS_INFO'], ['APPROVED', 'DECLINED', 'HANDLED']],
    ['decline', 'DECLINED', ['PENDING', 'NEEDS_INFO'], ['APPROVED', 'DECLINED', 'HANDLED']],
    ['needInfo', 'NEEDS_INFO', ['PENDING'], ['NEEDS_INFO', 'APPROVED', 'DECLINED', 'HANDLED']],
    ['handle', 'HANDLED', ['PENDING', 'NEEDS_INFO'], ['APPROVED', 'DECLINED', 'HANDLED']],
  ]

  it.each(decisions)(
    '%s moves exactly the requests it admits, records who and when, and leaves the rest alone',
    async (step, to, admitted, refused) => {
      for (const from of admitted) {
        const before = await requestIn(from)
        const target = await requestIn(from)
        const after = await requestIn(from)

        expect(await decideChangeRequest(step, target.id, { at, decidedBy: 'doc-1' })).toEqual({
          ok: true,
          value: { ...target, status: to, decidedBy: 'doc-1', decidedAt: at },
        })
        expect(await allRequests()).toEqual(expect.arrayContaining([before, after]))
      }
      for (const from of refused) {
        const target = await requestIn(from)

        expect(await decideChangeRequest(step, target.id, { at, decidedBy: 'doc-1' })).toEqual({
          ok: false,
          refusal: { reason: 'status', status: from },
        })
        expect(await allRequests()).toContainEqual(target)
      }
    }
  )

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
      submissionId: null,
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

  it('leaves a waiting or taken-over case as it is when the turn does not reopen it, recording only the message', async () => {
    for (const status of ['WAITING_DOCTOR', 'WAITING_PATIENT', 'NEEDS_HUMAN'] as const) {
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
      expect((await allMessages()).filter(({ caseId }) => caseId === waiting.id)).toEqual([
        recorded.inbound,
      ])
      expect(await allRequests()).toEqual([])
    }
  })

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

  it('keeps an open case with an undecided request open when the turn does not reopen it', async () => {
    for (const status of ['PENDING', 'NEEDS_INFO'] as const) {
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
      expect((await allRequests()).filter(({ caseId }) => caseId === opened.id)).toEqual([waiting])
    }
  })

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

  it('holds a NEEDS_HUMAN case and still queues the request as what it is', async () => {
    const held = await caseIn('NEEDS_HUMAN')
    const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })
    const asked = { ...dates, submissionId: submission.id }

    const recorded = await recordCaseTurn(
      { caseId: held.id },
      turn({ request: asked, step: 'awaitDoctor' })
    )

    expect(recorded).toEqual({
      supportCase: held,
      inbound: inboundRow(held.id, false),
      reply: replyRow(held.id),
      drafted: false,
      request: created(held.id, asked),
      move: { kind: 'held', status: 'NEEDS_HUMAN' },
    })
    expect(await findSupportCase(held.id)).toEqual(held)
    expect(await allRequests()).toEqual([recorded.request])
  })

  it('summarises a held turn without a request by its subject', async () => {
    const held = await caseIn('NEEDS_HUMAN')
    const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })
    const recorded = await recordCaseTurn(
      { caseId: held.id },
      turn({ submissionId: submission.id })
    )

    expect(recorded.request).toEqual(
      created(held.id, {
        kind: 'REVIEW',
        submissionId: submission.id,
        proposed: {},
        summary: 'Where is my note?',
        reason: 'patient wrote while the case is NEEDS_HUMAN',
      })
    )
  })

  it('adds no request to a NEEDS_HUMAN case that already has the same one pending', async () => {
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

  it('moves a WAITING_DOCTOR case with no PENDING request', async () => {
    for (const status of ['NEEDS_INFO', 'APPROVED', 'DECLINED', 'HANDLED'] as const) {
      const waiting = await caseIn('WAITING_DOCTOR')
      await requestOn(waiting.id, status)

      const recorded = await recordCaseTurn({ caseId: waiting.id }, turn({ request: dates }))

      expect(recorded.move).toEqual({ kind: 'moved' })
      expect(recorded.supportCase.status).toBe('OPEN')
      expect(recorded.request).toEqual(status === 'NEEDS_INFO' ? null : created(waiting.id, dates))
    }
  })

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

  describe('a new request on a case that already waits on Jason', () => {
    const refund = {
      kind: 'REFUND' as const,
      submissionId: null,
      proposed: { reason: 'no_longer_needed' },
      summary: 'Refund request',
      reason: 'patient asked for a refund',
    }
    const review = {
      kind: 'REVIEW' as const,
      submissionId: null,
      proposed: {},
      summary: 'A question',
      reason: 'knowledge base cannot answer',
    }
    const later = new Date(at.getTime() + 60_000)

    async function waitingOn(request: NonNullable<CaseTurn['request']>) {
      const waiting = await caseIn('WAITING_DOCTOR')
      const first = await recordCaseTurn({ caseId: waiting.id }, turn({ request, at: openedAt }))
      await transitionCase('awaitDoctor', waiting.id, { at: openedAt })
      if (!first.request) throw new Error('no first request')
      return { caseId: waiting.id, first: first.request }
    }

    async function pendingOn(caseId: string) {
      return (await allRequests()).filter((row) => row.caseId === caseId)
    }

    it('keeps both a Maybe answer and the refund asked after it, each decidable alone', async () => {
      const answer = {
        ...refund,
        kind: 'MAYBE_REPLY' as const,
        proposed: { summary: 'Three days is fine' },
      }
      const { caseId, first } = await waitingOn(answer)

      const second = await recordCaseTurn(
        { caseId },
        turn({ request: refund, step: 'awaitDoctor' })
      )

      expect(second.request).toEqual(created(caseId, refund))
      expect(await pendingOn(caseId)).toEqual([first, second.request])

      await decideChangeRequest(
        'approve',
        first.id,
        { at: later, decidedBy: 'doc@example.com' },
        { subject: 'Re: Maybe', body: 'Yes.', templateId: 'decision_doctor_answer' }
      )
      expect(await pendingOn(caseId)).toContainEqual(second.request)
      expect((await findSupportCase(caseId))?.status).toBe('WAITING_DOCTOR')
    })

    it('adds nothing when the same request is already waiting', async () => {
      const { caseId, first } = await waitingOn(refund)

      const again = await recordCaseTurn({ caseId }, turn({ request: refund, at: later }))

      expect(again.request).toBeNull()
      expect(await pendingOn(caseId)).toEqual([first])
    })

    it('replaces a corrected request under a new id and keeps its place in the queue', async () => {
      const { caseId, first } = await waitingOn(dates)
      const other = await waitingOn(dates)
      const corrected = { ...dates, proposed: { endDate: '2026-12-12' }, summary: 'To Dec 12' }

      const recorded = await recordCaseTurn({ caseId }, turn({ request: corrected, at: later }))

      expect(recorded.request).toEqual({ ...created(caseId, corrected), createdAt: openedAt })
      expect(recorded.request?.id).not.toBe(first.id)
      expect(await pendingOn(caseId)).toEqual([recorded.request])
      expect(await pendingOn(other.caseId)).toEqual([other.first])
      expect(
        await decideChangeRequest('approve', first.id, { at: later, decidedBy: 'doc@example.com' })
      ).toEqual({ ok: false, refusal: { reason: 'missing' } })
    })

    it('raises a mentioned refund to an asked one, and drops it when it is taken back', async () => {
      const { caseId } = await waitingOn({ ...dates, summary: 'Dates; also mentions a refund' })
      for (const note of ['also asked for a refund', 'says they do not want a refund']) {
        const again = { ...dates, summary: `Dates; ${note}` }
        await recordCaseTurn({ caseId }, turn({ request: again, at: later }))
        expect((await pendingOn(caseId)).map((made) => made.summary)).toEqual([again.summary])
      }
    })

    it('saves a refund asked for again after it was taken back', async () => {
      const question = { ...refund, kind: 'REVIEW' as const, proposed: {}, reason: 'unsure' }
      const noted = (note: string) => ({ ...question, summary: `My note; ${note}` })
      const asked = noted('also asked for a refund')
      const { caseId } = await waitingOn({ ...question, summary: 'I also asked for a refund' })
      const saved: (string | undefined)[] = []
      let clock = later.getTime()
      for (const request of [asked, noted('says they do not want a refund'), asked, asked]) {
        clock += 60_000
        const at = new Date(clock)
        saved.push((await recordCaseTurn({ caseId }, turn({ request, at }))).request?.summary)
      }
      expect(saved).toEqual([
        'My note; also asked for a refund',
        'My note; says they do not want a refund',
        'My note; also asked for a refund',
        undefined,
      ])
    })

    it('saves the same dates again when a refund was asked for this time, and keeps saying so', async () => {
      const { caseId } = await waitingOn(dates)
      const withRefund = { ...dates, summary: `${dates.summary}; also asked for a refund` }
      const corrected = { ...dates, proposed: { endDate: '2026-12-12' }, summary: 'To Dec 12' }

      await recordCaseTurn({ caseId }, turn({ request: withRefund, at: later }))
      expect((await pendingOn(caseId)).map((made) => made.summary)).toEqual([withRefund.summary])

      await recordCaseTurn({ caseId }, turn({ request: corrected, at: later }))
      expect((await pendingOn(caseId)).map((made) => made.summary)).toEqual([
        'To Dec 12; also asked for a refund',
      ])
    })

    it('leaves a decided request alone when the patient asks for the same kind again', async () => {
      const { caseId, first } = await waitingOn(dates)
      await waitingOn(refund)
      await decideChangeRequest('decline', first.id, { at: later, decidedBy: 'doc@example.com' })
      const corrected = { ...dates, proposed: { endDate: '2026-12-12' } }

      const recorded = await recordCaseTurn({ caseId }, turn({ request: corrected, at: later }))

      expect(await pendingOn(caseId)).toEqual(
        [
          { ...first, status: 'DECLINED', decidedBy: 'doc@example.com', decidedAt: later },
          { ...created(caseId, corrected), createdAt: later },
        ].map((row) => expect.objectContaining(row))
      )
      expect(recorded.request).toMatchObject({ createdAt: later })
    })

    it('keeps the same kind of request for two orders apart', async () => {
      const one = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const two = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const { caseId, first } = await waitingOn({ ...refund, submissionId: one.id })

      const second = await recordCaseTurn(
        { caseId },
        turn({ request: { ...refund, submissionId: two.id } })
      )

      expect(await pendingOn(caseId)).toEqual([first, second.request])
    })

    it('keeps two different forms apart', async () => {
      const form = { ...refund, kind: 'FORM' as const, proposed: { attachmentId: 'a' } }
      const { caseId, first } = await waitingOn(form)

      const second = await recordCaseTurn(
        { caseId },
        turn({ request: { ...form, proposed: { attachmentId: 'b' } } })
      )

      expect(await pendingOn(caseId)).toEqual([first, second.request])
    })

    it('adds a hand-off beside a doctor decision, and only one', async () => {
      const { caseId, first } = await waitingOn(refund)

      const second = await recordCaseTurn({ caseId }, turn({ request: review }))
      const third = await recordCaseTurn(
        { caseId },
        turn({ request: { ...review, reason: 'no workflow', proposed: { orderGuess: true } } })
      )

      expect(second.request).toEqual(created(caseId, review))
      expect(third.request).toBeNull()
      expect(await pendingOn(caseId)).toEqual([first, second.request])
    })

    it('adds a hand-off that names a change of its own once', async () => {
      const { caseId, first } = await waitingOn(review)
      const named = { ...review, proposed: { requestedChange: 'add the clinic phone' } }

      const second = await recordCaseTurn({ caseId }, turn({ request: named }))
      const third = await recordCaseTurn({ caseId }, turn({ request: named }))
      const fourth = await recordCaseTurn({ caseId }, turn({ request: review }))

      expect(second.request).toEqual(created(caseId, named))
      expect(third.request).toBeNull()
      expect(fourth.request).toBeNull()
      expect(await pendingOn(caseId)).toEqual([first, second.request])
    })

    it('keeps both answers to the doctor', async () => {
      const answer = { ...dates, kind: 'MAYBE_REPLY' as const, proposed: { summary: 'Both notes' } }
      const { caseId, first } = await waitingOn(answer)

      const second = await recordCaseTurn(
        { caseId },
        turn({ request: { ...answer, proposed: { summary: 'Dec 3 to 5' } } })
      )

      expect(await pendingOn(caseId)).toEqual([first, second.request])
    })

    it('never hides an emergency or a failed delivery behind another hand-off', async () => {
      const { caseId } = await waitingOn(review)

      await recordCaseTurn({ caseId }, turn({ request: { ...review, reason: 'emergency' } }))
      await flagUndelivered(caseId, { at, summary: 'My note', reason: 'reply not delivered: x' })

      expect((await pendingOn(caseId)).map((row) => row.reason)).toEqual([
        review.reason,
        'emergency',
        'reply not delivered: x',
      ])
    })

    it('saves a refund beside an emergency once, and deciding it leaves the emergency open', async () => {
      const waiting = await caseIn('OPEN')
      const both = turn({
        request: { ...review, reason: 'emergency' },
        also: refund,
        step: 'awaitDoctor',
      })

      await recordCaseTurn({ caseId: waiting.id }, both)
      await recordCaseTurn({ caseId: waiting.id }, both)

      const rows = await pendingOn(waiting.id)
      expect(rows.map((row) => [row.kind, row.status])).toEqual([
        ['REVIEW', 'PENDING'],
        ['REFUND', 'PENDING'],
      ])
      await decideChangeRequest('decline', rows[1].id, { at: later, decidedBy: 'doc@example.com' })
      expect((await pendingOn(waiting.id)).find((row) => row.kind === 'REVIEW')?.status).toBe(
        'PENDING'
      )
      expect((await findSupportCase(waiting.id))?.status).toBe('WAITING_DOCTOR')
    })

    it('keeps what a second emergency email also asks for', async () => {
      const first = { ...review, reason: 'emergency' }
      const { caseId } = await waitingOn(first)
      const summary = `${first.summary}. May also be about: Extend the note`

      await recordCaseTurn({ caseId }, turn({ request: { ...first, summary } }))

      expect((await pendingOn(caseId)).map((row) => row.summary)).toEqual([first.summary, summary])
    })

    it('does not let a hand-off about one change hide a new question', async () => {
      const { caseId } = await waitingOn({ ...review, proposed: { reason: 'duplicate_charge' } })

      const second = await recordCaseTurn({ caseId }, turn({ request: review }))

      expect(second.request).toEqual(created(caseId, review))
    })

    it('queues a held case again when its reply was only drafted', async () => {
      const { caseId } = await waitingOn(refund)

      const sent = await recordCaseTurn({ caseId }, turn())
      const drafted = await recordCaseTurn({ caseId }, turn({ draft: true }))

      expect(sent.request).toBeNull()
      expect(drafted.request).toMatchObject({
        kind: 'REVIEW',
        reason: 'patient wrote while the case is WAITING_DOCTOR',
      })
    })

    it('does not close a case whose request is still open when a reply resolves the message', async () => {
      for (const status of ['PENDING', 'NEEDS_INFO'] as const) {
        const waiting = await caseIn('WAITING_PATIENT')
        await requestOn(waiting.id, status)

        const recorded = await recordCaseTurn(
          { caseId: waiting.id },
          turn({ step: 'close', answers: false })
        )

        expect(recorded.move).toEqual({ kind: 'moved' })
        expect(recorded.supportCase.status).toBe('WAITING_DOCTOR')
      }
    })
  })

  describe('the order on the case', () => {
    it('saves the order the agent verified, on a new and on a held case', async () => {
      const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const held = await caseIn('NEEDS_HUMAN')
      const bystander = await caseIn('OPEN')

      const opened = await recordCaseTurn(
        { open: { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId: null } },
        turn({ submissionId: submission.id })
      )
      await recordCaseTurn({ caseId: held.id }, turn({ submissionId: submission.id }))

      expect(opened.supportCase.submissionId).toBe(submission.id)
      expect((await findSupportCase(opened.supportCase.id))?.submissionId).toBe(submission.id)
      expect(await findSupportCase(held.id)).toEqual({
        ...held,
        submissionId: submission.id,
        updatedAt: at,
      })
      expect(await findSupportCase(bystander.id)).toEqual(bystander)
    })

    it('follows the newest verified order and keeps it when a message names none', async () => {
      const one = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const two = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const opened = await caseIn('OPEN')

      await recordCaseTurn({ caseId: opened.id }, turn({ submissionId: one.id }))
      await recordCaseTurn({ caseId: opened.id }, turn({ submissionId: two.id }))
      await recordCaseTurn({ caseId: opened.id }, turn())

      expect((await findSupportCase(opened.id))?.submissionId).toBe(two.id)
    })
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

async function whileRequestsAreRefused(run: () => Promise<unknown>) {
  try {
    await db.affected(
      sql`CREATE FUNCTION refuse_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'request refused'; END $$`
    )
    await db.affected(
      sql`CREATE TRIGGER refuse_request BEFORE INSERT ON change_requests FOR EACH ROW EXECUTE FUNCTION refuse_request()`
    )
    await expect(run()).rejects.toThrow('request refused')
  } finally {
    await db.affected(sql`DROP TRIGGER IF EXISTS refuse_request ON change_requests`)
    await db.affected(sql`DROP FUNCTION IF EXISTS refuse_request()`)
  }
}

describe('recordHandOff', () => {
  const inbound = {
    from: 'Pat <pat@example.com>',
    subject: 'My note',
    body: 'I need help.',
    sentAt: openedAt,
  }
  const handOff = {
    at,
    inbound,
    step: 'takeOver' as const,
    reason: 'import failed 3 times: extract: no output',
  }
  const queued = {
    id: expect.any(String),
    kind: 'REVIEW',
    submissionId: null,
    proposed: {},
    summary: 'My note',
    reason: handOff.reason,
    status: 'PENDING',
    decidedBy: null,
    decidedAt: null,
    createdAt: at,
  }

  it('opens a case, keeps the email, takes the case over and queues it for Jason', async () => {
    const recorded = await recordHandOff(
      { open: { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId: null } },
      handOff
    )

    const caseId = recorded.supportCase.id
    expect(recorded.supportCase).toMatchObject({ status: 'NEEDS_HUMAN', updatedAt: at })
    expect(recorded.inbound).toMatchObject({
      caseId,
      direction: 'INBOUND',
      ...inbound,
      outcome: { toJason: { reason: handOff.reason } },
      writtenBy: null,
    })
    expect(await allMessages()).toEqual([recorded.inbound])
    expect(await allRequests()).toEqual([{ ...queued, caseId }])
    expect(await findSupportCase(caseId)).toEqual(recorded.supportCase)
  })

  it('puts the note for Jason after the subject, also when there is none', async () => {
    const open = { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId: null } as const
    await recordHandOff({ open }, { ...handOff, note: 'could not be read' })
    await recordHandOff(
      { open },
      { ...handOff, inbound: { ...inbound, subject: ' ' }, note: 'could not be read' }
    )

    expect((await allRequests()).map(({ summary }) => summary).sort()).toEqual([
      '(no subject). could not be read',
      'My note. could not be read',
    ])
  })

  it('queues an email the agent could not read without silencing the agent', async () => {
    const opened = await caseIn('OPEN')
    const taken = await caseIn('NEEDS_HUMAN')

    await recordHandOff({ caseId: opened.id }, { ...handOff, step: 'awaitDoctor' })
    await recordHandOff({ caseId: taken.id }, { ...handOff, step: 'awaitDoctor' })

    expect((await findSupportCase(opened.id))?.status).toBe('WAITING_DOCTOR')
    expect((await findSupportCase(taken.id))?.status).toBe('NEEDS_HUMAN')
    expect(await allRequests()).toHaveLength(2)
  })

  it('queues an email on a case in any status with the order of the case', async () => {
    for (const status of [
      'OPEN',
      'WAITING_PATIENT',
      'WAITING_DOCTOR',
      'NEEDS_HUMAN',
      'CLOSED',
    ] as const) {
      const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const opened = await caseIn(status)
      await db.affected(
        sql`UPDATE support_cases SET ${set(supportCases, { submissionId: submission.id })} WHERE id = ${opened.id}`
      )

      await recordHandOff({ caseId: opened.id }, handOff)

      expect(await findSupportCase(opened.id)).toMatchObject({
        status: 'NEEDS_HUMAN',
        closedAt: null,
      })
      expect((await allRequests()).filter(({ caseId }) => caseId === opened.id)).toEqual([
        { ...queued, caseId: opened.id, submissionId: submission.id },
      ])
    }
  })

  it('adds no second hand-off, but does not hide behind a doctor decision', async () => {
    const opened = await caseIn('WAITING_DOCTOR')
    await db.affected(
      sql`${insert(changeRequests, { kind: 'REFUND', submissionId: null, proposed: {}, summary: 'Refund', reason: 'asked', caseId: opened.id, status: 'PENDING', createdAt: openedAt })}`
    )

    await recordHandOff({ caseId: opened.id }, handOff)
    await recordHandOff({ caseId: opened.id }, handOff)

    expect((await allRequests()).map((row) => row.kind).sort()).toEqual(['REFUND', 'REVIEW'])
    expect(await allMessages()).toHaveLength(2)
  })

  it('writes nothing when the queue item cannot be written', async () => {
    await whileRequestsAreRefused(() =>
      recordHandOff(
        { open: { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId: null } },
        handOff
      )
    )
    expect(await allMessages()).toEqual([])
    expect(await db.rows(sql`SELECT ${selectAll(supportCases)} FROM support_cases`)).toEqual([])
  })
})

describe('queueNoReplyRefund', () => {
  const queue = (submissionId = 'order', askedAt = openedAt) =>
    queueNoReplyRefund(
      { open: { channel: 'EMAIL', patientEmail: 'pat@example.com', submissionId } },
      { submissionId, askedAt, at }
    )
  const maybe = { id: 'order', maybeEmailSentAt: openedAt }

  async function earlierRequest(
    change: Partial<{
      kind: ChangeRequestKind
      status: ChangeRequestStatus
      submissionId: string
      createdAt: Date
    }>
  ) {
    const { id } = await caseIn('OPEN')
    await db.affected(
      sql`${insert(changeRequests, {
        caseId: id,
        submissionId: 'order',
        kind: 'REFUND',
        status: 'DECLINED',
        proposed: {},
        summary: 'Refund',
        reason: 'patient asked',
        createdAt: openedAt,
        ...change,
      })}`
    )
  }

  it('gives Jason a refund request on a case that waits on him', async () => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, { id: 'other' })

    expect(await queue()).toBe(true)

    const [request] = await allRequests()
    expect(request).toMatchObject({
      kind: 'REFUND',
      status: 'PENDING',
      submissionId: 'order',
      proposed: { reason: 'no_reply' },
      summary: 'Refund: no reply to our question',
      createdAt: at,
    })
    expect(await findSupportCase(request.caseId)).toMatchObject({ status: 'WAITING_DOCTOR' })
  })

  it('adds one request when two runs overlap', async () => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)

    expect((await Promise.all([queue(), queue()])).sort()).toEqual([false, true])
    expect(await allRequests()).toHaveLength(1)
  })

  it('leaves no case behind when the request cannot be written', async () => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)

    await whileRequestsAreRefused(() => queue())

    expect(await db.rows(sql`SELECT ${selectAll(supportCases)} FROM support_cases`)).toEqual([])
  })

  it('adds nothing once the order moved on or was asked something new', async () => {
    await seedSubmission({ status: 'APPROVED', refund: 'none' }, { ...maybe, id: 'approved' })
    await seedSubmission({ status: 'MAYBE', refund: 'refunded' }, { ...maybe, id: 'refunded' })
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)

    expect(await queue('approved')).toBe(false)
    expect(await queue('refunded')).toBe(false)
    expect(await queue('order', at)).toBe(false)
    expect(await queue('order', new Date(openedAt.getTime() - 1000))).toBe(false)
    expect(await allRequests()).toEqual([])
  })

  it.each([
    ['an open refund request from before the question', { status: 'NEEDS_INFO' }],
    ['a decided refund request since the question', { createdAt: at }],
  ] as const)('adds nothing beside %s', async (_name, change) => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)
    await earlierRequest(change)

    expect(await queue()).toBe(false)
  })

  it('ignores older decisions, other kinds and other orders', async () => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, maybe)
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, { id: 'other' })
    await earlierRequest({})
    await earlierRequest({ kind: 'DATES', status: 'PENDING' })
    await earlierRequest({ submissionId: 'other', status: 'PENDING' })

    expect(await queue()).toBe(true)
  })
})

describe('flagUndelivered', () => {
  it('takes the case over and queues the reply that did not go out, without a message', async () => {
    const opened = await caseIn('CLOSED')
    const bystander = await caseIn('OPEN')

    await flagUndelivered(opened.id, { at, summary: 'My note', reason: 'reply not delivered: x' })

    expect(await findSupportCase(opened.id)).toMatchObject({
      status: 'NEEDS_HUMAN',
      closedAt: null,
    })
    expect(await allRequests()).toEqual([
      expect.objectContaining({
        caseId: opened.id,
        kind: 'REVIEW',
        summary: 'My note',
        reason: 'reply not delivered: x',
        status: 'PENDING',
        createdAt: at,
      }),
    ])
    expect(await allMessages()).toEqual([])
    expect(await findSupportCase(bystander.id)).toEqual(bystander)
  })

  it('leaves the case closed when the queue item cannot be written', async () => {
    const closed = await caseIn('CLOSED')

    await whileRequestsAreRefused(() =>
      flagUndelivered(closed.id, { at, summary: 'My note', reason: 'reply not delivered: x' })
    )

    expect(await findSupportCase(closed.id)).toEqual(closed)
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
    submissionId: null,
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

  it('closes a case the team answers from any other open status', async () => {
    for (const status of ['OPEN', 'WAITING_PATIENT', 'NEEDS_HUMAN'] as const) {
      const opened = await caseIn(status)

      await recordTeamReply(opened.id, written)

      expect(await findSupportCase(opened.id)).toMatchObject({ status: 'CLOSED', closedAt: at })
    }
  })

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

  it('changes nothing but the draft when the reply is sent to keep the case open', async () => {
    const opened = await caseIn('WAITING_DOCTOR')
    const handOff = await itemOn(opened.id, 'REVIEW', 'PENDING')
    const empty = await caseIn('NEEDS_HUMAN')

    for (const found of [opened, empty]) {
      expect(await recordTeamReply(found.id, { ...written, keepsOpen: true })).toMatchObject({
        ok: true,
        value: { caseId: found.id, body: 'I have updated your note.' },
      })
      expect(await findSupportCase(found.id)).toEqual(found)
    }
    expect(await requestStatus(handOff.id)).toEqual(handOff)
  })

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

  it('records the line that the team has it, and drops only a draft that says the same', async () => {
    const found = await draftedCase()
    const line = { ...reply, body: 'The team has it.', sentAt: later, templateId: 'passed_to_team' }

    const message = await recordPassedOn(found.id, line, ['queued_review'])

    expect(message).toMatchObject({ ...line, caseId: found.id, direction: 'OUTBOUND' })
    expect(message).toMatchObject({ outcome: null, writtenBy: null })
    expect(await findSupportCase(found.id)).toEqual(found)

    await recordPassedOn(found.id, line, ['ask_correct_dates'])

    expect(await findSupportCase(found.id)).toMatchObject({
      status: found.status,
      draftedAt: null,
      draftBody: null,
    })
    expect(await allReplaced()).toEqual([archived(found.id, 'AGENT_SENT', null)])
  })

  it('keeps the draft when the line cannot be recorded', async () => {
    const found = await draftedCase()
    const broken = { ...reply, sentAt: later, body: null as unknown as string }

    await expect(recordPassedOn(found.id, broken, ['ask_correct_dates'])).rejects.toThrow()

    expect(await findSupportCase(found.id)).toEqual(found)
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

    it('closes a case in every open status', async () => {
      for (const status of ['OPEN', 'WAITING_PATIENT', 'WAITING_DOCTOR', 'NEEDS_HUMAN'] as const) {
        const opened = await caseIn(status)

        expect(await closeCase(opened.id, { at: later, by: 'doc@example.com' })).toMatchObject({
          ok: true,
          value: { status: 'CLOSED' },
        })
      }
    })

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

  describe('handleCase', () => {
    const by = 'doc@example.com'
    async function withRequests(
      status: SupportCaseStatus,
      ...wanted: [ChangeRequestKind, ChangeRequestStatus][]
    ) {
      const found = await caseIn(status)
      const rows = []
      for (const [kind, state] of wanted) {
        const row = await db.one(
          sql`${insert(changeRequests, {
            caseId: found.id,
            submissionId: null,
            kind,
            status: state,
            proposed: {},
            summary: kind,
            reason: 'asked',
            createdAt: openedAt,
          })} RETURNING ${selectAll(changeRequests)}`
        )
        if (!row) throw new Error('no request')
        rows.push(row)
      }
      const [first, second] = [
        await message(found.id, 'INBOUND', openedAt),
        await message(found.id, 'INBOUND', at),
      ]
      await message(found.id, 'OUTBOUND', later)
      const requests = rows.filter((row) => ['PENDING', 'NEEDS_INFO'].includes(row.status))
      return { found, rows, first, seen: { at: later, by, requests, lastInboundId: second.id } }
    }
    const message = (caseId: string, direction: 'INBOUND' | 'OUTBOUND', sentAt: Date) =>
      addCaseMessage({
        caseId,
        direction,
        from: 'pat@example.com',
        subject: 'Note',
        body: 'Hello',
        sentAt,
        outcome: null,
        writtenBy: null,
      })
    const states = async () =>
      new Map((await allRequests()).map((row) => [row.id, [row.status, row.decidedBy]]))

    it('handles every open request and closes the case, leaving decided ones and other cases', async () => {
      for (const status of ['OPEN', 'WAITING_DOCTOR', 'NEEDS_HUMAN', 'CLOSED'] as const) {
        const { found, rows, seen } = await withRequests(
          status,
          ['REFUND', 'PENDING'],
          ['REVIEW', 'PENDING'],
          ['MAYBE_REPLY', 'NEEDS_INFO'],
          ['DATES', 'DECLINED']
        )
        const other = await withRequests('OPEN', ['REFUND', 'PENDING'])

        expect(await handleCase(found.id, seen)).toEqual({ ok: true })

        const after = await states()
        expect(rows.map((row) => after.get(row.id))).toEqual([
          ['HANDLED', by],
          ['APPROVED', by],
          ['HANDLED', by],
          ['DECLINED', null],
        ])
        expect(after.get(other.rows[0].id)).toEqual(['PENDING', null])
        expect((await findSupportCase(found.id))?.status).toBe('CLOSED')
        expect((await findSupportCase(other.found.id))?.status).toBe('OPEN')
      }
    })

    it('changes nothing when the patient wrote or a request is not as it was on screen', async () => {
      const { found, first, rows, seen } = await withRequests(
        'OPEN',
        ['REFUND', 'PENDING'],
        ['DATES', 'PENDING']
      )
      const [refund, dates] = seen.requests
      const order = await seedSubmission({ status: 'APPROVED', refund: 'none' })
      const refused = [
        [{ lastInboundId: first.id }, 'patientWrote'],
        [{ lastInboundId: null }, 'patientWrote'],
        [{ requests: [refund] }, 'requestsChanged'],
        [{ requests: [refund, { ...dates, id: 'replaced' }] }, 'requestsChanged'],
        [{ requests: [refund, { ...dates, status: 'NEEDS_INFO' }] }, 'requestsChanged'],
        [{ requests: [refund, { ...dates, submissionId: order.id }] }, 'requestsChanged'],
        [{ requests: [refund, dates, { ...dates, id: 'gone' }] }, 'requestsChanged'],
      ] as const
      for (const [change, reason] of refused) {
        expect(await handleCase(found.id, { ...seen, ...change })).toEqual({ ok: false, reason })
      }
      const after = await states()
      for (const row of rows) expect(after.get(row.id)).toEqual(['PENDING', null])
      expect((await findSupportCase(found.id))?.status).toBe('OPEN')
    })

    it('refuses while a decision email is unsent, even on a closed case, and when there is no case', async () => {
      const { found, seen } = await withRequests('CLOSED', ['REFUND', 'PENDING'])
      await db.affected(
        sql`UPDATE support_cases SET ${set(supportCases, { draftSubject: 'Re', draftBody: 'Declined', draftedAt: at, draftTemplateId: 'decision_refund_declined' })} WHERE id = ${found.id}`
      )
      expect(await handleCase(found.id, seen)).toEqual({ ok: false, reason: 'unsent' })
      expect((await findSupportCase(found.id))?.draftBody).toBe('Declined')
      expect(await handleCase('missing', seen)).toEqual({ ok: false, reason: 'missing' })
    })

    it('undoes every request when one of them cannot be saved', async () => {
      const { found, rows, seen } = await withRequests(
        'OPEN',
        ['REFUND', 'PENDING'],
        ['DATES', 'PENDING']
      )
      await db.affected(
        sql`CREATE FUNCTION refuse_dates() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN IF NEW.kind = ''DATES'' THEN RAISE EXCEPTION ''refused''; END IF; RETURN NEW; END'`
      )
      await db.affected(
        sql`CREATE TRIGGER refuse_dates BEFORE UPDATE ON change_requests FOR EACH ROW EXECUTE FUNCTION refuse_dates()`
      )
      try {
        await expect(handleCase(found.id, seen)).rejects.toThrow('refused')
      } finally {
        await db.affected(sql`DROP FUNCTION refuse_dates() CASCADE`)
      }
      const after = await states()
      for (const row of rows) expect(after.get(row.id)).toEqual(['PENDING', null])
      expect((await findSupportCase(found.id))?.status).toBe('OPEN')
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

    it('leaves a case someone is handling open', async () => {
      for (const status of ['WAITING_DOCTOR', 'NEEDS_HUMAN'] as const) {
        const opened = await caseIn(status)

        expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toEqual({
          ok: false,
          refusal: { reason: 'waiting' },
        })
        expect(await findSupportCase(opened.id)).toEqual(opened)
      }
    })

    it('closes a case nobody is handling when it has no undecided request', async () => {
      for (const status of ['OPEN', 'WAITING_PATIENT'] as const) {
        const opened = await caseIn(status)
        await requestFor(opened.id, 'APPROVED')
        await requestFor(opened.id, 'DECLINED')

        expect(await closeLinkedCase(opened.id, { at: later, by: 'sms-sync' })).toMatchObject({
          ok: true,
          value: { status: 'CLOSED', closedAt: later },
        })
      }
    })

    it('leaves a case open while a request on it is undecided', async () => {
      for (const status of ['PENDING', 'NEEDS_INFO'] as const) {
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
    })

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

    it('keeps the case open while another request is undecided', async () => {
      for (const status of ['PENDING', 'NEEDS_INFO'] as const) {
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
    })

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

    it('closes a case the team took over once Jason has answered everything on it', async () => {
      const opened = await caseIn('NEEDS_HUMAN')
      const first = await requestOn(opened.id, 'PENDING')
      const second = await requestOn(opened.id, 'PENDING')
      const decision = { at: later, decidedBy: 'doc@example.com' }

      await decideChangeRequest('approve', first.id, decision, decisionDraft)
      expect((await findSupportCase(opened.id))?.status).toBe('NEEDS_HUMAN')
      await decideChangeRequest('approve', second.id, decision, decisionDraft)
      expect((await findSupportCase(opened.id))?.status).toBe('CLOSED')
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

    it('adds one hand-off, beside a doctor decision that is already pending', async () => {
      const found = await closedWithUnsentDecision()
      await requestOn(found.id, 'PENDING')
      const writing = { ...drafting, at: latest, draft: false }

      const first = await recordCaseTurn({ caseId: found.id }, writing)
      const second = await recordCaseTurn({ caseId: found.id }, writing)

      expect(first.request).toMatchObject({ kind: 'REVIEW', status: 'PENDING' })
      expect(second.request).toBeNull()
    })

    it('keeps what the patient asked for while a decision email is unsent', async () => {
      const found = await closedWithUnsentDecision()
      const refund = {
        kind: 'REFUND' as const,
        submissionId: null,
        proposed: { reason: 'other' },
        summary: 'Refund request',
        reason: 'patient asked for a refund',
      }

      const recorded = await recordCaseTurn(
        { caseId: found.id },
        { ...drafting, at: latest, draft: false, request: refund }
      )

      expect(recorded.reply).toBeNull()
      expect(recorded.request).toMatchObject({ ...refund, status: 'PENDING' })
    })

    it('keeps an emergency and its refund while a decision email is unsent and a review is open', async () => {
      const found = await closedWithUnsentDecision()
      const item = { submissionId: null, proposed: {}, summary: 'My note' }
      const sending = { ...drafting, at: latest, draft: false }
      await recordCaseTurn({ caseId: found.id }, sending)

      const recorded = await recordCaseTurn(
        { caseId: found.id },
        {
          ...sending,
          request: { ...item, kind: 'REVIEW', reason: 'emergency' },
          also: { ...item, kind: 'REFUND', reason: 'patient asked for a refund' },
        }
      )

      expect(recorded.reply?.direction).toBe('OUTBOUND')
      expect((await findSupportCase(found.id))?.draftBody).toBe(decisionDraft.body)
      const pending = (await allRequests()).filter((row) => row.status === 'PENDING')
      expect(pending.map((row) => row.reason)).toEqual([
        'patient wrote while a decision email is unsent',
        'emergency',
        'patient asked for a refund',
      ])
    })

    it('keeps the change a hand-off names while a decision email is unsent', async () => {
      const found = await closedWithUnsentDecision()
      const submission = await seedSubmission({ status: 'APPROVED', refund: 'none' })

      const recorded = await recordCaseTurn(
        { caseId: found.id },
        {
          ...drafting,
          at: latest,
          draft: false,
          request: {
            kind: 'REVIEW',
            submissionId: submission.id,
            proposed: { requestedChange: 'add the clinic phone' },
            summary: 'Asks for the clinic phone',
            reason: 'the note was not accepted',
          },
        }
      )

      expect(recorded.request).toMatchObject({
        kind: 'REVIEW',
        submissionId: submission.id,
        proposed: { requestedChange: 'add the clinic phone' },
        summary: 'Asks for the clinic phone',
        reason: 'patient wrote while a decision email is unsent',
      })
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

    it('sends the emergency reply and leaves a question Jason just asked alone', async () => {
      const opened = await caseIn('WAITING_DOCTOR')
      const asked = await requestOn(opened.id, 'NEEDS_INFO')

      const recorded = await recordCaseTurn(
        { caseId: opened.id, seen: { status: 'OPEN', updatedAt: openedAt } },
        {
          ...drafting,
          answers: true,
          at: latest,
          draft: false,
          step: 'awaitDoctor',
          request: {
            kind: 'REVIEW',
            submissionId: null,
            proposed: {},
            summary: 'My note',
            reason: 'emergency',
          },
        }
      )

      expect(recorded.reply?.direction).toBe('OUTBOUND')
      expect(recorded.request?.reason).toBe('emergency')
      expect(await allRequests()).toContainEqual(asked)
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
      expect(rows).toContainEqual({
        ...asked,
        summary: `${asked.summary}. New answer: ${drafting.inbound.body}`,
        status: 'PENDING',
        decidedBy: null,
        decidedAt: null,
      })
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
