import { beforeEach, describe, expect, it, vi } from 'vitest'
import { seedSubmission } from '@/db/__tests__/seed'
import { addCaseMessage, findChangeRequest, findSupportCase } from '@/db/support-cases'
import {
  closeCase,
  decideChangeRequest,
  openSupportCase,
  recordCaseTurn,
  transitionCase,
  type CaseTurn,
  type NewChangeRequest,
} from '@/db/support-case-lifecycle'
import { SubmissionStatus } from '@/db/types'

const mockMarkCaseThreadRead = vi.hoisted(() => vi.fn())

vi.mock('@/lib/email-agent/gmail/send', () => ({
  markCaseThreadRead: mockMarkCaseThreadRead,
}))

import { closeCaseIfSettled, settleSupportCasesForSubmission } from '../settle-submission-cases'

const at = new Date('2026-12-01T15:00:00.000Z')

async function openWithRequest(
  submissionId: string | null,
  request: NewChangeRequest | null,
  change: Partial<CaseTurn> = {}
) {
  const turn = await openWith(submissionId, request, change)
  if (!turn.request) throw new Error('expected request')
  return { supportCase: turn.supportCase, request: turn.request }
}

async function openWith(
  submissionId: string | null,
  request: NewChangeRequest | null,
  change: Partial<CaseTurn> = {}
) {
  const turn = await recordCaseTurn(
    {
      open: {
        channel: 'EMAIL',
        patientEmail: 'pat@example.com',
        submissionId,
      },
    },
    {
      at,
      inbound: {
        from: 'pat@example.com',
        subject: 'Help with my note',
        body: 'Please update my note',
        sentAt: at,
      },
      outcome: {},
      reply: null,
      request,
      step: 'awaitDoctor',
      draft: false,
      reopen: true,
      answers: true,
      ...change,
    }
  )
  return turn
}

beforeEach(() => {
  vi.clearAllMocks()
  mockMarkCaseThreadRead.mockResolvedValue(undefined)
})

describe('settleSupportCasesForSubmission', () => {
  it('takes an order off the refund list when it is approved after no reply', async () => {
    const sub = await seedSubmission({ status: SubmissionStatus.APPROVED, refund: 'none' })
    const listed = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'REFUND',
      proposed: { reason: 'no_reply' },
      summary: 'Refund: no reply',
      reason: 'no reply',
    })

    await settleSupportCasesForSubmission({
      submissionId: sub.id,
      outcome: 'approved',
      by: 'doctor@example.test',
      at,
    })

    expect(await findChangeRequest(listed.request.id)).toMatchObject({ status: 'HANDLED' })
    expect(await findSupportCase(listed.supportCase.id)).toMatchObject({ status: 'CLOSED' })
  })

  it('approves open note requests and closes the linked support case on approval while leaving refund requests open', async () => {
    const sub = await seedSubmission(
      { status: SubmissionStatus.APPROVED, refund: 'none' },
      { email: 'pat@example.com' }
    )
    const note = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'DATES',
      proposed: { firstDay: null, lastDay: '2026-03-04' },
      summary: 'Change dates',
      reason: 'patient asked',
    })
    const refund = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'REFUND',
      proposed: {},
      summary: 'Refund request',
      reason: 'patient asked',
    })

    const closedIds = await settleSupportCasesForSubmission({
      submissionId: sub.id,
      outcome: 'approved',
      by: 'doctor@example.test',
      at,
    })

    expect(closedIds).toEqual([note.supportCase.id])
    expect(await findChangeRequest(note.request.id)).toMatchObject({
      status: 'APPROVED',
      decidedBy: 'doctor@example.test',
    })
    expect(await findSupportCase(note.supportCase.id)).toMatchObject({ status: 'CLOSED' })
    expect(mockMarkCaseThreadRead).toHaveBeenCalledExactlyOnceWith(note.supportCase.id)

    expect(await findChangeRequest(refund.request.id)).toMatchObject({ status: 'PENDING' })
    expect(await findSupportCase(refund.supportCase.id)).toMatchObject({ status: 'WAITING_DOCTOR' })
  })

  it('settles refund requests as approved and note requests as declined on denial when a Stripe refund is recorded', async () => {
    const sub = await seedSubmission(
      { status: SubmissionStatus.DENIED, refund: 'refunded' },
      { email: 'pat@example.com' }
    )
    const first = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'REFUND',
      proposed: {},
      summary: 'Refund request',
      reason: 'patient asked',
    })
    const second = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'DATES',
      proposed: {},
      summary: 'Dates request',
      reason: 'patient asked',
    })

    const closedIds = await settleSupportCasesForSubmission({
      submissionId: sub.id,
      outcome: 'denied',
      by: 'doctor@example.test',
      at,
    })

    expect(new Set(closedIds)).toEqual(new Set([first.supportCase.id, second.supportCase.id]))
    expect(await findChangeRequest(first.request.id)).toMatchObject({ status: 'APPROVED' })
    expect(await findChangeRequest(second.request.id)).toMatchObject({ status: 'DECLINED' })
    expect(await findSupportCase(first.supportCase.id)).toMatchObject({ status: 'CLOSED' })
    expect(await findSupportCase(second.supportCase.id)).toMatchObject({ status: 'CLOSED' })
    expect(mockMarkCaseThreadRead).toHaveBeenCalledTimes(2)
  })

  it('leaves refund requests open on denial when no Stripe refund is recorded while declining note requests', async () => {
    const sub = await seedSubmission(
      { status: SubmissionStatus.DENIED, refund: 'none' },
      { email: 'pat@example.com' }
    )
    const refund = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'REFUND',
      proposed: {},
      summary: 'Refund request',
      reason: 'patient asked',
    })
    const note = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'DATES',
      proposed: {},
      summary: 'Dates request',
      reason: 'patient asked',
    })

    const closedIds = await settleSupportCasesForSubmission({
      submissionId: sub.id,
      outcome: 'denied',
      by: 'doctor@example.test',
      at,
    })

    expect(closedIds).toEqual([note.supportCase.id])
    expect(await findChangeRequest(refund.request.id)).toMatchObject({ status: 'PENDING' })
    expect(await findSupportCase(refund.supportCase.id)).toMatchObject({ status: 'WAITING_DOCTOR' })
    expect(await findChangeRequest(note.request.id)).toMatchObject({ status: 'DECLINED' })
    expect(await findSupportCase(note.supportCase.id)).toMatchObject({ status: 'CLOSED' })
    expect(mockMarkCaseThreadRead).toHaveBeenCalledExactlyOnceWith(note.supportCase.id)
  })
})

describe('what an approval or denial does not answer', () => {
  const FORM = { kind: 'FORM' as const, proposed: { attachmentId: 'a1' } }

  async function settled(
    outcome: 'approved' | 'denied',
    ask: Pick<NewChangeRequest, 'kind' | 'proposed'>
  ) {
    const sub = await seedSubmission(
      { status: outcome === 'approved' ? 'APPROVED' : 'DENIED', refund: 'none' },
      { approvalDiagnosis: 'Viral Infection' }
    )
    const { supportCase, request } = await openWithRequest(sub.id, {
      submissionId: sub.id,
      summary: 's',
      reason: 'patient wrote again while the request waits',
      ...ask,
    })
    await settleSupportCasesForSubmission({
      submissionId: sub.id,
      outcome,
      by: 'doctor@example.test',
      at,
    })
    return [
      (await findChangeRequest(request.id))?.status,
      (await findSupportCase(supportCase.id))?.status,
    ]
  }

  const open = ['PENDING', 'WAITING_DOCTOR']
  const done = ['APPROVED', 'CLOSED']
  const ended = ['DECLINED', 'CLOSED']

  it.each([
    ['a form', FORM, open, open],
    ['a question', { kind: 'REVIEW', proposed: {} }, open, open],
    ['a refund', { kind: 'REFUND', proposed: {} }, open, open],
    ['the answer to a Maybe', { kind: 'MAYBE_REPLY', proposed: { summary: 'ok' } }, done, ended],
    [
      'the days on the note',
      { kind: 'DATES', proposed: { firstDay: '2026-03-02', lastDay: '2026-03-04' } },
      done,
      ended,
    ],
    [
      'another first day',
      { kind: 'DATES', proposed: { firstDay: '2026-03-01', lastDay: null } },
      open,
      ended,
    ],
    [
      'another last day',
      { kind: 'EXTENSION', proposed: { firstDay: null, lastDay: '2026-03-06' } },
      open,
      ended,
    ],
    ['a date change without days', { kind: 'DATES', proposed: {} }, open, ended],
    [
      'the diagnosis on the note',
      { kind: 'DIAGNOSIS', proposed: { diagnosis: 'viral infection' } },
      done,
      ended,
    ],
    ['another diagnosis', { kind: 'DIAGNOSIS', proposed: { diagnosis: 'Migraine' } }, open, ended],
    ['no diagnosis named', { kind: 'DIAGNOSIS', proposed: {} }, open, ended],
  ] as const)('%s', async (_name, ask, onApproval, onDenial) => {
    expect(await settled('approved', ask)).toEqual(onApproval)
    expect(await settled('denied', ask)).toEqual(onDenial)
  })

  it('leaves a case with an open form and an answered Maybe open', async () => {
    const sub = await seedSubmission({ status: 'APPROVED', refund: 'none' })
    const base = { submissionId: sub.id, summary: 's', reason: 'r' }
    const { supportCase, request } = await openWithRequest(sub.id, { ...base, ...FORM })
    await recordCaseTurn(
      { caseId: supportCase.id },
      {
        at,
        inbound: { from: 'pat@example.com', subject: 's', body: 'b', sentAt: at },
        outcome: {},
        reply: null,
        request: { ...base, kind: 'MAYBE_REPLY', proposed: { summary: 'ok' } },
        step: 'awaitDoctor',
        draft: false,
        reopen: true,
        answers: true,
      }
    )

    expect(
      await settleSupportCasesForSubmission({
        submissionId: sub.id,
        outcome: 'approved',
        by: 'doctor@example.test',
        at,
      })
    ).toEqual([])
    expect(await findChangeRequest(request.id)).toMatchObject({ status: 'PENDING' })
    expect(await findSupportCase(supportCase.id)).toMatchObject({ status: 'WAITING_DOCTOR' })
  })

  it('closes a linked case with nothing open, but not one a person took over, a held reply or a form we asked for', async () => {
    const sub = await seedSubmission({ status: 'APPROVED', refund: 'none' })
    const reply = (templateId: string) => ({
      from: 'OnlineDoctorNote Support',
      subject: 's',
      body: 'b',
      sentAt: new Date(at.getTime() + 1000),
      templateId,
    })
    const plain = await openWith(sub.id, null, { step: 'reopen' })
    const taken = await openWith(sub.id, null, { step: 'reopen' })
    await transitionCase('takeOver', taken.supportCase.id, { at })
    await openWith(sub.id, null, { step: 'reopen', reply: reply('kb_answer'), draft: true })
    const form = await openWith(sub.id, null, {
      step: 'awaitPatient',
      reply: reply('ask_form_pdf'),
    })
    await addCaseMessage({
      caseId: form.supportCase.id,
      direction: 'INBOUND',
      from: 'pat@example.test',
      subject: 's',
      body: 'I will send it tonight',
      sentAt: new Date(at.getTime() + 2000),
      outcome: null,
      writtenBy: null,
    })

    expect(
      await settleSupportCasesForSubmission({
        submissionId: sub.id,
        outcome: 'approved',
        by: 'doctor@example.test',
        at,
      })
    ).toEqual([plain.supportCase.id])
  })
})

describe('closeCaseIfSettled', () => {
  it('skips closing when the case holds an unsent decision reply or is already closed', async () => {
    const { supportCase, request } = await openWithRequest(null, {
      submissionId: null,
      kind: 'REFUND',
      proposed: {},
      summary: 'Refund',
      reason: 'r',
    })
    await decideChangeRequest(
      'decline',
      request.id,
      { decidedBy: 'doctor@example.test', at },
      {
        subject: 'Re: Refund',
        body: 'Declined',
        templateId: 'decision_refund_declined',
      }
    )

    expect(await closeCaseIfSettled(supportCase.id, 'doctor@example.test', at)).toBe(false)
    expect(mockMarkCaseThreadRead).not.toHaveBeenCalled()

    const alreadyClosed = await openSupportCase({
      channel: 'EMAIL',
      patientEmail: 'pat@example.com',
      submissionId: null,
      at,
    })
    await closeCase(alreadyClosed.id, { at, by: 'doctor@example.test' })
    expect(await closeCaseIfSettled(alreadyClosed.id, 'doctor@example.test', at)).toBe(false)
  })
})
