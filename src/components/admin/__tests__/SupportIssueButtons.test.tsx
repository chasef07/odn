import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SupportIssueButtons } from '../SupportIssueButtons'
import { ChangeRequestCallout, type IssueOrder } from '../inbox/ChangeRequestCallout'
import { SubmissionStatus, type ChangeRequest } from '@/db/types'

const resolveIssue = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue }))

beforeEach(() => {
  resolveIssue.mockReset()
  resolveIssue.mockResolvedValue({ ok: true, warning: null })
  router.refresh.mockReset()
  router.push.mockReset()
})

function request(id: string, change: Partial<ChangeRequest> = {}): ChangeRequest {
  return {
    id,
    caseId: `case_${id}`,
    submissionId: null,
    kind: 'DATES',
    proposed: { firstDay: '2026-12-08', lastDay: '2026-12-10' },
    summary: `summary ${id}`,
    reason: 'r',
    status: 'PENDING',
    decidedBy: null,
    decidedAt: null,
    createdAt: new Date('2026-12-01T15:00:00.000Z'),
    ...change,
  }
}

describe('SupportIssueButtons', () => {
  it('offers a confirmed refund on any issue only while its order is Maybe with a refundable payment', async () => {
    const user = userEvent.setup()
    const order = {
      id: 'sub_1',
      patientFirstName: 'Pat',
      patientLastName: 'Example',
      status: SubmissionStatus.MAYBE,
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
      paymentAmount: 2495,
      stripeRefundId: null,
    }
    const callout = (kind: ChangeRequest['kind'], change: Partial<IssueOrder> = {}) => (
      <ChangeRequestCallout
        request={request('req_1', { kind, proposed: { orderGuess: true } })}
        note={{ ...order, ...change }}
      />
    )
    const button = () => screen.queryByRole('button', { name: 'Refund' })
    const { rerender } = render(callout('REVIEW', { status: SubmissionStatus.APPROVED }))
    expect(button()).toBeNull()
    for (const change of [
      { paymentAmount: null },
      { stripeRefundId: 'pending_sub_1' },
      { stripeRefundId: 're_1' },
    ]) {
      rerender(callout('REVIEW', change))
      expect(button()).toBeNull()
    }
    rerender(callout('MAYBE_REPLY'))
    expect(button()).not.toBeNull()

    rerender(callout('REVIEW'))
    await user.click(button()!)
    expect(resolveIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('guessed which order')
    await user.click(screen.getByRole('button', { name: 'Yes, refund' }))
    expect(resolveIssue).toHaveBeenCalledExactlyOnceWith('req_1', 'refund', '', undefined)
  })

  it('shows the prewritten question in an editable box and sends only the edited text on Maybe', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="dates"
        orderStatus={SubmissionStatus.APPROVED}
        canRefund={false}
        canAskForInfo
        askText="Why do the dates need to change?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    const box = screen.getByRole('textbox', { name: 'Message to the patient' })
    expect(box).toHaveValue('Why do the dates need to change?')
    expect(resolveIssue).not.toHaveBeenCalled()

    await user.clear(box)
    await user.type(box, 'Which day did you return to work?')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))

    expect(resolveIssue).toHaveBeenCalledExactlyOnceWith(
      'req_1',
      'askInfo',
      'Which day did you return to work?',
      undefined
    )
  })

  it('sends nothing when the question is cancelled', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="refund"
        canRefund={false}
        canAskForInfo
        askText="Why?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(resolveIssue).not.toHaveBeenCalled()
  })

  it('starts fresh, with no editor, text or error, when the page shows another request', async () => {
    const user = userEvent.setup()
    resolveIssue.mockResolvedValue({ ok: false, error: 'Something failed' })
    const { rerender } = render(<ChangeRequestCallout request={request('first')} note={null} />)

    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    await user.type(screen.getByRole('textbox'), ' Extra.')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))
    expect(screen.getByRole('alert').textContent).toBe('Something failed')

    rerender(<ChangeRequestCallout request={request('second')} note={null} />)

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Approve' })).not.toBeNull()
  })

  it('opens an editable decline box on Deny for an approved note and stays on warning', async () => {
    const user = userEvent.setup()
    resolveIssue.mockResolvedValue({
      ok: true,
      warning: 'Decision saved, but the email to the patient was not sent: Gmail refused it.',
    })
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="dates"
        orderStatus={SubmissionStatus.APPROVED}
        canRefund={false}
        canAskForInfo
        askText="Why?"
        declineText="Sorry, you have already reached the limit for note changes."
        nextHref="/admin/changes/review?id=req_2"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Deny' }))
    const box = screen.getByRole('textbox', { name: 'Decline message to the patient' })
    expect(box).toHaveValue('Sorry, you have already reached the limit for note changes.')
    await user.click(screen.getByRole('button', { name: 'Send decline & close' }))

    expect(screen.getByRole('status').textContent).toContain('Gmail refused it.')
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
    expect(router.push).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Next issue' }))
    expect(router.push).toHaveBeenCalledExactlyOnceWith('/admin/changes/review?id=req_2')
  })

  it('moves to the next issue when the decision and its email both went through', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="dates"
        orderStatus={SubmissionStatus.APPROVED}
        canRefund={false}
        canAskForInfo
        askText="Why?"
        declineText="Sorry, you have already reached the limit."
        nextHref="/admin/changes/review?id=req_2"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Deny' }))
    await user.click(screen.getByRole('button', { name: 'Send decline & close' }))

    expect(router.push).toHaveBeenCalledExactlyOnceWith('/admin/changes/review?id=req_2')
  })

  it('edits diagnosis and symptoms inline on the same screen and sends them on Approve', async () => {
    const user = userEvent.setup()
    render(
      <ChangeRequestCallout
        request={request('diag', {
          kind: 'DIAGNOSIS',
          submissionId: 'sub_1',
          proposed: { diagnosis: 'Influenza' },
        })}
        note={{
          id: 'sub_1',
          patientFirstName: 'Pat',
          patientLastName: 'Example',
          status: SubmissionStatus.APPROVED,
          firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
          lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
          paymentAmount: 2999,
          stripeRefundId: null,
          approvalDiagnosis: 'Viral URI',
          approvalWithRestrictions: false,
          symptoms: ['Fever'],
          absenceReason: 'Feeling sick',
        }}
      />
    )

    const diagnosisInput = screen.getByLabelText('Diagnosis')
    expect(diagnosisInput).toHaveValue('Influenza')
    await user.clear(diagnosisInput)
    await user.type(diagnosisInput, 'Acute bronchitis')
    await user.click(screen.getByLabelText('Cough'))
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    expect(resolveIssue).toHaveBeenCalledWith(
      'diag',
      'approve',
      '',
      expect.objectContaining({
        noteEdits: expect.objectContaining({
          firstDayOff: '2026-12-01',
          lastDayOff: '2026-12-02',
          diagnosis: 'Acute bronchitis',
          symptoms: ['Fever', 'Cough'],
        }),
      })
    )
  })

  it('lets an admin replace a symptom label the form no longer offers', async () => {
    const user = userEvent.setup()
    render(
      <ChangeRequestCallout
        request={request('diag', {
          kind: 'DIAGNOSIS',
          submissionId: 'sub_1',
          proposed: { diagnosis: 'Influenza' },
        })}
        note={{
          id: 'sub_1',
          patientFirstName: 'Pat',
          patientLastName: 'Example',
          status: SubmissionStatus.APPROVED,
          firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
          lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
          paymentAmount: 2999,
          stripeRefundId: null,
          approvalDiagnosis: 'Viral URI',
          approvalWithRestrictions: false,
          symptoms: ['Fever or chills'],
          absenceReason: 'Feeling sick',
        }}
      />
    )

    expect(screen.getByLabelText('Fever or chills')).toBeChecked()
    await user.click(screen.getByLabelText('Fever or chills'))
    await user.click(screen.getByLabelText('Chills'))
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    expect(resolveIssue).toHaveBeenCalledWith(
      'diag',
      'approve',
      '',
      expect.objectContaining({ noteEdits: expect.objectContaining({ symptoms: ['Chills'] }) })
    )
  })

  it('opens the standard denial reason dialog when denying a pending review order', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_pending"
        kind="note"
        orderStatus={SubmissionStatus.PENDING_REVIEW}
        canRefund={false}
        canAskForInfo
        askText="Need more info?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Deny' }))

    expect(screen.getByRole('dialog')).not.toBeNull()
    expect(screen.getByText('Deny & Refund Submission')).not.toBeNull()
    expect(resolveIssue).not.toHaveBeenCalled()
  })

  it('opens the standard Maybe reason dialog when clicking Maybe on a pending review order', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_pending"
        kind="note"
        orderStatus={SubmissionStatus.PENDING_REVIEW}
        canRefund={false}
        canAskForInfo
        askText="Need more info?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Maybe' }))

    expect(screen.getByRole('dialog')).not.toBeNull()
    expect(screen.getByText('Move to Maybe')).not.toBeNull()
    expect(resolveIssue).not.toHaveBeenCalled()
  })

  it('answers a hand-off in an editable box, or marks it handled without an email', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="handOff"
        canRefund={false}
        canAskForInfo={false}
        askText=""
      />
    )

    await user.click(screen.getByRole('button', { name: 'Answer the patient' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Your answer to the patient' }),
      'We resent your note.'
    )
    await user.click(screen.getByRole('button', { name: 'Send answer to patient' }))
    expect(resolveIssue).toHaveBeenCalledWith('req_1', 'approve', 'We resent your note.', undefined)

    await user.click(screen.getByRole('button', { name: 'Mark as handled' }))
    expect(resolveIssue).toHaveBeenLastCalledWith('req_1', 'handled', '', undefined)
  })

  it('says a refund that started without a known outcome is not a finished refund', () => {
    render(
      <ChangeRequestCallout
        request={request('refund', { kind: 'REFUND', submissionId: 'sub_1', proposed: {} })}
        note={{
          id: 'sub_1',
          patientFirstName: 'Pat',
          patientLastName: 'Example',
          status: 'DENIED',
          firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
          lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
          paymentAmount: 2999,
          stripeRefundId: 'pending_abcd1234-0000',
        }}
      />
    )

    const order = screen.getByRole('region', { name: 'Order' }).textContent
    expect(order).toContain('refund started, outcome unknown')
    expect(order).not.toContain('already refunded')
    expect(screen.queryByText(/note stays valid/)).toBeNull()
  })
})
