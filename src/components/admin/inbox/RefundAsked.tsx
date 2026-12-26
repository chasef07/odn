import Link from 'next/link'
import type { ChangeRequest } from '@/db/types'

function whichOrder(refund: ChangeRequest, orderId: string): string {
  if (refund.submissionId === orderId) return 'this order'
  return refund.submissionId ? 'another order' : 'an order that is not linked yet'
}

export function refundsAsked(
  refunds: ChangeRequest[],
  orderId: string,
  caseId: string
): ChangeRequest[] {
  return refunds.filter((refund) => refund.submissionId === orderId || refund.caseId !== caseId)
}

export function RefundAsked({
  refunds,
  orderId,
  caseId,
}: {
  refunds: ChangeRequest[]
  orderId: string
  caseId: string
}) {
  return refunds.map((refund) => (
    <p
      key={refund.id}
      role="alert"
      className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm font-medium"
    >
      The patient asked for a refund of {whichOrder(refund, orderId)}. Approving leaves that refund
      open.
      {refund.caseId !== caseId && (
        <>
          {' '}
          <Link href={`/admin/changes/review?id=${refund.id}`} className="underline">
            See that request
          </Link>
        </>
      )}
    </p>
  ))
}
