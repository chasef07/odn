import type { ReactNode } from 'react'
import type { SeenOnScreen } from '@/app/admin/changes/actions'
import { SupportIssueButtons } from '@/components/admin/SupportIssueButtons'
import { refundState } from '@/db/submission-lifecycle'
import {
  SubmissionStatus,
  type ChangeRequest,
  type ChangeRequestKind,
  type Submission,
} from '@/db/types'
import { dateOnlyFromUtcDate, formatInstantET, instantOf } from '@/lib/dates'
import {
  askForInfo,
  defaultDeclineText,
  issueKind,
  type IssueKind,
} from '@/lib/email-agent/decisions'
import { guessedOrder, handOffLabel, requestChanges } from '@/lib/email-agent/inbox'
import { refundReasonLabel } from '@/lib/email-agent/labels'
import { refundReasonFor } from './refund-reason'
import { wroteSinceText } from './wrote-since'

const ISSUE_TITLES: Record<IssueKind, string> = {
  refund: 'Refund request',
  dates: 'Date change request',
  note: 'Note change request',
  question: 'Question for the doctor',
  handOff: 'Needs a look',
}

function isRefundable(order: Submission | null): boolean {
  return Boolean(order?.paymentAmount) && order?.stripeRefundId === null
}

function headline(request: ChangeRequest): string {
  if (request.kind !== 'REFUND') return request.summary
  const proposed =
    typeof request.proposed === 'object' &&
    request.proposed !== null &&
    !Array.isArray(request.proposed)
      ? request.proposed
      : {}
  return `Refund request. Reason: ${refundReasonLabel(proposed.reason)}`
}

export function ChangeRequestCallout({
  request,
  note,
  seen,
  sameOrder,
  needsLook = false,
  refundStaysOpen = false,
  elsewhere,
  wroteSince,
  nextHref,
  form = null,
  children,
  actions,
}: {
  request: ChangeRequest
  note: Submission | null
  seen: SeenOnScreen
  sameOrder: ChangeRequestKind[]
  needsLook?: boolean
  refundStaysOpen?: boolean
  elsewhere: number
  wroteSince: number
  nextHref: string | null
  form?: ReactNode
  children?: ReactNode
  actions?: ReactNode
}) {
  const kind = issueKind(request.kind)
  const changes = form
    ? []
    : requestChanges(
        request.proposed,
        note && {
          firstDayOff: dateOnlyFromUtcDate(note.firstDayOff),
          lastDayOff: dateOnlyFromUtcDate(note.lastDayOff),
        }
      )
  const alreadyRefunded =
    kind === 'refund' &&
    Boolean(note?.paymentAmount) &&
    refundState(note?.stripeRefundId ?? null) === 'refunded'
  const refundPending =
    Boolean(note?.paymentAmount) && refundState(note?.stripeRefundId ?? null) === 'reserved'
  const canRefund =
    alreadyRefunded ||
    (refundPending && (kind === 'refund' || !sameOrder.includes('REFUND'))) ||
    ((kind === 'refund' ||
      (!sameOrder.includes('REFUND') &&
        (note?.status === SubmissionStatus.MAYBE || note?.status === SubmissionStatus.APPROVED))) &&
      isRefundable(note))

  return (
    <article
      aria-label={ISSUE_TITLES[kind]}
      className="rounded-lg border-l-4 border-l-blue-600 bg-white p-4 shadow-sm"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{ISSUE_TITLES[kind]}</span>
        {request.status === 'NEEDS_INFO' && (
          <span className="rounded bg-gray-100 px-2 py-0.5">
            Asked the patient for more information
          </span>
        )}
        <span className="text-muted-foreground">
          {formatInstantET(instantOf(request.createdAt))}
        </span>
      </div>
      <p className="font-medium">{headline(request)}</p>
      {kind === 'handOff' && (
        <p className="text-muted-foreground mb-2 text-sm">{handOffLabel(request.reason)}</p>
      )}
      {children}
      {kind === 'refund' && !canRefund && (
        <p className="text-muted-foreground mb-2 text-xs">
          No refundable payment is linked to this request, so it cannot be refunded from here.
          {note ? ' Refund from the order page if needed.' : ' Choose the order first.'}
        </p>
      )}
      {changes.length > 0 && (
        <table className="mb-3 w-full text-sm">
          <thead>
            <tr className="text-muted-foreground text-left text-xs">
              <th className="pr-3 font-normal">Field</th>
              <th className="pr-3 font-normal">Now</th>
              <th className="font-normal">Requested</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => (
              <tr key={change.label}>
                <td className="pr-3">{change.label}</td>
                <td className="pr-3 text-gray-500 line-through">{change.before}</td>
                <td className="font-medium">{change.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {form}
      {kind === 'refund' && wroteSince > 0 && (
        <p
          role="alert"
          className="my-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm font-medium"
        >
          {wroteSinceText(wroteSince)}
        </p>
      )}
      <div className="mt-3">
        {actions ?? (
          <SupportIssueButtons
            requestId={request.id}
            kind={kind}
            orderStatus={note?.status ?? null}
            seen={seen}
            sameOrder={sameOrder}
            needsLook={needsLook}
            refundStaysOpen={refundStaysOpen}
            refundPending={refundPending}
            elsewhere={elsewhere}
            wroteSince={kind === 'refund' ? wroteSince : 0}
            canRefund={canRefund}
            alreadyRefunded={alreadyRefunded}
            refundReason={refundReasonFor(request)}
            refundRecorded={note !== null && refundState(note.stripeRefundId) === 'refunded'}
            orderGuessed={guessedOrder(request.proposed)}
            canAskForInfo={request.status === 'PENDING'}
            askText={askForInfo(request.kind, request.proposed)}
            declineText={defaultDeclineText(request.kind)}
            nextHref={nextHref}
          />
        )}
      </div>
    </article>
  )
}
