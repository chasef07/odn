import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { SupportIssueButtons as Buttons } from '../SupportIssueButtons'
import { ORDER, request } from '../inbox/__tests__/fixtures'
import { ChangeRequestCallout } from '../inbox/ChangeRequestCallout'
import { DecisionNotices } from '../inbox/DecisionNotices'
import { SubmissionStatus, type ChangeRequest, type Submission } from '@/db/types'

const resolveIssue = vi.hoisted(() => vi.fn())
const tellPatient = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue, tellPatient }))

beforeEach(() => {
  resolveIssue.mockReset()
  resolveIssue.mockResolvedValue({ ok: true, warning: null })
  router.refresh.mockReset()
  router.push.mockReset()
})

const SEEN = { orderId: null, orderUpdatedAt: null, lastInboundId: 'm1' }

function SupportIssueButtons(props: Omit<ComponentProps<typeof Buttons>, 'seen'>) {
  return (
    <DecisionNotices>
      <Buttons seen={SEEN} {...props} />
    </DecisionNotices>
  )
}

function Callout({ request, note }: { request: ChangeRequest; note: Submission | null }) {
  return (
    <DecisionNotices>
      <ChangeRequestCallout
        request={request}
        note={note}
        seen={SEEN}
        sameOrder={[]}
        elsewhere={0}
        wroteSince={0}
        nextHref={null}
      />
    </DecisionNotices>
  )
}

describe('SupportIssueButtons', () => {
  it('offers a confirmed refund on any issue while its order is Maybe or approved with a refundable payment, with the reason prefilled', async () => {
    const user = userEvent.setup()
    const order = { ...ORDER, status: SubmissionStatus.MAYBE }
    const callout = (kind: ChangeRequest['kind'], change: Partial<Submission> = {}) => (
      <Callout
        request={request('req_1', { kind, proposed: { orderGuess: true } })}
        note={{ ...order, ...change }}
      />
    )
    const button = () => screen.queryByRole('button', { name: 'Refund' })
    const { rerender } = render(callout('REVIEW', { status: SubmissionStatus.PENDING_REVIEW }))
    expect(button()).toBeNull()
    for (const change of [
      { paymentAmount: null },
      { stripeRefundId: 'pending_sub_1' },
      { stripeRefundId: 're_1' },
    ]) {
      rerender(callout('REVIEW', change))
      expect(button()).toBeNull()
    }
    rerender(callout('REVIEW', { status: SubmissionStatus.APPROVED }))
    expect(button()).not.toBeNull()
    rerender(callout('MAYBE_REPLY'))
    expect(button()).not.toBeNull()

    rerender(callout('REVIEW'))
    await user.click(button()!)
    expect(resolveIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('guessed which order')
    await user.click(screen.getByRole('button', { name: 'Yes, refund' }))
    expect(resolveIssue).toHaveBeenCalledExactlyOnceWith('req_1', 'refund', SEEN, '', {
      denial: { reason: 'Refund (Customer)', note: null },
    })
  })

  it.each([
    ['not_accepted', 'Refund (Denial)'],
    ['duplicate_charge', 'Duplicate'],
    ['no_longer_needed', 'Refund (Customer)'],
  ])('prefills the refund reason from what the patient said: %s', async (said, reason) => {
    const user = userEvent.setup()
    render(
      <Callout
        request={request('req_1', { kind: 'REFUND', proposed: { reason: said } })}
        note={ORDER}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Refund' }))
    await user.click(screen.getByRole('button', { name: 'Yes, refund' }))

    expect(resolveIssue.mock.calls[0][4]).toEqual({ denial: { reason, note: null } })
  })

  it('asks before sending a message that promises a refund nobody made', async () => {
    const user = userEvent.setup()
    render(<Callout request={request('req_1', { kind: 'REVIEW' })} note={ORDER} />)
    await user.click(screen.getByRole('button', { name: 'Answer the patient' }))
    const box = screen.getByLabelText('Your answer to the patient')
    await user.type(box, 'We have refunded you.')
    await user.click(screen.getByRole('button', { name: 'Send answer to patient' }))

    expect(resolveIssue).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('no refund is recorded')
    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(screen.getByLabelText('Your answer to the patient')).toHaveValue('We have refunded you.')

    await user.click(screen.getByRole('button', { name: 'Send answer to patient' }))
    await user.click(screen.getByRole('button', { name: 'Send without refunding' }))
    expect(resolveIssue).toHaveBeenCalledOnce()
  })

  it('tells the patient something without deciding the request', async () => {
    const user = userEvent.setup()
    tellPatient.mockResolvedValue({ ok: true, warning: null })
    render(
      <Callout
        request={request('req_1', { kind: 'MAYBE_REPLY' })}
        note={{ ...ORDER, status: 'MAYBE' }}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    await user.click(screen.getByLabelText(/No answer needed/))
    const box = screen.getByLabelText('Message to the patient')
    await user.clear(box)
    await user.type(box, 'I will look at this tonight.')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))

    expect(tellPatient).toHaveBeenCalledExactlyOnceWith(
      'req_1',
      SEEN,
      'I will look at this tonight.'
    )
    expect(resolveIssue).not.toHaveBeenCalled()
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
      SEEN,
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

    expect((await screen.findByRole('alert')).textContent).toContain('Gmail refused it.')
    expect(router.push).not.toHaveBeenCalled()
    expect(screen.getByRole('link', { name: 'Continue' }).getAttribute('href')).toBe(
      '/admin/changes/review?id=req_2'
    )
  })

  it('says it is unknown what happened when the server does not answer, and asks for a check', async () => {
    const user = userEvent.setup()
    resolveIssue.mockRejectedValue(new Error('network'))
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="handOff"
        canRefund={false}
        canAskForInfo={false}
        askText=""
        nextHref="/next"
      />
    )

    await user.click(screen.getByRole('button', { name: 'Mark as handled' }))

    expect((await screen.findByRole('alert')).textContent).toContain('The server did not answer')
    expect(router.push).not.toHaveBeenCalled()
  })

  it('decides once on a double click', async () => {
    const user = userEvent.setup()
    let answer = (_: unknown) => {}
    resolveIssue.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    render(
      <SupportIssueButtons
        requestId="req_1"
        kind="handOff"
        canRefund={false}
        canAskForInfo={false}
        askText=""
      />
    )

    await user.dblClick(screen.getByRole('button', { name: 'Mark as handled' }))

    expect(resolveIssue).toHaveBeenCalledTimes(1)
    answer({ ok: true, warning: null })
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))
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

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledExactlyOnceWith('/admin/changes/review?id=req_2')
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
    expect(resolveIssue).toHaveBeenCalledWith(
      'req_1',
      'approve',
      SEEN,
      'We resent your note.',
      undefined
    )

    await user.click(await screen.findByRole('button', { name: 'Mark as handled' }))
    expect(resolveIssue).toHaveBeenLastCalledWith('req_1', 'handled', SEEN, '', undefined)
  })

  it('offers no second refund while one has started without a known outcome', () => {
    render(
      <Callout
        request={request('refund', { kind: 'REFUND', submissionId: ORDER.id })}
        note={{ ...ORDER, status: 'DENIED', stripeRefundId: 'pending_abcd1234-0000' }}
      />
    )

    expect(screen.queryByRole('button', { name: 'Refund' })).toBeNull()
    expect(screen.getByText(/No refundable payment is linked/)).not.toBeNull()
  })
})
