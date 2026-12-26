import type { MaybeReview } from '@/components/admin/inbox/MaybeReasonNote'
import { formatDateOnlyRange, inclusiveDayCount } from '@/lib/dates'
import { daysOff } from '@/lib/email-agent/decisions'
import { maybeReasonRequiresApprovedDays } from '@/lib/maybe-reasons'
import type { PatientDates } from './patient-dates'

export function MaybeFacts({
  order,
  chartDates,
  answered,
}: {
  order: MaybeReview
  chartDates: PatientDates
  answered: PatientDates | null
}) {
  const allowed =
    order.maybeReason && maybeReasonRequiresApprovedDays(order.maybeReason)
      ? (order.maybeApprovedDays ?? null)
      : null
  const asked = answered && inclusiveDayCount(answered.firstDay, answered.lastDay)
  const over = asked !== null && allowed !== null ? asked - allowed : 0
  const show = ({ firstDay, lastDay }: PatientDates) =>
    `${formatDateOnlyRange(firstDay, lastDay)} (${daysOff(inclusiveDayCount(firstDay, lastDay))})`

  return (
    <section aria-label="Dates in the answer" className="my-3 text-sm">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">Patient&apos;s latest dates</dt>
        <dd className="font-medium">
          {answered ? show(answered) : 'No dates found in the answer. Read the thread.'}
        </dd>
        <dt className="text-muted-foreground">On the chart now</dt>
        <dd>{show(chartDates)}</dd>
        <dt className="text-muted-foreground">You allowed</dt>
        <dd>{allowed ? `up to ${daysOff(allowed)}` : 'no day limit set'}</dd>
      </dl>
      {over > 0 && (
        <p role="alert" className="mt-2 font-medium text-amber-800">
          The patient asks for {over} {over === 1 ? 'day' : 'days'} more than you allowed.
        </p>
      )}
    </section>
  )
}
