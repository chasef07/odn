import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChangeRequestButtons } from '@/components/admin/ChangeRequestButtons'
import type { ChangeRequest, Submission } from '@/db/types'
import { dateOnlyFromUtcDate, formatInstantET, instantOf } from '@/lib/dates'
import { handOffLabel, requestChanges } from '@/lib/email-agent/inbox'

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
      aria-label={`${request.kind} request`}
      className="rounded-lg border-l-4 border-l-blue-600 bg-white p-4 shadow-sm"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="bg-primary/10 text-primary rounded px-2 py-0.5 font-medium">
          {request.kind}
        </span>
        {request.status === 'NEEDS_INFO' && (
          <span className="rounded bg-gray-100 px-2 py-0.5">Waiting for more info</span>
        )}
        <span className="text-muted-foreground">
          {formatInstantET(instantOf(request.createdAt))}
        </span>
      </div>
      <p className="font-medium">Requested: {request.summary}</p>
      <p className="text-muted-foreground mb-2 text-sm">
        Reason: {handOff ? handOffLabel(request.reason) : request.reason}
      </p>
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
      <details className="mb-3 text-xs">
        <summary className="cursor-pointer">Details</summary>
        {handOff && <p className="mt-1 font-mono">{request.reason}</p>}
        <pre className="mt-1 overflow-x-auto rounded bg-gray-50 p-2">
          {JSON.stringify(request.proposed, null, 2)}
        </pre>
      </details>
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
        <ChangeRequestButtons requestId={request.id} canAskForInfo={request.status === 'PENDING'} />
      )}
    </article>
  )
}
