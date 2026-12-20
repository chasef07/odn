import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SENDER } from '@/lib/email-agent/senders'
import { resolveIssue } from './actions'

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  decide: vi.fn(),
  revalidate: vi.fn(),
  findRequest: vi.fn(),
  messages: vi.fn(),
  requests: vi.fn(),
  refund: vi.fn(),
  findSubmission: vi.fn(),
  reissue: vi.fn(),
  mail: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: m.getSession } } }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirected')
  }),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('next/cache', () => ({ revalidatePath: m.revalidate }))
vi.mock('@/db/support-case-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/support-case-lifecycle')>()),
  decideChangeRequest: m.decide,
}))
vi.mock('@/db/support-cases', () => ({
  findChangeRequest: m.findRequest,
  listCaseMessages: m.messages,
  listCaseChangeRequests: m.requests,
}))
vi.mock('@/app/admin/_actions/shared', () => ({ refundForCustomer: m.refund }))
vi.mock('@/db/submissions', () => ({ findSubmissionById: m.findSubmission }))
vi.mock('@/lib/email-agent/actions/reissue-note', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-agent/actions/reissue-note')>()),
  reissueNote: m.reissue,
}))
vi.mock('@/lib/email-agent/gmail/send', () => ({ mailCaseDraft: m.mail }))
vi.mock('@/lib/email', () => ({ deliverApprovalEmail: vi.fn() }))

const request = (change: Record<string, unknown> = {}) => ({
  id: 'req_1',
  caseId: 'case_1',
  submissionId: 'sub_1',
  kind: 'REFUND',
  status: 'PENDING',
  proposed: {},
  ...change,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.getSession.mockResolvedValue({
    user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
  })
  m.findRequest.mockResolvedValue(request())
  m.messages.mockResolvedValue([{ subject: 'Refund please' }])
  m.requests.mockResolvedValue([{ status: 'APPROVED' }])
  m.decide.mockResolvedValue({ ok: true, value: {} })
  m.refund.mockResolvedValue({ success: true })
  m.mail.mockResolvedValue({ ok: true })
  m.findSubmission.mockResolvedValue({
    id: 'sub_1',
    paymentAmount: 2495,
    firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
    lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
  })
  m.reissue.mockResolvedValue({ submissionId: 'sub_1', verificationId: 'v2' })
})

describe('resolveIssue', () => {
  it('refunds through the existing refund path, records the approval, emails the patient once and closes the case', async () => {
    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true })

    expect(m.refund).toHaveBeenCalledWith('sub_1', 'doctor_123', expect.any(Date))
    const [transition, id, decision, draft] = m.decide.mock.calls[0]
    expect([transition, id, decision.decidedBy]).toEqual([
      'approve',
      'req_1',
      'doctor@example.test',
    ])
    expect(draft).toMatchObject({
      subject: 'Re: Refund please',
      templateId: 'decision_refund_issued',
      body: expect.stringContaining('a refund of $24.95'),
    })
    expect(m.mail).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: decision.at,
      from: AGENT_SENDER,
      body: draft.body,
      sentBy: 'doctor@example.test',
      tag: null,
      step: 'close',
    })
    expect(m.revalidate).toHaveBeenCalledWith('/admin/changes')
  })

  it('records nothing and sends nothing when the refund fails', async () => {
    m.refund.mockResolvedValue({ success: false, error: 'Failed to process refund: card' })

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'Failed to process refund: card',
    })
    expect(m.decide).not.toHaveBeenCalled()
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('refuses a refund with no payment on the order', async () => {
    m.findSubmission.mockResolvedValue({ id: 'sub_1', paymentAmount: null })

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'No payment is linked to this request',
    })
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('reissues the note with the requested dates, keeping the day that does not change', async () => {
    m.findRequest.mockResolvedValue(
      request({ kind: 'EXTENSION', proposed: { lastDay: '2026-12-04' } })
    )

    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true })
    expect(m.reissue).toHaveBeenCalledWith(
      {
        submissionId: 'sub_1',
        kind: 'DATES',
        value: { firstDayOff: '2026-12-01', lastDayOff: '2026-12-04' },
      },
      { sendPatientEmail: expect.any(Function) }
    )
    expect(m.decide.mock.calls[0][3]).toMatchObject({ templateId: 'decision_note_updated' })
  })

  it('refuses dates that run backwards, without touching the note', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DATES', proposed: { lastDay: '2026-11-20' } }))

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'The last day is before the first day',
    })
    expect(m.reissue).not.toHaveBeenCalled()
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('denies a refund with the refund wording and a date change with the date wording', async () => {
    expect(await resolveIssue('req_1', 'deny')).toEqual({ ok: true })
    expect(m.decide.mock.calls[0][0]).toBe('decline')
    expect(m.decide.mock.calls[0][3]).toMatchObject({ templateId: 'decision_refund_declined' })
    expect(m.refund).not.toHaveBeenCalled()

    m.findRequest.mockResolvedValue(request({ kind: 'DATES' }))
    await resolveIssue('req_1', 'deny')
    expect(m.decide.mock.calls[1][3]).toMatchObject({ templateId: 'decision_dates_declined' })
    expect(m.mail.mock.calls[1][1].step).toBe('close')
  })

  it('emails Jason’s question and waits on the patient', async () => {
    m.requests.mockResolvedValue([{ status: 'NEEDS_INFO' }])

    expect(await resolveIssue('req_1', 'askInfo', ' Which day did you return? ')).toEqual({
      ok: true,
    })
    expect(m.decide.mock.calls[0][0]).toBe('needInfo')
    expect(m.decide.mock.calls[0][3].body).toContain('Which day did you return?')
    expect(m.mail.mock.calls[0][1].step).toBe('awaitPatient')
    expect(await resolveIssue('req_1', 'askInfo', ' ')).toEqual({
      ok: false,
      error: 'Write the message for the patient',
    })
  })

  it('sends Jason’s answer to a question for the doctor', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'FORM' }))

    expect(await resolveIssue('req_1', 'approve', 'We cannot complete that form.')).toEqual({
      ok: true,
    })
    expect(m.decide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_doctor_answer',
      body: expect.stringContaining('We cannot complete that form.'),
    })
    expect(await resolveIssue('req_1', 'approve', '')).toEqual({
      ok: false,
      error: 'Write the message for the patient',
    })
  })

  it('marks a hand-off handled without emailing anyone', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))

    expect(await resolveIssue('req_1', 'handled')).toEqual({ ok: true })
    expect(m.decide.mock.calls[0][3]).toBeNull()
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('refuses an action that does not fit, an unknown one, or a decided request', async () => {
    expect(await resolveIssue('req_1', 'handled')).toEqual({
      ok: false,
      error: 'That action does not fit this request',
    })
    expect(await resolveIssue('req_1', 'apply' as 'approve')).toEqual({
      ok: false,
      error: 'Unknown action',
    })
    m.findRequest.mockResolvedValue(request({ status: 'APPROVED' }))
    expect(await resolveIssue('req_1', 'approve')).toMatchObject({ ok: false })
    m.findRequest.mockResolvedValue(null)
    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'Not updated: the request was not found',
    })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('says the refund went through when the request moved underneath it', async () => {
    m.decide.mockResolvedValue({ ok: false, refusal: { reason: 'status', status: 'APPROVED' } })

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'The refund was issued, but the request was not updated: the status is APPROVED',
    })
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('says so when the email does not go out', async () => {
    m.mail.mockResolvedValue({ ok: false, error: 'Not sent: Gmail refused it (400)' })

    expect(await resolveIssue('req_1', 'deny')).toEqual({
      ok: false,
      error:
        'Decision saved, but the email to the patient was not sent: Not sent: Gmail refused it (400). Send it from the case page.',
    })
  })

  it('redirects a visitor who is not an admin', async () => {
    m.getSession.mockResolvedValue(null)

    await expect(resolveIssue('req_1', 'approve')).rejects.toThrow('redirected')
    expect(m.refund).not.toHaveBeenCalled()
  })
})
