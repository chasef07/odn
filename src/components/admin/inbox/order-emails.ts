import type { Submission } from '@/db/types'
import { formatDenialReason } from '@/lib/admin-utils'
import { getMaybeReasonLabel, maybeReasonRequiresApprovedDays } from '@/lib/maybe-reasons'

export type OrderEmail = { orderId: string; sentAt: Date; text: string }

export type EmailedOrder = Pick<
  Submission,
  | 'id'
  | 'maybeEmailSentAt'
  | 'maybeReason'
  | 'maybeApprovedDays'
  | 'approvalEmailSentAt'
  | 'denialEmailSentAt'
  | 'denialReason'
  | 'denialNote'
  | 'followUpEmailSentAt'
>

function maybeText(order: EmailedOrder): string {
  const days = maybeReasonRequiresApprovedDays(order.maybeReason) ? order.maybeApprovedDays : null
  if (days) return `Maybe email sent: offered up to ${days} ${days === 1 ? 'day' : 'days'}`
  return order.maybeReason
    ? `Maybe email sent: ${getMaybeReasonLabel(order.maybeReason)}`
    : 'Maybe email sent'
}

export function orderEmails(orders: EmailedOrder[]): OrderEmail[] {
  return orders.flatMap((order) => {
    const lines: [Date | null, string][] = [
      [order.maybeEmailSentAt, maybeText(order)],
      [order.approvalEmailSentAt, 'Note email sent (most recent)'],
      [
        order.denialEmailSentAt,
        order.denialReason
          ? `Denial email sent: ${formatDenialReason(order.denialReason, order.denialNote)}`
          : 'Denial email sent',
      ],
      [order.followUpEmailSentAt, 'Follow-up email sent'],
    ]
    return lines.flatMap(([sentAt, text]) => (sentAt ? [{ orderId: order.id, sentAt, text }] : []))
  })
}
