import Link from 'next/link'
import type { ReactNode } from 'react'
import type { InlineNoteEdits } from '@/app/admin/changes/actions'
import { MaybeReasonNote, type MaybeReview } from '@/components/admin/inbox/MaybeReasonNote'
import { SupportIssueButtons } from '@/components/admin/SupportIssueButtons'
import { refundState, type RefundState } from '@/db/submission-lifecycle'
import { SubmissionStatus, type ChangeRequest, type Submission } from '@/db/types'
import {
  dateOnlyFromUtcDate,
  formatDateOnlyRange,
  formatInstantET,
  instantOf,
  parseDateOnly,
  todayET,
} from '@/lib/dates'
import {
  askForInfo,
  defaultDeclineText,
  formatDollars,
  isNoteIssue,
  issueKind,
  type IssueKind,
} from '@/lib/email-agent/decisions'
import { guessedOrder, handOffLabel, requestChanges } from '@/lib/email-agent/inbox'
import { refundReasonLabel } from '@/lib/email-agent/labels'

export type IssueOrder = Pick<
  Submission,
  | 'id'
  | 'patientFirstName'
  | 'patientLastName'
  | 'status'
  | 'firstDayOff'
  | 'lastDayOff'
  | 'paymentAmount'
  | 'stripeRefundId'
> &
  MaybeReview &
  Partial<
    Pick<
      Submission,
      | 'approvalDiagnosis'
      | 'approvalWithRestrictions'
      | 'symptoms'
      | 'otherSymptomText'
      | 'additionalInformation'
      | 'notePurpose'
      | 'otherNotePurpose'
      | 'absenceReason'
      | 'otherAbsenceReason'
    >
  >

const REFUND_NOTES: Record<RefundState, string> = {
  none: '',
  reserved: ' · refund started, outcome unknown',
  refunded: ' · already refunded',
}

const ISSUE_TITLES: Record<IssueKind, string> = {
  refund: 'Refund request',
  dates: 'Date change request',
  note: 'Note change request',
  question: 'Question for the doctor',
  handOff: 'Needs a look',
}

export function refundLabel(order: IssueOrder | null, kind: IssueKind): string | null {
  if (!order || order.stripeRefundId !== null || !order.paymentAmount) return null
  const verb = kind === 'refund' ? 'Approve & refund' : 'Refund'
  return `${verb} ${formatDollars(order.paymentAmount)}`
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

function buildInitialNoteEdits(
  request: ChangeRequest,
  note: IssueOrder | null
): InlineNoteEdits | null {
  if (!note || !isNoteIssue(request.kind)) return null
  const proposed =
    typeof request.proposed === 'object' &&
    request.proposed !== null &&
    !Array.isArray(request.proposed)
      ? (request.proposed as Record<string, unknown>)
      : {}
  const proposedFirst =
    typeof proposed.firstDay === 'string' ? parseDateOnly(proposed.firstDay) : null
  const proposedLast = typeof proposed.lastDay === 'string' ? parseDateOnly(proposed.lastDay) : null
  const proposedDiagnosis =
    typeof proposed.diagnosis === 'string' && proposed.diagnosis.trim().length > 0
      ? proposed.diagnosis.trim()
      : null

  return {
    firstDayOff: proposedFirst ?? dateOnlyFromUtcDate(note.firstDayOff),
    lastDayOff: proposedLast ?? dateOnlyFromUtcDate(note.lastDayOff),
    evaluationDate: todayET(),
    diagnosis: proposedDiagnosis ?? note.approvalDiagnosis ?? '',
    withRestrictions: Boolean(note.approvalWithRestrictions),
    symptoms: Array.isArray(note.symptoms)
      ? note.symptoms.filter((item): item is string => typeof item === 'string')
      : [],
    otherSymptomText: note.otherSymptomText ?? '',
    additionalInformation: note.additionalInformation ?? '',
    patientFirstName: note.patientFirstName,
    patientLastName: note.patientLastName,
    notePurpose: note.notePurpose ?? 'work',
    otherNotePurpose: note.otherNotePurpose ?? '',
    absenceReason: note.absenceReason ?? 'Feeling sick',
    otherAbsenceReason: note.otherAbsenceReason ?? '',
  }
}

export function ChangeRequestCallout({
  request,
  note,
  patientMessage = null,
  nextHref = null,
  actions,
}: {
  request: ChangeRequest
  note: IssueOrder | null
  patientMessage?: string | null
  nextHref?: string | null
  actions?: ReactNode
}) {
  const kind = issueKind(request.kind)
  const changes = requestChanges(
    request.proposed,
    note && {
      firstDayOff: dateOnlyFromUtcDate(note.firstDayOff),
      lastDayOff: dateOnlyFromUtcDate(note.lastDayOff),
    }
  )
  const refund =
    kind === 'refund' || note?.status === SubmissionStatus.MAYBE ? refundLabel(note, kind) : null
  const initialNoteEdits = buildInitialNoteEdits(request, note)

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
      {note && <MaybeReasonNote order={note} />}
      {patientMessage && (
        <section aria-label="Patient's message" className="my-3">
          <p className="text-muted-foreground mb-1 text-xs">Patient&apos;s latest message</p>
          <p className="border-l-2 pl-3 text-sm whitespace-pre-wrap">{patientMessage}</p>
        </section>
      )}
      {note && (
        <section aria-label="Order" className="my-3 text-sm">
          <p className="text-muted-foreground mb-1 text-xs">Order</p>
          <p>
            {note.patientFirstName} {note.patientLastName} · #{note.id.slice(0, 8).toUpperCase()} ·{' '}
            {note.status} ·{' '}
            {formatDateOnlyRange(
              dateOnlyFromUtcDate(note.firstDayOff),
              dateOnlyFromUtcDate(note.lastDayOff)
            )}
            {note.paymentAmount ? ` · paid ${formatDollars(note.paymentAmount)}` : ''}
            {REFUND_NOTES[refundState(note.stripeRefundId)]}
          </p>
        </section>
      )}
      {kind === 'refund' && !refund && (
        <p className="text-muted-foreground mb-2 text-xs">
          No refundable payment is linked to this request, so it cannot be refunded from here.
          Refund from the order page if needed.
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
      {request.submissionId && (
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          <Link href={`/admin/search/${request.submissionId}`} className="underline">
            Patient chart
          </Link>
        </div>
      )}
      {actions ?? (
        <SupportIssueButtons
          key={request.id}
          requestId={request.id}
          kind={kind}
          orderStatus={note?.status ?? null}
          initialNoteEdits={initialNoteEdits}
          refundLabel={refund}
          orderGuessed={guessedOrder(request.proposed)}
          canAskForInfo={request.status === 'PENDING'}
          askText={askForInfo(request.kind, request.proposed)}
          declineText={defaultDeclineText(request.kind)}
          nextHref={nextHref}
        />
      )}
    </article>
  )
}
