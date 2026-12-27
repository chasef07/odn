import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SubmissionStatus } from '@/db/types'
import { AGENT_SENDER } from '@/lib/email-agent/senders'
import {
  chooseOrder,
  findOrders,
  markDecisionReplySent,
  resolveIssue as resolveIssueOnScreen,
  retryDecisionReply,
  tellPatient,
  updateChart,
  type InlineNoteEdits,
  type ResolveIssueOptions,
  type SeenOnScreen,
} from './actions'
import type { IssueAction } from '@/lib/email-agent/decisions'

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  decide: vi.fn(),
  revalidate: vi.fn(),
  findRequest: vi.fn(),
  messages: vi.fn(),
  findCase: vi.fn(),
  requests: vi.fn(),
  closeCase: vi.fn(),
  transitionCase: vi.fn(),
  sendDraft: vi.fn(),
  refund: vi.fn(),
  finishRefund: vi.fn(),
  approveOrReapprove: vi.fn(),
  denyPending: vi.fn(),
  moveToMaybe: vi.fn(),
  settleCases: vi.fn(),
  findSubmission: vi.fn(),
  updateDetails: vi.fn(),
  mail: vi.fn(),
  teamMail: vi.fn(),
  markThreadRead: vi.fn(),
  linkOrder: vi.fn(),
  search: vi.fn(),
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
  closeCase: m.closeCase,
  transitionCase: m.transitionCase,
  sendDraft: m.sendDraft,
}))
vi.mock('@/db/support-cases', () => ({
  findChangeRequest: m.findRequest,
  listCaseMessages: m.messages,
  findSupportCase: m.findCase,
  listCaseChangeRequests: m.requests,
}))
vi.mock('@/app/admin/_actions/shared', () => ({
  refundForCustomer: m.refund,
  finishPendingRefund: m.finishRefund,
  approveOrReapproveOrder: m.approveOrReapprove,
  denyPendingOrder: m.denyPending,
  moveSubmissionToMaybe: m.moveToMaybe,
  settleOrderSupportCases: m.settleCases,
}))
vi.mock('@/db/submissions', () => ({
  findSubmissionById: m.findSubmission,
  updateSubmissionDetails: m.updateDetails,
  searchSubmissionsPage: m.search,
}))
vi.mock('@/db/request-order', () => ({ linkRequestOrder: m.linkOrder }))
vi.mock('@/lib/email-agent/gmail/send', () => ({
  mailCaseDraft: m.mail,
  mailTeamReply: m.teamMail,
  markCaseThreadRead: m.markThreadRead,
}))

const request = (change: Record<string, unknown> = {}) => ({
  id: 'req_1',
  caseId: 'case_1',
  submissionId: 'sub_1',
  kind: 'REFUND',
  status: 'PENDING',
  proposed: {},
  ...change,
})

const DENIAL = { reason: 'Refund (Denial)', note: null } as const

const loadedAt = new Date('2026-12-01T09:00:00.000Z')

const SEEN: SeenOnScreen = {
  orderId: 'sub_1',
  orderUpdatedAt: loadedAt.toISOString(),
  lastInboundId: null,
}

const resolveIssue = (
  id: string,
  action: IssueAction,
  text?: string,
  options?: ResolveIssueOptions
) => resolveIssueOnScreen(id, action, SEEN, text, options)

const order = (change: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  status: SubmissionStatus.APPROVED,
  paymentAmount: 2495,
  stripeRefundId: null,
  firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
  lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
  approvalDiagnosis: null,
  approvalWithRestrictions: false,
  symptoms: ['Fever'],
  otherSymptomText: null,
  additionalInformation: null,
  patientFirstName: 'Pat',
  patientLastName: 'Example',
  notePurpose: 'work',
  otherNotePurpose: null,
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  email: 'pat@example.com',
  patientDateOfBirth: new Date('1990-05-15T00:00:00.000Z'),
  updatedAt: loadedAt,
  ...change,
})

beforeEach(() => {
  vi.clearAllMocks()
  m.getSession.mockResolvedValue({
    user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
  })
  m.findRequest.mockResolvedValue(request())
  m.messages.mockResolvedValue([{ subject: 'Refund please' }])
  m.decide.mockResolvedValue({ ok: true, value: {} })
  m.closeCase.mockResolvedValue({ ok: true, value: {} })
  m.transitionCase.mockResolvedValue({ ok: true, value: {} })
  m.findCase.mockResolvedValue({
    id: 'case_1',
    status: 'WAITING_DOCTOR',
    draftedAt: null,
    draftTemplateId: null,
  })
  m.requests.mockResolvedValue([{ status: 'APPROVED' }])
  m.refund.mockResolvedValue({ success: true })
  m.approveOrReapprove.mockResolvedValue({ success: true })
  m.denyPending.mockResolvedValue({ success: true })
  m.moveToMaybe.mockResolvedValue({ success: true })
  m.settleCases.mockResolvedValue(undefined)
  m.mail.mockResolvedValue({ ok: true })
  m.markThreadRead.mockResolvedValue(undefined)
  m.findSubmission.mockResolvedValue(order())
  m.updateDetails.mockResolvedValue(order())
})

describe('resolveIssue', () => {
  it('refunds through the existing refund path, records the approval, emails the patient once and closes the case', async () => {
    expect(await resolveIssue('req_1', 'approve', '', { denial: DENIAL })).toEqual({
      ok: true,
      warning: null,
    })

    expect(m.refund).toHaveBeenCalledWith('sub_1', 'doctor_123', expect.any(Date), DENIAL)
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
      step: null,
    })
    expect(m.settleCases).toHaveBeenCalledWith(
      'sub_1',
      'denied',
      'doctor@example.test',
      expect.any(Date)
    )
    expect(m.revalidate).toHaveBeenCalledWith('/admin/changes')
  })

  it('refunds a Maybe order once from any issue, settles the issue and sends the refund email', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.PENDING_REVIEW }))
    expect(await resolveIssue('req_1', 'refund')).toMatchObject({ ok: false })
    expect(m.refund).not.toHaveBeenCalled()

    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.MAYBE }))
    expect(await resolveIssue('req_1', 'refund', '', { denial: DENIAL })).toEqual({
      ok: true,
      warning: null,
    })
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW', status: 'DECLINED' }))
    expect(await resolveIssue('req_1', 'refund')).toMatchObject({ ok: false })

    expect(m.refund).toHaveBeenCalledExactlyOnceWith(
      'sub_1',
      'doctor_123',
      expect.any(Date),
      DENIAL
    )
    expect(m.decide).toHaveBeenCalledOnce()
    expect(m.decide.mock.calls[0][0]).toBe('decline')
    expect(m.decide.mock.calls[0][3]).toMatchObject({ templateId: 'decision_refund_issued' })
    expect(m.mail).toHaveBeenCalledOnce()
    expect(m.settleCases).toHaveBeenCalledOnce()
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
    m.findSubmission.mockResolvedValue(order({ paymentAmount: null }))

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'No payment is linked to this request',
    })
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('saves date changes and reissues the note via the normal note email with no extra reply, then closes the case and marks Gmail read', async () => {
    m.findRequest.mockResolvedValue(
      request({ kind: 'EXTENSION', proposed: { lastDay: '2026-12-04' } })
    )

    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true, warning: null })
    expect(m.updateDetails).toHaveBeenCalledWith(
      'sub_1',
      {
        firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
        lastDayOff: new Date('2026-12-04T00:00:00.000Z'),
      },
      expect.any(Date)
    )
    expect(m.approveOrReapprove).toHaveBeenCalledWith({
      submissionId: 'sub_1',
      doctorId: 'doctor_123',
      evaluationDate: undefined,
      diagnosis: undefined,
      withRestrictions: false,
      at: expect.any(Date),
    })
    expect(m.decide.mock.calls[0][3]).toBeNull()
    expect(m.decide.mock.calls[0][4]).toBeNull()
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.closeCase).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      by: 'doctor@example.test',
    })
    expect(m.settleCases).toHaveBeenCalledWith(
      'sub_1',
      'approved',
      'doctor@example.test',
      expect.any(Date)
    )
    expect(m.markThreadRead).toHaveBeenCalledWith('case_1')
  })

  it('saves inline diagnosis, symptoms, and dates on Approve and sends the updated note without an extra support email', async () => {
    m.findRequest.mockResolvedValue(
      request({ kind: 'DIAGNOSIS', proposed: { diagnosis: 'Influenza' } })
    )

    expect(
      await resolveIssue('req_1', 'approve', '', {
        noteEdits: {
          firstDayOff: '2026-12-01',
          lastDayOff: '2026-12-03',
          evaluationDate: '2026-12-02',
          diagnosis: 'Acute bronchitis',
          withRestrictions: true,
          symptoms: ['Fever', 'Cough'],
        },
      })
    ).toEqual({ ok: true, warning: null })

    expect(m.updateDetails).toHaveBeenCalledWith(
      'sub_1',
      {
        firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
        lastDayOff: new Date('2026-12-03T00:00:00.000Z'),
        symptoms: ['Fever', 'Cough'],
      },
      expect.any(Date)
    )
    expect(m.approveOrReapprove).toHaveBeenCalledWith({
      submissionId: 'sub_1',
      doctorId: 'doctor_123',
      evaluationDate: '2026-12-02',
      diagnosis: 'Acute bronchitis',
      withRestrictions: true,
      at: expect.any(Date),
    })
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.closeCase).toHaveBeenCalledOnce()
    expect(m.markThreadRead).toHaveBeenCalledWith('case_1')
  })

  it('sends the optional message in the thread after the note, and settles the order', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DIAGNOSIS', proposed: { diagnosis: 'Flu' } }))

    expect(await resolveIssue('req_1', 'approve', ' Feel better. ')).toEqual({
      ok: true,
      warning: null,
    })

    expect(m.decide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_doctor_answer',
      body: expect.stringContaining('Feel better.'),
    })
    expect(m.mail).toHaveBeenCalledOnce()
    expect(m.settleCases.mock.calls[0].slice(0, 2)).toEqual(['sub_1', 'approved'])
  })

  it('holds the optional message, and says what it was, when the note email failed', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DIAGNOSIS', proposed: { diagnosis: 'Flu' } }))
    m.approveOrReapprove.mockResolvedValue({ success: true, warning: 'The note email failed' })

    const result = await resolveIssue('req_1', 'approve', 'Feel better.')

    expect(result).toMatchObject({ ok: true, warning: expect.stringContaining('"Feel better."') })
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('refuses dates that run backwards, without touching the note', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DATES', proposed: { lastDay: '2026-11-20' } }))

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'The last day is before the first day',
    })
    expect(m.updateDetails).not.toHaveBeenCalled()
    expect(m.approveOrReapprove).not.toHaveBeenCalled()
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('denies a refund and an already-approved date change with editable decline emails and no refund', async () => {
    expect(await resolveIssue('req_1', 'deny')).toEqual({ ok: true, warning: null })
    expect(m.decide.mock.calls[0][0]).toBe('decline')
    expect(m.decide.mock.calls[0][3]).toMatchObject({ templateId: 'decision_refund_declined' })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.denyPending).not.toHaveBeenCalled()

    m.findRequest.mockResolvedValue(request({ kind: 'DATES' }))
    await resolveIssue('req_1', 'deny', 'Sorry, you have already reached the limit.')
    expect(m.decide.mock.calls[1][3]).toMatchObject({
      templateId: 'decision_dates_declined',
      body: expect.stringContaining('Sorry, you have already reached the limit.'),
    })
    expect(m.denyPending).not.toHaveBeenCalled()
    expect(m.mail.mock.calls[1][1].step).toBeNull()
  })

  it('runs the standard denial & refund workflow when denying a pending review or maybe order', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'MAYBE_REPLY' }))
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.MAYBE }))

    const denial = { reason: 'Legal' as const, note: null }
    expect(await resolveIssue('req_1', 'deny', '', { denial })).toEqual({
      ok: true,
      warning: null,
    })

    expect(m.denyPending).toHaveBeenCalledWith({
      submissionId: 'sub_1',
      input: denial,
      doctorId: 'doctor_123',
      at: expect.any(Date),
    })
    expect(m.decide.mock.calls[0][0]).toBe('decline')
    expect(m.decide.mock.calls[0][3]).toBeNull()
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.closeCase).toHaveBeenCalledOnce()
    expect(m.settleCases).toHaveBeenCalledWith(
      'sub_1',
      'denied',
      'doctor@example.test',
      expect.any(Date)
    )
    expect(m.markThreadRead).toHaveBeenCalledWith('case_1')
  })

  it('runs the standard Maybe workflow on a pending review order without sending an extra support email', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DATES' }))
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.PENDING_REVIEW }))

    const maybe = {
      reason: 'Date Question' as const,
      internalNote: 'Clarify return date',
    }
    expect(await resolveIssue('req_1', 'askInfo', '', { maybe })).toEqual({
      ok: true,
      warning: null,
    })

    expect(m.moveToMaybe).toHaveBeenCalledWith({
      transition: 'maybe',
      submissionId: 'sub_1',
      doctorId: 'doctor_123',
      input: maybe,
      revalidatePaths: ['/admin', '/admin/review', '/admin/maybe', '/admin/search/sub_1'],
    })
    expect(m.decide.mock.calls[0][0]).toBe('needInfo')
    expect(m.decide.mock.calls[0][3]).toBeNull()
    expect(m.transitionCase).toHaveBeenCalledWith('awaitPatient', 'case_1', {
      at: expect.any(Date),
    })
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.markThreadRead).toHaveBeenCalledWith('case_1')
  })

  it('emails Jason’s question and waits on the patient', async () => {
    expect(await resolveIssue('req_1', 'askInfo', ' Which day did you return? ')).toEqual({
      ok: true,
      warning: null,
    })
    expect(m.decide.mock.calls[0][0]).toBe('needInfo')
    expect(m.decide.mock.calls[0][3].body).toContain('Which day did you return?')
    expect(await resolveIssue('req_1', 'askInfo', ' ')).toEqual({
      ok: false,
      error: 'Write the message for the patient',
    })
  })

  it('sends Jason’s answer to a question for the doctor', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'FORM' }))

    expect(await resolveIssue('req_1', 'approve', 'We cannot complete that form.')).toEqual({
      ok: true,
      warning: null,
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

  it('marks a hand-off handled without emailing anyone, and closes a case with nothing left', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))
    m.findCase.mockResolvedValue({
      id: 'case_1',
      status: 'OPEN',
      draftedAt: null,
      draftTemplateId: null,
    })
    m.requests.mockResolvedValue([{ status: 'APPROVED' }, { status: 'DECLINED' }])

    expect(await resolveIssue('req_1', 'handled')).toEqual({ ok: true, warning: null })
    expect(m.decide.mock.calls[0][3]).toBeNull()
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.closeCase).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      by: 'doctor@example.test',
    })
    expect(m.markThreadRead).toHaveBeenCalledWith('case_1')
  })

  it('closes a case waiting for a form when Jason marks it handled, but not when he approves a note', async () => {
    m.messages.mockResolvedValue([
      { subject: 'School form', direction: 'INBOUND', templateId: null },
      { subject: 'Re: School form', direction: 'OUTBOUND', templateId: 'ask_form_pdf' },
    ])

    m.findRequest.mockResolvedValue(request({ kind: 'DIAGNOSIS' }))
    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true, warning: null })
    expect(m.closeCase).not.toHaveBeenCalled()

    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))
    m.requests.mockResolvedValue([{ status: 'APPROVED' }, { status: 'PENDING' }])
    expect(await resolveIssue('req_1', 'handled')).toEqual({ ok: true, warning: null })
    expect(m.closeCase).not.toHaveBeenCalled()

    m.requests.mockResolvedValue([{ status: 'APPROVED' }])
    expect(await resolveIssue('req_1', 'handled')).toEqual({ ok: true, warning: null })
    expect(m.closeCase).toHaveBeenCalledExactlyOnceWith('case_1', {
      at: expect.any(Date),
      by: 'doctor@example.test',
    })
  })

  it("emails Jason's answer to a hand-off in the patient's thread", async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))

    expect(await resolveIssue('req_1', 'approve', 'We resent your note.')).toEqual({
      ok: true,
      warning: null,
    })
    expect(m.decide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_doctor_answer',
      body: expect.stringContaining('We resent your note.'),
    })
    expect(m.mail).toHaveBeenCalled()
    expect(await resolveIssue('req_1', 'approve', '')).toEqual({
      ok: false,
      error: 'Write the message for the patient',
    })
  })

  it('keeps the case as it is when another request is open, a decision reply is held, or the case is closed', async () => {
    const cases = [
      [{ status: 'OPEN', draftedAt: null, draftTemplateId: null }, 'NEEDS_INFO'],
      [
        { status: 'OPEN', draftedAt: new Date(), draftTemplateId: 'decision_refund_declined' },
        'APPROVED',
      ],
      [{ status: 'CLOSED', draftedAt: null, draftTemplateId: null }, 'APPROVED'],
    ] as const
    for (const [found, other] of cases) {
      m.closeCase.mockClear()
      m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' }))
      m.findCase.mockResolvedValue({ id: 'case_1', ...found })
      m.requests.mockResolvedValue([{ status: 'APPROVED' }, { status: other }])

      await resolveIssue('req_1', 'handled')

      expect(m.closeCase).not.toHaveBeenCalled()
    }
  })

  it('decides nothing while an earlier decision email on the case is unsent, so that email is not lost', async () => {
    m.findCase.mockResolvedValue({
      id: 'case_1',
      status: 'WAITING_DOCTOR',
      draftedAt: loadedAt,
      draftTemplateId: 'decision_refund_issued',
    })

    expect(await resolveIssue('req_1', 'approve')).toMatchObject({
      ok: false,
      error: expect.stringContaining('was not sent'),
    })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('refuses to decline an order that needs a denial reason without one', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DATES' }))
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.MAYBE }))

    expect(await resolveIssue('req_1', 'deny', 'Sorry, no.')).toMatchObject({ ok: false })
    expect(m.decide).not.toHaveBeenCalled()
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
      error: expect.stringContaining('no longer here'),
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

  it('keeps the decision and says so when the email does not go out', async () => {
    m.mail.mockResolvedValue({ ok: false, error: 'Not sent: Gmail refused it (400)' })

    expect(await resolveIssue('req_1', 'deny')).toEqual({
      ok: true,
      warning: 'The email to the patient was not sent: Not sent: Gmail refused it (400).',
    })
    expect(m.decide).toHaveBeenCalledOnce()
  })

  it('records a date change once when the new note is issued but its email fails, and never reissues on a second click', async () => {
    m.findRequest.mockResolvedValue(
      request({ kind: 'DATES', proposed: { firstDay: '2026-12-18', lastDay: '2026-12-19' } })
    )
    m.approveOrReapprove.mockResolvedValue({
      success: true,
      warning: 'Note updated, but approval email failed: key',
    })

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: true,
      warning: 'Note updated, but approval email failed: key. Resend the note from the order page.',
    })
    expect(m.decide.mock.calls[0][0]).toBe('approve')
    expect(m.decide.mock.calls[0][4]).toEqual({
      summary: 'Resend the new note: its email failed',
      reason: 'note email failed: resend the note from the order page',
    })
    expect(m.mail).not.toHaveBeenCalled()
    expect(m.closeCase).not.toHaveBeenCalled()

    m.findRequest.mockResolvedValue(request({ kind: 'DATES', status: 'APPROVED' }))
    expect(await resolveIssue('req_1', 'approve')).toMatchObject({ ok: false })
    expect(m.approveOrReapprove).toHaveBeenCalledOnce()
    expect(m.decide).toHaveBeenCalledOnce()
  })

  it('records a refund that already went through without refunding again', async () => {
    m.findSubmission.mockResolvedValue(order({ stripeRefundId: 're_1' }))

    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true, warning: null })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.decide.mock.calls[0][0]).toBe('approve')
    expect(m.decide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_refund_issued',
      body: expect.stringContaining('$24.95'),
    })
  })

  it('finishes a refund whose outcome is unknown, and decides nothing while it stays unknown', async () => {
    const pending = order({ status: SubmissionStatus.DENIED, stripeRefundId: 'pending_sub_1' })
    m.findSubmission.mockResolvedValue(pending)
    m.finishRefund.mockResolvedValueOnce({ success: false, error: 'Stripe did not answer' })

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'Stripe did not answer',
    })
    expect(m.decide).not.toHaveBeenCalled()

    m.finishRefund.mockResolvedValueOnce({ success: true })
    expect(await resolveIssue('req_1', 'approve')).toMatchObject({ ok: true })
    expect(m.finishRefund.mock.calls[1][0]).toBe(pending)
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.decide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_refund_issued',
      body: expect.stringContaining('$24.95'),
    })
  })

  it('refuses to deny a refund request once the order has a refund or pending reservation', async () => {
    for (const stripeRefundId of ['re_1', 'pending_sub_1']) {
      m.findSubmission.mockResolvedValue(order({ stripeRefundId }))

      expect(await resolveIssue('req_1', 'deny')).toEqual({
        ok: false,
        error: 'This order already has a refund, so it cannot be denied. Approve to record it.',
      })
      expect(m.decide).not.toHaveBeenCalled()
      expect(m.mail).not.toHaveBeenCalled()
    }
  })

  it('records dates that are already on the note without issuing another note', async () => {
    m.findRequest.mockResolvedValue(
      request({ kind: 'DATES', proposed: { firstDay: '2026-12-01', lastDay: '2026-12-02' } })
    )

    expect(await resolveIssue('req_1', 'approve')).toEqual({ ok: true, warning: null })
    expect(m.approveOrReapprove).not.toHaveBeenCalled()
    expect(m.decide.mock.calls[0][0]).toBe('approve')
  })

  it('records nothing when the note cannot be approved', async () => {
    m.findRequest.mockResolvedValue(request({ kind: 'DATES', proposed: { lastDay: '2026-12-04' } }))
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.DENIED }))

    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: 'Cannot approve submission with status: DENIED',
    })
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('redirects a visitor who is not an admin', async () => {
    m.getSession.mockResolvedValue(null)

    await expect(resolveIssue('req_1', 'approve')).rejects.toThrow('redirected')
    expect(m.refund).not.toHaveBeenCalled()
  })
})

describe('deciding only what was on screen', () => {
  const nothingHappened = () => {
    for (const effect of [
      m.refund,
      m.denyPending,
      m.moveToMaybe,
      m.updateDetails,
      m.approveOrReapprove,
      m.decide,
      m.mail,
      m.settleCases,
    ]) {
      expect(effect).not.toHaveBeenCalled()
    }
  }

  it('refunds nothing when the request points to another order than the one shown', async () => {
    const shown = { ...SEEN, orderId: 'sub_other' }

    expect(await resolveIssueOnScreen('req_1', 'approve', shown)).toEqual({
      ok: false,
      error: expect.stringContaining('now points to another order'),
    })
    expect(
      await resolveIssueOnScreen('req_1', 'approve', { ...SEEN, orderId: null })
    ).toMatchObject({ ok: false })
    nothingHappened()
  })

  it('does nothing when the chart changed or the patient wrote after the page opened', async () => {
    m.findSubmission.mockResolvedValue(order({ updatedAt: new Date('2026-12-01T09:05:00.000Z') }))
    expect(await resolveIssue('req_1', 'approve')).toEqual({
      ok: false,
      error: expect.stringContaining('this chart changed after you opened it'),
    })

    m.findSubmission.mockResolvedValue(order())
    m.messages.mockResolvedValue([
      { id: 'in_1', direction: 'INBOUND', subject: 'Refund please' },
      { id: 'in_2', direction: 'INBOUND', subject: 'Never mind, keep it' },
      { id: 'out_1', direction: 'OUTBOUND', subject: 'Re: Refund please' },
    ])
    const shown = { ...SEEN, lastInboundId: 'in_1' }
    for (const action of ['approve', 'deny'] as const) {
      expect(await resolveIssueOnScreen('req_1', action, shown)).toEqual({
        ok: false,
        error: expect.stringContaining('the patient wrote again after you opened this'),
      })
    }
    nothingHappened()

    expect(
      await resolveIssueOnScreen('req_1', 'approve', { ...SEEN, lastInboundId: 'in_2' })
    ).toEqual({ ok: true, warning: null })
  })
})

describe('updateChart', () => {
  const edits = (change: Partial<InlineNoteEdits> = {}): InlineNoteEdits => ({
    firstDayOff: '2026-12-01',
    lastDayOff: '2026-12-02',
    evaluationDate: '2026-12-01',
    diagnosis: '',
    withRestrictions: false,
    ...change,
  })

  beforeEach(() => m.findRequest.mockResolvedValue(request({ kind: 'REVIEW' })))

  it('saves a corrected email and birth date, sends the note and settles the order', async () => {
    const corrected = edits({
      evaluationDate: '2026-11-30',
      email: ' new@example.com ',
      patientDateOfBirth: '1991-05-15',
    })
    expect(await updateChart('req_1', SEEN, corrected)).toEqual({ ok: true, warning: null })

    expect(m.updateDetails).toHaveBeenCalledExactlyOnceWith(
      'sub_1',
      { email: 'new@example.com', patientDateOfBirth: new Date('1991-05-15T00:00:00.000Z') },
      expect.any(Date)
    )
    expect(m.approveOrReapprove).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ submissionId: 'sub_1', evaluationDate: '2026-11-30' })
    )
    expect(m.settleCases).toHaveBeenCalledExactlyOnceWith(
      'sub_1',
      'approved',
      'doctor@example.test',
      expect.any(Date)
    )
  })

  it('keeps the request open and says so when the note email fails', async () => {
    m.approveOrReapprove.mockResolvedValue({ success: true, warning: 'The email failed to send' })

    expect(await updateChart('req_1', SEEN, edits())).toEqual({
      ok: true,
      warning: 'The email failed to send. This request stays open; send the note again.',
    })
    expect(m.settleCases).not.toHaveBeenCalled()
  })

  it('says the chart was saved when only the note could not be made', async () => {
    m.approveOrReapprove.mockResolvedValue({ success: false, error: 'No PDF' })

    expect(await updateChart('req_1', SEEN, edits({ lastDayOff: '2026-12-03' }))).toEqual({
      ok: false,
      error: 'The chart was saved, but the note was not sent: No PDF',
    })
  })

  it('touches nothing when an edit is invalid, the order cannot take a note, or the page is old', async () => {
    const refused = async (change: Partial<InlineNoteEdits>) =>
      expect(await updateChart('req_1', SEEN, edits(change))).toMatchObject({ ok: false })
    await refused({ email: 'not an email' })
    await refused({ patientDateOfBirth: '2999-01-01' })
    await refused({ lastDayOff: '2026-11-01' })
    m.findSubmission.mockResolvedValue(order({ status: SubmissionStatus.MANUAL }))
    await refused({ lastDayOff: '2026-12-03' })
    m.findSubmission.mockResolvedValue(order({ stripeRefundId: 're_1' }))
    await refused({ lastDayOff: '2026-12-03' })
    m.findSubmission.mockResolvedValue(order({ updatedAt: new Date('2026-12-02T00:00:00.000Z') }))
    await refused({ lastDayOff: '2026-12-03' })
    m.findSubmission.mockResolvedValue(order())
    m.findRequest.mockResolvedValue(request({ kind: 'REVIEW', status: 'APPROVED' }))
    await refused({ lastDayOff: '2026-12-03' })

    expect(m.updateDetails).not.toHaveBeenCalled()
    expect(m.approveOrReapprove).not.toHaveBeenCalled()
  })
})

describe('chooseOrder', () => {
  it('links the shown requests of one case to the picked order', async () => {
    m.linkOrder.mockResolvedValue(['req_1', 'req_2'])

    expect(await chooseOrder(['req_1', 'req_2'], { from: null, to: 'sub_9' })).toEqual({
      ok: true,
      warning: null,
    })
    expect(m.linkOrder).toHaveBeenCalledExactlyOnceWith(['req_1', 'req_2'], {
      from: null,
      to: 'sub_9',
    })
  })

  it('refuses requests of two cases, a missing order, and reports one that moved meanwhile', async () => {
    m.findRequest.mockImplementation(async (id: string) => request({ id, caseId: `case_${id}` }))
    expect(await chooseOrder(['a', 'b'], { from: null, to: 'sub_9' })).toMatchObject({ ok: false })
    m.findRequest.mockResolvedValue(request())
    m.findSubmission.mockResolvedValue(null)
    expect(await chooseOrder(['a'], { from: null, to: 'gone' })).toMatchObject({ ok: false })
    expect(m.linkOrder).not.toHaveBeenCalled()

    m.findSubmission.mockResolvedValue(order())
    m.linkOrder.mockResolvedValue([])
    expect(await chooseOrder(['a'], { from: null, to: 'sub_9' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('decided or moved'),
    })
  })
})

describe('findOrders', () => {
  it('searches by email, order number or name, whichever was typed', async () => {
    m.search.mockResolvedValue({ submissions: [order()], total: 7 })

    for (const [typed, search] of [
      ['Pat@Example.com', { by: 'email', term: 'pat@example.com' }],
      ['#ABCD1234', { by: 'idPrefix', prefix: 'abcd1234' }],
      ['Pat Q Example', { by: 'fullName', firstName: 'Pat', lastName: 'Example' }],
      ['Example', { by: 'anyName', term: 'Example' }],
    ] as const) {
      expect(await findOrders(typed)).toMatchObject({ orders: [{ id: 'sub_1' }], total: 7 })
      expect(m.search).toHaveBeenLastCalledWith(search, { skip: 0, take: 5 })
    }
    m.search.mockClear()
    expect(await findOrders('  ')).toEqual({ orders: [], total: 0 })
    expect(m.search).not.toHaveBeenCalled()
  })
})

describe('tellPatient', () => {
  it('emails the patient and decides nothing', async () => {
    m.teamMail.mockResolvedValue({ ok: true })

    expect(await tellPatient('req_1', SEEN, 'I will look tonight.')).toEqual({
      ok: true,
      warning: null,
    })

    expect(m.teamMail).toHaveBeenCalledExactlyOnceWith(
      'case_1',
      expect.objectContaining({
        subject: 'Re: Refund please',
        body: expect.stringContaining('I will look tonight.'),
        writtenBy: 'doctor@example.test',
      })
    )
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('sends nothing while a "Needs a look" item is open, because a team reply would close it', async () => {
    m.requests.mockResolvedValue([
      { kind: 'REFUND', status: 'PENDING' },
      { kind: 'REVIEW', status: 'PENDING' },
    ])

    expect(await tellPatient('req_1', SEEN, 'Hi')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Needs a look'),
    })
    expect(m.teamMail).not.toHaveBeenCalled()
  })

  it('sends nothing on an old page or over an unsent decision email, and reports a failed send', async () => {
    expect(await tellPatient('req_1', { ...SEEN, lastInboundId: 'old' }, 'Hi')).toMatchObject({
      ok: false,
    })
    m.findCase.mockResolvedValueOnce({ draftTemplateId: 'decision_refund_issued' })
    expect(await tellPatient('req_1', SEEN, 'Hi')).toMatchObject({ ok: false })
    expect(m.teamMail).not.toHaveBeenCalled()

    m.teamMail.mockResolvedValue({ ok: false, error: 'Not sent: Gmail refused it' })
    expect(await tellPatient('req_1', SEEN, 'Hi')).toEqual({
      ok: false,
      error: 'Not sent: Gmail refused it',
    })
  })
})

describe('markDecisionReplySent', () => {
  const drafted = new Date('2026-12-01T15:00:00.000Z')

  it('records the unsent decision email as sent, without Gmail', async () => {
    m.findCase.mockResolvedValue({
      id: 'case_1',
      draftedAt: drafted,
      draftBody: 'The doctor declined.',
      draftTemplateId: 'decision_refund_declined',
    })
    m.sendDraft.mockResolvedValue({ ok: true, value: {} })

    expect(await markDecisionReplySent('case_1')).toEqual({ ok: true, warning: null })
    expect(m.sendDraft).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: drafted,
      from: AGENT_SENDER,
      body: 'The doctor declined.',
      sentBy: 'doctor@example.test',
      tag: null,
      step: null,
    })
    expect(m.mail).not.toHaveBeenCalled()
  })

  it('refuses a case whose draft is not a decision', async () => {
    m.findCase.mockResolvedValue({
      id: 'case_1',
      draftedAt: drafted,
      draftBody: 'We resent your note.',
      draftTemplateId: 'note_resent',
    })

    expect(await markDecisionReplySent('case_1')).toMatchObject({ ok: false })
    expect(m.sendDraft).not.toHaveBeenCalled()
  })
})

describe('retryDecisionReply', () => {
  const drafted = new Date('2026-12-01T15:00:00.000Z')

  it("sends the case's unsent decision email again, without deciding anything", async () => {
    m.findCase.mockResolvedValue({
      id: 'case_1',
      draftedAt: drafted,
      draftBody: 'The doctor declined.',
      draftTemplateId: 'decision_refund_declined',
    })

    expect(await retryDecisionReply('case_1')).toEqual({ ok: true, warning: null })
    expect(m.mail).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: drafted,
      from: AGENT_SENDER,
      body: 'The doctor declined.',
      sentBy: 'doctor@example.test',
      tag: null,
      step: null,
    })
    expect(m.decide).not.toHaveBeenCalled()
    expect(m.approveOrReapprove).not.toHaveBeenCalled()

    m.mail.mockResolvedValue({ ok: false, error: 'Not sent: Gmail refused it (400)' })
    expect(await retryDecisionReply('case_1')).toEqual({
      ok: false,
      error: 'Not sent: Gmail refused it (400)',
    })
  })

  it('refuses a case whose draft is the agent’s suggestion, not a decision', async () => {
    m.findCase.mockResolvedValue({
      id: 'case_1',
      draftedAt: drafted,
      draftBody: 'We resent your note.',
      draftTemplateId: 'note_resent',
    })

    expect(await retryDecisionReply('case_1')).toEqual({
      ok: false,
      error: 'Not sent: there is no unsent decision email on this case',
    })
    expect(m.mail).not.toHaveBeenCalled()
  })
})
