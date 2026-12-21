import { beforeEach, describe, expect, it, vi } from 'vitest'
import { seedSubmission } from '@/db/__tests__/seed'
import { findChangeRequest, findSupportCase } from '@/db/support-cases'
import {
  closeCase,
  decideChangeRequest,
  openSupportCase,
  recordCaseTurn,
  type NewChangeRequest,
} from '@/db/support-case-lifecycle'
import { SubmissionStatus } from '@/db/types'

const mockMarkCaseThreadRead = vi.hoisted(() => vi.fn())

vi.mock('@/lib/email-agent/gmail/send', () => ({
  markCaseThreadRead: mockMarkCaseThreadRead,
}))

import { closeCaseIfSettled, settleSupportCasesForSubmission } from '../settle-submission-cases'

const at = new Date('2026-12-01T15:00:00.000Z')

async function openWithRequest(submissionId: string | null, request: NewChangeRequest) {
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
    }
  )
  if (!turn.request) throw new Error('expected request')
  return { supportCase: turn.supportCase, request: turn.request }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockMarkCaseThreadRead.mockResolvedValue(undefined)
})

describe('settleSupportCasesForSubmission', () => {
  it('approves open note requests and closes the linked support case on approval while leaving refund requests open', async () => {
    const sub = await seedSubmission(
      { status: SubmissionStatus.APPROVED, refund: 'none' },
      { email: 'pat@example.com' }
    )
    const note = await openWithRequest(sub.id, {
      submissionId: sub.id,
      kind: 'DATES',
      proposed: { lastDay: '2026-12-05' },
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
