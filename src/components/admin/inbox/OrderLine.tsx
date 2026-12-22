import { StatusBadge } from '@/components/admin/StatusBadge'
import { refundState, type RefundState } from '@/db/submission-lifecycle'
import type { Submission } from '@/db/types'

export type OrderSummary = Pick<
  Submission,
  'patientFirstName' | 'patientLastName' | 'status' | 'stripeRefundId'
>

const REFUND_NOTES: Record<RefundState, string | null> = {
  none: null,
  reserved: 'refund started, outcome unknown',
  refunded: 'already refunded',
}

export function OrderLine({ order }: { order: OrderSummary }) {
  return (
    <section aria-label="Order" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-lg font-semibold">
        {order.patientFirstName} {order.patientLastName}
      </span>
      <StatusBadge status={order.status} size="sm" />
      <span className="text-muted-foreground">
        {REFUND_NOTES[refundState(order.stripeRefundId)]}
      </span>
    </section>
  )
}
