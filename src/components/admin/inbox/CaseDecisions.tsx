import type { ReactNode } from 'react'
import type { SeenOnScreen } from '@/app/admin/changes/actions'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { ChartEditsProvider } from '@/components/admin/inbox/ChartEdits'
import { ChartForm } from '@/components/admin/inbox/ChartForm'
import { MaybeFacts } from '@/components/admin/inbox/MaybeFacts'
import { MaybeReasonNote } from '@/components/admin/inbox/MaybeReasonNote'
import { OrderLine } from '@/components/admin/inbox/OrderLine'
import { OrderPicker } from '@/components/admin/inbox/OrderPicker'
import { PatientChartSection } from '@/components/admin/inbox/PatientChartSection'
import type { PatientPanel } from '@/db/patient-panel'
import {
  SubmissionStatus,
  type ChangeRequest,
  type Submission,
  type SupportCaseMessage,
} from '@/db/types'
import { dateOnlyFromUtcDate } from '@/lib/dates'
import { isNoteIssue } from '@/lib/email-agent/decisions'
import { guessedOrder } from '@/lib/email-agent/inbox'
import { requestedChart, savedChart } from './chart-edits'
import { latestPatientDates } from './patient-dates'

type OrderGroup = { orderId: string | null; requests: ChangeRequest[] }

function byOrder(requests: ChangeRequest[]): OrderGroup[] {
  const groups = new Map<string | null, ChangeRequest[]>()
  for (const request of requests) {
    groups.set(request.submissionId, [...(groups.get(request.submissionId) ?? []), request])
  }
  return [...groups].map(([orderId, grouped]) => ({ orderId, requests: grouped }))
}

function takesNote(order: Submission): boolean {
  return order.stripeRefundId === null && order.status !== SubmissionStatus.DENIED
}

function sendExplains(order: Submission): string | null {
  if (!takesNote(order)) return null
  switch (order.status) {
    case SubmissionStatus.APPROVED:
      return 'Sends the updated note in the normal note email. The request above stays open until you decide it.'
    case SubmissionStatus.PENDING_REVIEW:
    case SubmissionStatus.MAYBE:
      return 'Approves the order and sends the normal note email. The request above stays open until you decide it.'
    default:
      return null
  }
}

export function CaseDecisions({
  requests,
  orders,
  messages,
  panel,
  nextHref,
  canMarkHandled = false,
  actionsFor,
}: {
  requests: ChangeRequest[]
  orders: Map<string, Submission>
  messages: SupportCaseMessage[]
  panel: PatientPanel
  nextHref: (request: ChangeRequest) => string | null
  canMarkHandled?: boolean
  actionsFor?: (request: ChangeRequest) => ReactNode
}) {
  return (
    <div className="flex flex-col gap-6">
      {byOrder(requests).map((group) => (
        <OrderDecisions
          key={group.orderId ?? 'unlinked'}
          group={group}
          order={group.orderId ? (orders.get(group.orderId) ?? null) : null}
          elsewhere={requests.length - group.requests.length}
          messages={messages}
          panel={panel}
          nextHref={nextHref}
          canMarkHandled={canMarkHandled}
          actionsFor={actionsFor}
        />
      ))}
    </div>
  )
}

function OrderDecisions({
  group: { orderId, requests },
  order,
  elsewhere,
  messages,
  panel,
  nextHref,
  canMarkHandled = false,
  actionsFor,
}: {
  group: OrderGroup
  order: Submission | null
  elsewhere: number
  messages: SupportCaseMessage[]
  panel: PatientPanel
  nextHref: (request: ChangeRequest) => string | null
  canMarkHandled?: boolean
  actionsFor?: (request: ChangeRequest) => ReactNode
}) {
  const [first] = requests
  const seen: SeenOnScreen = {
    orderId,
    orderUpdatedAt: order?.updatedAt.toISOString() ?? null,
    lastInboundId: messages.findLast((message) => message.direction === 'INBOUND')?.id ?? null,
  }
  const chartDates = order && {
    firstDay: dateOnlyFromUtcDate(order.firstDayOff),
    lastDay: dateOnlyFromUtcDate(order.lastDayOff),
  }
  const answered =
    order && chartDates ? latestPatientDates(messages, chartDates, order.maybeEmailSentAt) : null
  const withForm =
    order && takesNote(order) ? requests.find((request) => isNoteIssue(request.kind)) : undefined
  const send = order && !withForm ? sendExplains(order) : null
  const guessed = requests.some((request) => guessedOrder(request.proposed))
  const otherEmail = order !== null && order.email.toLowerCase() !== panel.email.toLowerCase()

  const cards = requests.map((request) => (
    <ChangeRequestCallout
      key={request.id}
      request={request}
      note={order}
      seen={seen}
      sameOrder={requests.filter((other) => other !== request).map((other) => other.kind)}
      elsewhere={elsewhere}
      nextHref={nextHref(request)}
      canMarkHandled={canMarkHandled}
      actions={actionsFor?.(request)}
      form={request === withForm ? <ChartForm requestId={request.id} seen={seen} /> : null}
    >
      {order && chartDates && request.kind === 'MAYBE_REPLY' && (
        <MaybeFacts order={order} chartDates={chartDates} answered={answered} />
      )}
      {withForm && isNoteIssue(request.kind) && request !== withForm && (
        <p className="text-muted-foreground my-2 text-sm">
          Approve uses the chart edits in the request above.
        </p>
      )}
    </ChangeRequestCallout>
  ))

  return (
    <section
      aria-label={order ? `Order ${order.id.slice(0, 8).toUpperCase()}` : 'No order linked'}
      className="flex min-w-0 flex-col gap-3"
    >
      {order ? (
        <OrderLine order={order} issueId={first.id} />
      ) : (
        <p className="text-lg font-semibold">No order linked</p>
      )}
      {order && guessed && (
        <p role="alert" className="text-sm font-medium text-amber-800">
          The agent guessed this order. Check it is the right one.
        </p>
      )}
      {otherEmail && (
        <p role="alert" className="text-sm font-medium break-words text-amber-800">
          This order is under {order.email}, not the email that wrote in.
        </p>
      )}
      {!order && (
        <div className="flex flex-col gap-3 rounded-md border bg-white p-3">
          <p className="text-sm">Choose the order this is about</p>
          <OrderPicker
            requestIds={requests.map((request) => request.id)}
            from={orderId}
            patientEmail={panel.email}
            orders={[...panel.orders, ...panel.possibleMatch.orders]}
          />
        </div>
      )}
      {order ? (
        <ChartEditsProvider
          order={order}
          saved={savedChart(order)}
          requested={requestedChart(savedChart(order), requests, answered)}
        >
          <MaybeReasonNote order={order} />
          {cards}
          <PatientChartSection submission={order} issueId={first.id}>
            {send && <ChartForm requestId={first.id} seen={seen} sendExplains={send} />}
            {!withForm && !send && (
              <p className="text-muted-foreground mt-3 border-t pt-3 text-sm">
                No note can be sent on this order from here. To change the chart, open the full
                patient chart.
              </p>
            )}
          </PatientChartSection>
        </ChartEditsProvider>
      ) : (
        cards
      )}
    </section>
  )
}
