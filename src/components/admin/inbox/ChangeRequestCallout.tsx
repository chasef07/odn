import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChangeRequestButtons } from '@/components/admin/ChangeRequestButtons'
import type { ChangeRequest, Submission } from '@/db/types'
import { dateOnlyFromUtcDate, formatInstantET, instantOf } from '@/lib/dates'
import { handOffLabel, requestChanges } from '@/lib/email-agent/inbox'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'
import { draftsOnDecision } from '@/lib/email-agent/decisions'
import { RawDetails } from './AgentDetails'

export function ChangeRequestCallout({
  request,
  note,
  showCaseLink = false,
  actions,
}: {
  request: ChangeRequest
  note: Pick<Submission, 'firstDayOff' | 'lastDayOff'> | null
  showCaseLink?: boolean
  actions?: ReactNode
}) {
  const handOff = request.kind === 'REVIEW'
  const changes = requestChanges(
    request.proposed,
    note && {
      firstDayOff: dateOnlyFromUtcDate(note.firstDayOff),
      lastDayOff: dateOnlyFromUtcDate(note.lastDayOff),
    }
  )
  return (
    <article
      aria-label={handOff ? 'Needs a look' : `${REQUEST_KIND_LABELS[request.kind]} request`}
      className="rounded-lg border-l-4 border-l-blue-600 bg-white p-4 shadow-sm"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold first-letter:uppercase">
          {handOff ? 'Needs a look' : REQUEST_KIND_LABELS[request.kind]}
        </span>
        {request.status === 'NEEDS_INFO' && (
          <span className="rounded bg-gray-100 px-2 py-0.5">
            Asked the patient for more information
          </span>
        )}
        <span className="text-muted-foreground">
          {formatInstantET(instantOf(request.createdAt))}
        </span>
      </div>
      <p className="font-medium">{request.summary}</p>
      {handOff && (
        <p className="text-muted-foreground mb-2 text-sm">{handOffLabel(request.reason)}</p>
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
      {!handOff && request.status === 'PENDING' && (
        <p className="text-muted-foreground mb-3 text-xs">{decisionHelp(request.kind)}</p>
      )}
      <RawDetails value={{ reason: request.reason, proposed: request.proposed }} />
      <div className="mb-3 flex flex-wrap gap-4 text-sm">
        {request.submissionId && (
          <Link href={`/admin/search/${request.submissionId}`} className="underline">
            Intake form
          </Link>
        )}
        {showCaseLink && (
          <Link href={`/admin/cases/${request.caseId}`} className="underline">
            Case
          </Link>
        )}
      </div>
      {actions ?? (
        <ChangeRequestButtons
          requestId={request.id}
          canAskForInfo={request.status === 'PENDING'}
          handOff={handOff}
        />
      )}
    </article>
  )
}

function decisionHelp(kind: ChangeRequest['kind']): string {
  const approve = draftsOnDecision(kind, 'approve')
  const decline = draftsOnDecision(kind, 'decline')
  const drafted =
    approve && decline
      ? 'Approve or Decline drafts the reply to the patient for you to send.'
      : approve
        ? 'Approve drafts the reply to the patient for you to send; after Decline, reply to the patient yourself.'
        : decline
          ? 'Decline drafts the reply to the patient for you to send; after Approve, reply to the patient yourself.'
          : 'No reply is drafted for this decision: reply to the patient yourself.'
  return `${drafted} Make the change itself on the order. Needs info drafts your question to the patient.`
}
