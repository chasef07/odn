import { StatusBadge } from '@/components/admin/StatusBadge'
import { refundState, type RefundState } from '@/db/submission-lifecycle'
import type { Submission } from '@/db/types'
import { formatDollars } from '@/lib/email-agent/decisions'

export type OrderSummary = Pick<
  Submission,
  'patientFirstName' | 'patientLastName' | 'status' | 'paymentAmount' | 'stripeRefundId'
>

const REFUND_NOTES: Record<RefundState, string | null> = {
  none: null,
  reserved: 'refund started, outcome unknown',
  refunded: 'already refunded',
}

export function OrderLine({ order }: { order: OrderSummary }) {
  const facts = [
    order.paymentAmount && `paid ${formatDollars(order.paymentAmount)}`,
    REFUND_NOTES[refundState(order.stripeRefundId)],
  ].filter(Boolean)
  return (
    <section aria-label="Order" className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-lg font-semibold">
        {order.patientFirstName} {order.patientLastName}
      </span>
      <StatusBadge status={order.status} size="sm" />
      <span className="text-muted-foreground">{facts.join(' · ')}</span>
    </section>
  )
}
