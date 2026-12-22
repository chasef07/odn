import type { ReactNode } from 'react'
import type { InlineNoteEdits } from '@/app/admin/changes/actions'
import { AgentDetails } from '@/components/admin/inbox/AgentDetails'
import { MaybeReasonNote, type MaybeReview } from '@/components/admin/inbox/MaybeReasonNote'
import { OrderLine, type OrderSummary } from '@/components/admin/inbox/OrderLine'
import { SupportIssueButtons } from '@/components/admin/SupportIssueButtons'
import {
  SubmissionStatus,
  type ChangeRequest,
  type Submission,
  type SupportCaseMessage,
} from '@/db/types'
import {
  dateOnlyFromUtcDate,
  formatInstantET,
  instantOf,
  parseDateOnly,
  todayET,
} from '@/lib/dates'
import {
  askForInfo,
  defaultDeclineText,
  isNoteIssue,
  issueKind,
  type IssueKind,
} from '@/lib/email-agent/decisions'
import { guessedOrder, handOffLabel, requestChanges, storedOutcome } from '@/lib/email-agent/inbox'
import { refundReasonLabel } from '@/lib/email-agent/labels'

export type IssueOrder = OrderSummary &
  Pick<Submission, 'paymentAmount'> &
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

const ISSUE_TITLES: Record<IssueKind, string> = {
  refund: 'Refund request',
  dates: 'Date change request',
  note: 'Note change request',
  question: 'Question for the doctor',
  handOff: 'Needs a look',
}

function isRefundable(order: IssueOrder | null): boolean {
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
  message = null,
  nextHref = null,
  identifyOrder = false,
  actions,
}: {
  request: ChangeRequest
  note: IssueOrder | null
  message?: SupportCaseMessage | null
  nextHref?: string | null
  identifyOrder?: boolean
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
  const canRefund =
    (kind === 'refund' || note?.status === SubmissionStatus.MAYBE) && isRefundable(note)
  const initialNoteEdits = actions ? null : buildInitialNoteEdits(request, note)
  const outcome = storedOutcome(message?.outcome ?? null)
  const subject = message?.subject.trim() ?? ''
  const newSubject = subject !== '' && !/^re:/i.test(subject)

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
        {!message && (
          <span className="text-muted-foreground">
            {formatInstantET(instantOf(request.createdAt))}
          </span>
        )}
      </div>
      {note && <OrderLine order={note} identify={identifyOrder} />}
      <p className="mt-2 font-medium">{headline(request)}</p>
      {kind === 'handOff' && (
        <p className="text-muted-foreground mb-2 text-sm">{handOffLabel(request.reason)}</p>
      )}
      {note && <MaybeReasonNote order={note} />}
      {message && (
        <section aria-label="Patient's message" className="my-3">
          <p className="text-muted-foreground mb-1 text-xs">
            Patient&apos;s latest message · {formatInstantET(instantOf(message.sentAt))}
            {newSubject && ` · Subject: ${subject}`}
          </p>
          <p className="border-l-2 pl-3 text-sm whitespace-pre-wrap">{message.body}</p>
          {outcome && <AgentDetails outcome={outcome} />}
        </section>
      )}
      {kind === 'refund' && !canRefund && (
        <p className="text-muted-foreground mb-2 text-xs">
          No refundable payment is linked to this request, so it cannot be refunded from here.
          Refund from the order page if needed.
        </p>
      )}
      {changes.length > 0 && !initialNoteEdits && (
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
      {actions ?? (
        <SupportIssueButtons
          key={request.id}
          requestId={request.id}
          kind={kind}
          orderStatus={note?.status ?? null}
          initialNoteEdits={initialNoteEdits}
          changes={changes}
          canRefund={canRefund}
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
