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
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue }))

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

function Callout({
  request,
  note,
  canMarkHandled,
}: {
  request: ChangeRequest
  note: Submission | null
  canMarkHandled?: boolean
}) {
  return (
    <DecisionNotices>
      <ChangeRequestCallout
        request={request}
        note={note}
        seen={SEEN}
        sameOrder={[]}
        elsewhere={0}
        nextHref={null}
        canMarkHandled={canMarkHandled}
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

  it.each([
    [SubmissionStatus.APPROVED, true],
    [SubmissionStatus.MAYBE, false],
  ])(
    'mentions a note in a refund decision only when the order had one: %s',
    async (status, had) => {
      const user = userEvent.setup()
      render(
        <Callout
          request={request('req_1', { kind: 'REFUND' })}
          note={{ ...ORDER, status, approvalEmailSentAt: null }}
        />
      )
      const hints = screen.getAllByRole('listitem').map((row) => row.textContent)

      expect(hints[0]).toContain(
        had
          ? 'Refunds the payment through Stripe, voids the note, and sends the patient one email'
          : 'Refunds the payment through Stripe and sends the patient one email'
      )
      expect(hints[1]).toContain(
        had ? 'No refund. Keeps the note valid. Opens an editable' : 'No refund. Opens an editable'
      )
      await user.click(screen.getByRole('button', { name: 'Refund' }))
      expect(screen.getByRole('dialog').textContent?.includes('voids the note')).toBe(had)
    }
  )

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
        canMarkHandled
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
        canMarkHandled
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

  it('offers Mark as handled only on a hand-off on the case page', () => {
    const button = () => screen.queryByRole('button', { name: 'Mark as handled' })
    const { rerender } = render(<Callout request={request('r', { kind: 'REVIEW' })} note={null} />)
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.queryByText(/Mark as handled/)).toBeNull()

    for (const kind of ['REFUND', 'DATES', 'MAYBE_REPLY', 'FORM', 'REVIEW'] as const) {
      rerender(<Callout request={request('r', { kind })} note={ORDER} canMarkHandled />)
      expect(button() !== null).toBe(kind === 'REVIEW')
    }
  })
})
