import { SubmissionStatus, type Submission } from '@/db/types'
import { getMaybeReasonLabel, maybeReasonRequiresApprovedDays } from '@/lib/maybe-reasons'

export type MaybeReview = Pick<Submission, 'status'> &
  Partial<Pick<Submission, 'maybeReason' | 'maybeInternalNote' | 'maybeApprovedDays'>>

export function MaybeReasonNote({ order }: { order: MaybeReview }) {
  if (order.status !== SubmissionStatus.MAYBE || !order.maybeReason) return null
  const days = maybeReasonRequiresApprovedDays(order.maybeReason) ? order.maybeApprovedDays : null

  return (
    <section
      aria-label="Maybe reason"
      className="my-3 rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm"
    >
      <p>
        <span className="font-medium">Marked Maybe because:</span>{' '}
        {getMaybeReasonLabel(order.maybeReason)}
        {days ? ` · can approve ${days} ${days === 1 ? 'day' : 'days'}` : ''}
      </p>
      {order.maybeInternalNote && (
        <p className="mt-1 whitespace-pre-wrap">
          <span className="font-medium">Internal note:</span> {order.maybeInternalNote}
        </p>
      )}
    </section>
  )
}
