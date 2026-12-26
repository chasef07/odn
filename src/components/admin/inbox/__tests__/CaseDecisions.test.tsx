import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest, Submission, SupportCaseMessage } from '@/db/types'
import { CaseDecisions } from '../CaseDecisions'
import { DecisionNotices } from '../DecisionNotices'
import { message, ORDER, outcomeWith, PANEL, request } from './fixtures'

const actions = vi.hoisted(() => ({
  resolveIssue: vi.fn(),
  updateChart: vi.fn(),
  chooseOrder: vi.fn(),
  findOrders: vi.fn(),
}))
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/app/admin/changes/actions', () => actions)

const LATER = new Date('2026-12-01T16:00:00.000Z')

const SEEN = {
  orderId: ORDER.id,
  orderUpdatedAt: '2026-12-01T15:00:00.000Z',
  lastInboundId: 'm1',
}

beforeEach(() => {
  vi.resetAllMocks()
  for (const action of [actions.resolveIssue, actions.updateChart, actions.chooseOrder]) {
    action.mockResolvedValue({ ok: true, warning: null })
  }
})

function screenOf(
  requests: ChangeRequest[],
  {
    orders = [ORDER],
    messages = [message('m1')],
    panel = PANEL,
    refunds = [],
  }: {
    orders?: Submission[]
    messages?: SupportCaseMessage[]
    panel?: typeof PANEL
    refunds?: ChangeRequest[]
  } = {}
) {
  return (
    <DecisionNotices>
      <CaseDecisions
        requests={requests}
        orders={new Map(orders.map((order) => [order.id, order]))}
        messages={messages}
        panel={panel}
        refunds={refunds}
        nextHref={(found) => `/next?after=${found.id}`}
      />
    </DecisionNotices>
  )
}

const on = (id: string, change: Partial<ChangeRequest> = {}) =>
  request(id, { submissionId: ORDER.id, ...change })

const card = (name: string) => within(screen.getByRole('article', { name }))

describe('deciding a case beside its chart', () => {
  it('shows every open request on its own order and says what each choice settles', () => {
    const other = { ...ORDER, id: 'ffff9999-0000', patientFirstName: 'Sam' }
    render(
      screenOf(
        [
          on('dates', { proposed: { firstDay: '2026-12-01', lastDay: '2026-12-04' } }),
          on('answer', { kind: 'MAYBE_REPLY' }),
          on('look', { kind: 'REVIEW' }),
          request('refund', { kind: 'REFUND', submissionId: other.id }),
        ],
        { orders: [ORDER, other] }
      )
    )

    const first = within(screen.getByRole('region', { name: 'Order ABCD1234' }))
    const second = within(screen.getByRole('region', { name: 'Order FFFF9999' }))
    expect(first.getAllByRole('article')).toHaveLength(3)
    expect(first.getByRole('region', { name: 'Patient chart' }).textContent).toContain(
      'Pat Example'
    )
    expect(second.getAllByRole('article')).toHaveLength(1)
    expect(second.getByRole('region', { name: 'Patient chart' }).textContent).toContain(
      'Sam Example'
    )
    const approve = card('Date change request').getByRole('button', { name: 'Approve' })
    expect(approve.parentElement?.textContent).toContain('2 other requests on this case stay open.')
    const refund = card('Refund request').getByRole('button', { name: 'Refund' })
    expect(refund.parentElement?.textContent).toContain('3 other requests on this case stay open.')
  })

  it('sends the edited chart, with what was on screen, on Approve and moves on', async () => {
    const user = userEvent.setup()
    render(screenOf([on('diag', { kind: 'DIAGNOSIS', proposed: { diagnosis: 'Influenza' } })]))

    const diagnosis = screen.getByLabelText('Diagnosis')
    expect(diagnosis).toHaveValue('Influenza')
    expect(screen.getByText('Was Viral URI')).not.toBeNull()
    await user.clear(diagnosis)
    await user.type(diagnosis, 'Acute bronchitis')
    await user.click(screen.getByLabelText('Cough'))
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    expect(actions.resolveIssue).toHaveBeenCalledExactlyOnceWith('diag', 'approve', SEEN, '', {
      noteEdits: expect.objectContaining({
        firstDayOff: '2026-12-01',
        lastDayOff: '2026-12-02',
        diagnosis: 'Acute bronchitis',
        symptoms: ['Fever', 'Cough'],
        email: 'pat@example.com',
        patientDateOfBirth: '1990-05-15',
      }),
    })
    await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/next?after=diag'))
  })

  it('shows one Refund button per order when the patient asked for a refund', () => {
    const { rerender } = render(screenOf([on('dates')]))
    expect(screen.getAllByRole('button', { name: 'Refund' })).toHaveLength(1)

    rerender(screenOf([on('dates'), on('refund', { kind: 'REFUND' })]))
    expect(screen.getAllByRole('button', { name: 'Refund' })).toHaveLength(1)
  })

  it('sends the dates on screen when the chart changes while the refund question is open', async () => {
    const user = userEvent.setup()
    render(screenOf([on('dates')]))
    await user.click(screen.getByText('Add a message to the patient (optional)'))
    await user.type(screen.getByLabelText('Message with the approval'), 'You get your money back.')
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    expect(actions.resolveIssue).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Last day off'), { target: { value: '2026-12-30' } })
    await user.click(screen.getByRole('button', { name: 'Send without refunding' }))

    expect(actions.resolveIssue.mock.calls[0][4]).toMatchObject({
      noteEdits: { lastDayOff: '2026-12-30' },
    })
  })

  it('does not offer a message without a decision while a "Needs a look" item is open', async () => {
    const user = userEvent.setup()
    render(screenOf([on('dates'), on('look', { kind: 'REVIEW' })]))
    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    expect(screen.getByLabelText(/No answer needed/)).toHaveProperty('disabled', true)
  })

  it('sends an optional message with the approval', async () => {
    const user = userEvent.setup()
    render(screenOf([on('dates')]))

    await user.click(screen.getByText('Add a message to the patient (optional)'))
    await user.type(screen.getByLabelText('Message with the approval'), 'Feel better soon.')
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    expect(actions.resolveIssue.mock.calls[0].slice(0, 4)).toEqual([
      'dates',
      'approve',
      SEEN,
      'Feel better soon.',
    ])
  })

  it('lets an admin replace a symptom label the form no longer offers', async () => {
    const user = userEvent.setup()
    render(
      screenOf([on('diag', { kind: 'DIAGNOSIS' })], {
        orders: [{ ...ORDER, symptoms: ['Fever or chills'] }],
      })
    )

    expect(screen.getByLabelText('Fever or chills')).toBeChecked()
    await user.click(screen.getByLabelText('Fever or chills'))
    await user.click(screen.getByLabelText('Chills'))
    await user.click(screen.getByRole('button', { name: 'Approve' }))

    expect(actions.resolveIssue.mock.calls[0][4].noteEdits.symptoms).toEqual(['Chills'])
  })

  it('keeps what was typed when the same chart refreshes and drops it when the order changes', async () => {
    const user = userEvent.setup()
    const other = { ...ORDER, id: 'ffff9999-0000', approvalDiagnosis: 'Migraine' }
    const { rerender } = render(screenOf([on('dates')]))
    await user.clear(screen.getByLabelText('Diagnosis'))
    await user.type(screen.getByLabelText('Diagnosis'), 'Typed')

    rerender(
      screenOf([on('dates')], {
        orders: [{ ...ORDER, patientLastName: 'Corrected', updatedAt: LATER }],
      })
    )
    expect(screen.getByLabelText('Diagnosis')).toHaveValue('Typed')
    expect(screen.getByLabelText('Patient last name')).toHaveValue('Corrected')

    rerender(screenOf([on('dates', { submissionId: other.id })], { orders: [other] }))
    expect(screen.getByLabelText('Diagnosis')).toHaveValue('Migraine')
  })

  it('keeps typed chart edits when the first request on the order is decided', async () => {
    const user = userEvent.setup()
    const { rerender } = render(screenOf([on('form', { kind: 'FORM' }), on('dates')]))
    await user.clear(screen.getByLabelText('Diagnosis'))
    await user.type(screen.getByLabelText('Diagnosis'), 'Typed')

    rerender(screenOf([on('dates')]))

    expect(screen.getByLabelText('Diagnosis')).toHaveValue('Typed')
  })

  it('closes an open decline box when the order is switched', async () => {
    const user = userEvent.setup()
    const other = { ...ORDER, id: 'ffff9999-0000', status: 'MAYBE' } as Submission
    const { rerender } = render(screenOf([on('dates')]))
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    expect(screen.getByLabelText('Decline message to the patient')).not.toBeNull()

    rerender(screenOf([on('dates', { submissionId: other.id })], { orders: [other] }))

    expect(screen.queryByLabelText('Decline message to the patient')).toBeNull()
  })

  it('warns beside Approve when the patient asked for a refund of the order or on another case', () => {
    const here = on('refund', { kind: 'REFUND' })
    const elsewhere = request('elsewhere', { kind: 'REFUND', caseId: 'case_9' })
    const { rerender } = render(screenOf([on('dates'), here], { refunds: [here, elsewhere] }))

    const warnings = screen.getAllByText(/The patient asked for a refund of/)
    expect(warnings).toHaveLength(2)
    expect(warnings[0].textContent).toContain('a refund of this order.')
    expect(warnings[1].textContent).toContain('an order that is not linked yet.')
    expect(screen.getByRole('link', { name: 'See that request' })).toHaveAttribute(
      'href',
      '/admin/changes/review?id=elsewhere'
    )

    const approve = screen.getByRole('button', { name: 'Approve' })
    expect(approve.parentElement?.textContent).toContain('The patient also asked for a refund.')

    rerender(screenOf([here], { refunds: [here] }))
    expect(screen.queryByText(/The patient asked for a refund of/)).toBeNull()
    expect(screen.queryByText(/The patient also asked for a refund/)).toBeNull()
  })

  it('never promises a refund or an email on a Manual order', async () => {
    const user = userEvent.setup()
    render(screenOf([on('dates')], { orders: [{ ...ORDER, status: 'MANUAL' } as Submission] }))

    const explained = (name: string) =>
      screen.getByRole('button', { name }).parentElement?.textContent
    expect(explained('Approve')).toContain('Sends no note and no email.')
    expect(explained('Deny')).toContain('No refund and no email.')
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    expect(screen.getByRole('dialog').textContent).not.toContain('Refund Submission')
  })

  it('offers to finish a refund Stripe did not confirm, and never to deny it', async () => {
    const user = userEvent.setup()
    const orders = [
      { ...ORDER, status: 'DENIED', stripeRefundId: `pending_${ORDER.id}` } as Submission,
    ]
    const { rerender } = render(screenOf([on('refund', { kind: 'REFUND' })], { orders }))
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()

    rerender(screenOf([on('dates'), on('refund', { kind: 'REFUND' })], { orders }))
    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Finish refund' })).toHaveLength(1)

    rerender(screenOf([on('dates')], { orders }))
    await user.click(screen.getByRole('button', { name: 'Finish refund' }))
    await user.click(screen.getByRole('button', { name: 'Yes, finish refund' }))

    expect(actions.resolveIssue.mock.calls[0].slice(0, 2)).toEqual(['dates', 'refund'])
  })

  it('lets a refund request on an already refunded order be answered', async () => {
    const user = userEvent.setup()
    render(
      screenOf([on('refund', { kind: 'REFUND' })], {
        orders: [{ ...ORDER, status: 'DENIED', stripeRefundId: 're_1' } as Submission],
      })
    )

    expect(screen.queryByRole('button', { name: 'Deny' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Tell patient' }))
    await user.click(screen.getByRole('button', { name: 'Yes, send it' }))

    expect(actions.resolveIssue.mock.calls[0].slice(0, 2)).toEqual(['refund', 'approve'])
    await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/next?after=refund'))
  })

  it('starts a different request fresh, and keeps saying why the last one was refused', async () => {
    const user = userEvent.setup()
    actions.resolveIssue.mockResolvedValue({ ok: false, error: 'Something failed' })
    const { rerender } = render(screenOf([on('first')]))
    await user.click(screen.getByRole('button', { name: 'Maybe' }))
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Something failed')

    rerender(screenOf([on('second')]))

    expect(screen.queryByRole('textbox', { name: 'Message to the patient' })).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Something failed')

    actions.resolveIssue.mockResolvedValue({ ok: true, warning: null })
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/next?after=second'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('edits the chart on a request that changes no note, and saves without sending', async () => {
    const user = userEvent.setup()
    render(screenOf([on('look', { kind: 'REVIEW' })]))

    await user.click(screen.getByText('Edit chart'))
    await user.clear(screen.getByLabelText('Email'))
    await user.type(screen.getByLabelText('Email'), 'pat.new@example.com')
    await user.click(screen.getByRole('button', { name: 'Save chart only' }))

    expect(actions.updateChart).toHaveBeenCalledExactlyOnceWith(
      'look',
      SEEN,
      expect.objectContaining({ email: 'pat.new@example.com' }),
      false
    )
    expect((await screen.findByRole('status')).textContent).toBe(
      'Chart saved. Nothing was sent to the patient.'
    )
    expect(router.push).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Save and send updated note' }))
    expect(actions.updateChart).toHaveBeenLastCalledWith('look', SEEN, expect.anything(), true)
    await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/next?after=look'))
    expect(screen.getByRole('status').textContent).toContain('Note sent to the patient.')
  })

  it('keeps a failed note email in view and does not move on', async () => {
    const user = userEvent.setup()
    actions.updateChart.mockResolvedValue({ ok: true, warning: 'The email failed.' })
    render(screenOf([on('look', { kind: 'REVIEW' })]))

    await user.click(screen.getByText('Edit chart'))
    await user.click(screen.getByRole('button', { name: 'Save and send updated note' }))

    expect((await screen.findByRole('alert')).textContent).toContain('The email failed.')
    expect(router.push).not.toHaveBeenCalled()
  })

  it.each([{ status: 'DENIED' }, { status: 'MANUAL' }, { stripeRefundId: 're_1' }] as const)(
    'offers no note to send when the order is %o',
    (change) => {
      render(
        screenOf([on('look', { kind: 'REVIEW' })], {
          orders: [{ ...ORDER, ...change } as Submission],
        })
      )

      expect(screen.queryByRole('button', { name: /send/, hidden: true })).toBeNull()
      expect(screen.getByRole('button', { name: 'Save chart only', hidden: true })).not.toBeNull()
    }
  )

  it("compares the patient's latest dates with the days allowed on a Maybe answer", () => {
    render(
      screenOf([on('answer', { kind: 'MAYBE_REPLY' })], {
        orders: [
          {
            ...ORDER,
            status: 'MAYBE',
            maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
            maybeApprovedDays: 3,
            maybeEmailSentAt: ORDER.createdAt,
          },
        ],
        messages: [
          message('m1', { sentAt: LATER }),
          message('m2', {
            sentAt: LATER,
            direction: 'OUTBOUND',
            outcome: outcomeWith({ firstDay: '2026-12-01', lastDay: '2026-12-05' }),
          }),
        ],
      })
    )

    const facts = screen.getByRole('region', { name: 'Dates in the answer' })
    expect(facts.textContent).toContain("Patient's latest datesDec 1-5, 2026 (5 days off)")
    expect(facts.textContent).toContain('On the chart nowDec 1-2, 2026 (2 days off)')
    expect(facts.textContent).toContain('You allowedup to 3 days off')
    expect(within(facts).getByRole('alert').textContent).toBe(
      'The patient asks for 2 days more than you allowed.'
    )
    expect(screen.getByLabelText('Last day off')).toHaveValue('2026-12-05')
  })

  it('warns before a refund when the patient wrote after asking', async () => {
    const user = userEvent.setup()
    render(
      screenOf([on('refund', { kind: 'REFUND' })], {
        messages: [message('m0'), message('m1', { sentAt: LATER })],
      })
    )

    expect(screen.getByRole('alert').textContent).toContain('The patient wrote 1 more time')
    await user.click(screen.getByRole('button', { name: 'Refund' }))
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain(
      'The patient wrote 1 more time'
    )
    expect(actions.resolveIssue).not.toHaveBeenCalled()
  })

  it("links one of the patient's orders to an unlinked request", async () => {
    const user = userEvent.setup()
    render(
      screenOf([request('refund', { kind: 'REFUND' }), request('look', { kind: 'REVIEW' })], {
        orders: [],
        panel: { ...PANEL, orders: [{ ...ORDER, smsPhoneE164: null }] },
      })
    )

    expect(screen.queryByRole('region', { name: 'Patient chart' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Use this order' }))

    expect(actions.chooseOrder).toHaveBeenCalledExactlyOnceWith(['refund', 'look'], {
      from: null,
      to: ORDER.id,
    })
    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
  })

  it('finds an order under another email and says so', async () => {
    const user = userEvent.setup()
    actions.findOrders.mockResolvedValue({
      orders: [{ ...ORDER, email: 'other@example.com' }],
      total: 7,
    })
    render(screenOf([request('look', { kind: 'REVIEW' })], { orders: [] }))

    await user.type(screen.getByLabelText('Find another order'), 'Pat Example')
    await user.click(screen.getByRole('button', { name: 'Find' }))

    const found = await screen.findByText('Other email: other@example.com')
    expect(found).not.toBeNull()
    expect(screen.getByText(/Newest 1 of 7/)).not.toBeNull()
    expect(actions.findOrders).toHaveBeenCalledExactlyOnceWith('Pat Example')
  })

  it('says when the order was guessed or is under another email', () => {
    render(
      screenOf([on('look', { kind: 'REVIEW', proposed: { orderGuess: true } })], {
        orders: [{ ...ORDER, email: 'other@example.com' }],
      })
    )

    const alerts = screen.getAllByRole('alert').map((alert) => alert.textContent)
    expect(alerts).toEqual([
      'The agent guessed this order. Check it is the right one.',
      'This order is under other@example.com, not the email that wrote in.',
    ])
  })
})
