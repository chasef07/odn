import Link from 'next/link'
import { StatusBadge } from '@/components/admin/StatusBadge'
import { refundState, type RefundState } from '@/db/submission-lifecycle'
import type { Submission } from '@/db/types'
import { dateOnlyFromUtcDate, formatDateOnlyRange } from '@/lib/dates'

export type OrderSummary = Pick<
  Submission,
  | 'id'
  | 'patientFirstName'
  | 'patientLastName'
  | 'status'
  | 'firstDayOff'
  | 'lastDayOff'
  | 'stripeRefundId'
>

const REFUND_NOTES: Record<RefundState, string | null> = {
  none: null,
  reserved: 'refund started, outcome unknown',
  refunded: 'already refunded',
}

export function OrderLine({ order, identify }: { order: OrderSummary; identify: boolean }) {
  return (
    <section aria-label="Order" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-lg font-semibold">
        {order.patientFirstName} {order.patientLastName}
      </span>
      <StatusBadge status={order.status} size="sm" />
      {identify && (
        <>
          <Link href={`/admin/search/${order.id}`} className="font-mono text-xs underline">
            #{order.id.slice(0, 8).toUpperCase()}
          </Link>
          <span className="text-muted-foreground">
            off{' '}
            {formatDateOnlyRange(
              dateOnlyFromUtcDate(order.firstDayOff),
              dateOnlyFromUtcDate(order.lastDayOff)
            )}
          </span>
        </>
      )}
      <span className="text-muted-foreground">
        {REFUND_NOTES[refundState(order.stripeRefundId)]}
      </span>
    </section>
  )
}
