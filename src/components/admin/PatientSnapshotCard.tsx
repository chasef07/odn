import type { PatientSnapshot, SnapshotOrder } from '@/db/patient-snapshot'
import { dateOnlyFromUtcDate, formatDateOnlyRange, formatInstantET, instantOf } from '@/lib/dates'
import { getMaybeReasonLabel, maybeQuestionText } from '@/lib/maybe-reasons'

export function PatientSnapshotCard({ snapshot }: { snapshot: PatientSnapshot }) {
  return (
    <section
      aria-label={`Patient state for ${snapshot.email}`}
      className="rounded-xl border bg-slate-50 p-3 text-xs"
    >
      <p className="font-medium">Patient state · {snapshot.email}</p>
      {snapshot.orders.length === 0 ? (
        <p className="text-muted-foreground mt-1">No orders for this email address.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {snapshot.orders.map((order) => (
            <OrderLine key={order.id} order={order} />
          ))}
        </ul>
      )}
      {snapshot.openCases.map((supportCase) => (
        <div key={supportCase.id} className="mt-2 border-t pt-2">
          <p>
            Open case · {supportCase.status} · since{' '}
            {formatInstantET(instantOf(supportCase.createdAt))}
          </p>
          {supportCase.openRequests.map((request, index) => (
            <p key={index}>
              {request.status === 'NEEDS_INFO' ? 'Needs info' : 'Pending'} {request.kind} ·{' '}
              {request.summary} · since {formatInstantET(instantOf(request.createdAt))}
            </p>
          ))}
          {supportCase.lastReplies.map((reply, index) => (
            <p key={index} className="text-muted-foreground truncate">
              Replied {formatInstantET(instantOf(reply.sentAt))} · {reply.from} · {reply.subject}
            </p>
          ))}
        </div>
      ))}
    </section>
  )
}

function OrderLine({ order }: { order: SnapshotOrder }) {
  const sent = (label: string, at: Date | null) =>
    at && `${label} ${formatInstantET(instantOf(at))} to ${order.email}`
  const question = order.status === 'MAYBE' ? maybeQuestionText(order) : null
  const details = [
    sent('approval email', order.approvalEmailSentAt),
    sent('maybe email', order.maybeEmailSentAt),
    sent('denial email', order.denialEmailSentAt),
    order.refundedAt && `refunded ${formatInstantET(instantOf(order.refundedAt))}`,
  ].filter(Boolean)
  return (
    <li>
      <p>
        <strong>{orderStatus(order)}</strong> · {order.notePurpose} ·{' '}
        {formatDateOnlyRange(
          dateOnlyFromUtcDate(order.firstDayOff),
          dateOnlyFromUtcDate(order.lastDayOff)
        )}{' '}
        · ordered {formatInstantET(instantOf(order.createdAt))} · #{order.id.slice(0, 8)}
      </p>
      {order.status === 'MAYBE' && (
        <p>
          Maybe: {getMaybeReasonLabel(order.maybeReason)}
          {order.maybeApprovedDays !== null && ` · ${order.maybeApprovedDays} approved days`}
        </p>
      )}
      {question && <p className="text-muted-foreground whitespace-pre-wrap">{question}</p>}
      {order.denialReason && <p>Denied: {order.denialReason}</p>}
      {details.map((detail) => (
        <p key={detail} className="text-muted-foreground">
          {detail}
        </p>
      ))}
    </li>
  )
}

function orderStatus(order: SnapshotOrder): string {
  if (order.refundedAt) return 'Refunded'
  switch (order.status) {
    case 'PENDING_REVIEW':
      return 'In queue'
    case 'MANUAL':
      return 'Manual review'
    case 'MAYBE':
      return 'Maybe'
    case 'APPROVED':
      return 'Approved'
    case 'DENIED':
      return 'Denied'
  }
}
