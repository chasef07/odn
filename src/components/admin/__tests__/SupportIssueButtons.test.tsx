import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SupportIssueButtons } from '../SupportIssueButtons'
import { ChangeRequestCallout } from '../inbox/ChangeRequestCallout'
import type { ChangeRequest } from '@/db/types'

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
  it('shows the prewritten question in an editable box and sends only the edited text', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="dates"
        refundLabel={null}
        canAskForInfo
        askText="Why do the dates need to change?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Ask patient for more info' }))
    const box = screen.getByRole('textbox', { name: 'Message to the patient' })
    expect(box).toHaveValue('Why do the dates need to change?')
    expect(resolveIssue).not.toHaveBeenCalled()

    await user.clear(box)
    await user.type(box, 'Which day did you return to work?')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))

    expect(resolveIssue).toHaveBeenCalledExactlyOnceWith(
      'req_1',
      'askInfo',
      'Which day did you return to work?'
    )
  })

  it('sends nothing when the question is cancelled', async () => {
    const user = userEvent.setup()
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="refund"
        refundLabel={null}
        canAskForInfo
        askText="Why?"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Ask patient for more info' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(resolveIssue).not.toHaveBeenCalled()
  })

  it('starts fresh, with no editor, text or error, when the page shows another request', async () => {
    const user = userEvent.setup()
    resolveIssue.mockResolvedValue({ ok: false, error: 'Something failed' })
    const { rerender } = render(<ChangeRequestCallout request={request('first')} note={null} />)

    await user.click(screen.getByRole('button', { name: 'Ask patient for more info' }))
    await user.type(screen.getByRole('textbox'), ' Extra.')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))
    expect(screen.getByRole('alert').textContent).toBe('Something failed')

    rerender(<ChangeRequestCallout request={request('second')} note={null} />)

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Change dates and send new note' })).not.toBeNull()
  })

  it('stays on the decided request and says the email failed, instead of moving on', async () => {
    const user = userEvent.setup()
    resolveIssue.mockResolvedValue({
      ok: true,
      warning: 'Decision saved, but the email to the patient was not sent: Gmail refused it.',
    })
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="dates"
        refundLabel={null}
        canAskForInfo
        askText="Why?"
        nextHref="/admin/changes/review?id=req_2"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Deny and email patient' }))

    expect(screen.getByRole('status').textContent).toContain('Gmail refused it.')
    expect(screen.queryByRole('button', { name: 'Deny and email patient' })).toBeNull()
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
        refundLabel={null}
        canAskForInfo
        askText="Why?"
        nextHref="/admin/changes/review?id=req_2"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Deny and email patient' }))

    expect(router.push).toHaveBeenCalledExactlyOnceWith('/admin/changes/review?id=req_2')
  })

  it('says a refund that started without a known outcome is not a finished refund', () => {
    render(
      <ChangeRequestCallout
        request={request('refund', { kind: 'REFUND', submissionId: 'sub_1', proposed: {} })}
        note={{
          id: 'abcd1234-0000',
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
