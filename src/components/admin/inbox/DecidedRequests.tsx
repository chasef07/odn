import { isUndecided } from '@/db/support-case-lifecycle'
import type { ChangeRequest } from '@/db/types'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'

export function DecidedRequests({ requests }: { requests: ChangeRequest[] }) {
  const decided = requests.filter((request) => !isUndecided(request.status))
  if (decided.length === 0) return null
  return (
    <section className="rounded-xl border bg-white p-3 text-xs">
      <p className="mb-1 font-medium">Decided</p>
      {decided.map((request) => (
        <p key={request.id} className="first-letter:uppercase">
          {REQUEST_KIND_LABELS[request.kind]}:{' '}
          {request.status === 'APPROVED' ? 'approved' : 'declined'}
          {request.decidedBy && ` by ${request.decidedBy}`}
        </p>
      ))}
    </section>
  )
}
