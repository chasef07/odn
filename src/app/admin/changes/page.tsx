import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { Button } from '@/components/ui/button'
import { listChangeRequests, listDecidedChangeRequests } from '@/db/support-cases'
import {
  listSupportIssues,
  notesFor,
  writersFor,
  type IssueWriter,
} from '@/components/admin/inbox/notes'
import type { ChangeRequest, Submission } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { isDoctorDecision } from '@/lib/email-agent/decisions'
import { handOffLabel } from '@/lib/email-agent/inbox'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const ACTIVITY_LIMIT = 50

type Tab = 'decisions' | 'activity'

const STATUS_WORDS: Record<ChangeRequest['status'], string> = {
  PENDING: 'waiting',
  NEEDS_INFO: 'asked the patient',
  APPROVED: 'approved',
  DECLINED: 'declined',
}

export default async function CustomerSupportIssuesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const admin = await requireAdminSession()
  const tab: Tab = (await searchParams).tab === 'activity' ? 'activity' : 'decisions'
  const [issues, needsInfo, decided] = await Promise.all([
    listSupportIssues(),
    listChangeRequests('NEEDS_INFO'),
    listDecidedChangeRequests(ACTIVITY_LIMIT),
  ])
  const waiting = needsInfo.filter((request) => isDoctorDecision(request.kind))
  const [notes, writers] =
    tab === 'decisions'
      ? await Promise.all([notesFor(issues), writersFor(issues)])
      : [new Map<string, Submission>(), new Map<string, IssueWriter>()]

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-blue-600 sm:text-3xl">Customer support issues</h1>
          <p className="text-muted-foreground mt-1">
            {issues.length} {issues.length === 1 ? 'issue' : 'issues'} waiting on the doctor
          </p>
        </div>
        {issues.length > 0 && (
          <Link href="/admin/changes/review">
            <Button>Review one at a time</Button>
          </Link>
        )}
      </div>
      <nav aria-label="Customer support issues tabs" className="mb-4 flex gap-1 border-b">
        <TabLink href="/admin/changes" current={tab === 'decisions'}>
          To decide ({issues.length})
        </TabLink>
        <TabLink href="/admin/changes?tab=activity" current={tab === 'activity'}>
          Activity
        </TabLink>
      </nav>
      {tab === 'decisions' ? (
        <IssueTable issues={issues} notes={notes} writers={writers} />
      ) : (
        <Activity
          waiting={waiting}
          decided={decided.filter((request) => isDoctorDecision(request.kind))}
        />
      )}
    </AdminPageShell>
  )
}

function TabLink({
  href,
  current,
  children,
}: {
  href: string
  current: boolean
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      aria-current={current ? 'page' : undefined}
      className={`border-b-2 px-3 py-2 text-sm ${
        current ? 'border-primary font-semibold' : 'text-muted-foreground border-transparent'
      }`}
    >
      {children}
    </Link>
  )
}

const HEAD = 'px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase'

function guessedOrder(issue: ChangeRequest): boolean {
  const proposed = issue.proposed
  return (
    typeof proposed === 'object' &&
    proposed !== null &&
    !Array.isArray(proposed) &&
    proposed.orderGuess === true
  )
}

function IssueTable({
  issues,
  notes,
  writers,
}: {
  issues: ChangeRequest[]
  notes: Map<string, Submission>
  writers: Map<string, IssueWriter>
}) {
  if (issues.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white py-16 text-center">
        <h2 className="mb-2 text-2xl font-bold">Nothing to decide</h2>
        <p className="text-muted-foreground">
          Refunds, date changes, questions for the doctor and anything the agent could not finish
          appear here
        </p>
      </div>
    )
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-blue-200 bg-white shadow">
      <table className="min-w-full divide-y divide-gray-200">
        <thead className="bg-blue-50">
          <tr>
            <th className={HEAD}>Request</th>
            <th className={HEAD}>Patient</th>
            <th className={HEAD}>Waiting since</th>
            <th className="px-4 py-3">
              <span className="sr-only">Review</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-200">
          {issues.map((issue) => {
            const order = notes.get(issue.submissionId ?? '')
            const writer = writers.get(issue.id)
            return (
              <tr key={issue.id} className="hover:bg-blue-50">
                <td className="max-w-md px-4 py-4 text-sm">
                  <p className="font-medium first-letter:uppercase">
                    {issue.kind === 'REVIEW'
                      ? `Needs a look: ${handOffLabel(issue.reason)}`
                      : REQUEST_KIND_LABELS[issue.kind]}
                  </p>
                  {writer?.preview && (
                    <p data-preview className="text-muted-foreground mt-1 text-xs">
                      {writer.preview}
                    </p>
                  )}
                  {writer !== undefined && writer.followUps > 0 && (
                    <p data-follow-ups className="mt-1 text-xs font-medium text-amber-700">
                      Patient wrote {writer.followUps} more{' '}
                      {writer.followUps === 1 ? 'time' : 'times'} since
                    </p>
                  )}
                </td>
                <td className="px-4 py-4 text-sm">
                  <p>
                    {order
                      ? `${order.patientFirstName} ${order.patientLastName}${guessedOrder(issue) ? ' (best-guess order)' : ''}`
                      : 'No order linked'}
                  </p>
                  {writer?.patientEmail && (
                    <p className="text-muted-foreground text-xs">{writer.patientEmail}</p>
                  )}
                </td>
                <td className="px-4 py-4 text-sm whitespace-nowrap text-blue-600">
                  {formatInstantET(instantOf(issue.createdAt))}
                </td>
                <td className="px-4 py-4 text-right">
                  <Link href={`/admin/changes/review?id=${issue.id}`}>
                    <Button size="sm">Review</Button>
                  </Link>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Activity({ waiting, decided }: { waiting: ChangeRequest[]; decided: ChangeRequest[] }) {
  return (
    <div className="flex flex-col gap-6 text-sm">
      <section>
        <h2 className="mb-2 font-semibold">
          Waiting on the patient&apos;s answer ({waiting.length})
        </h2>
        <p className="text-muted-foreground mb-2 text-xs">
          You asked for more information. Each one comes back to To decide when the patient answers.
        </p>
        <ActivityList requests={waiting} />
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Recently decided</h2>
        <ActivityList requests={decided} />
      </section>
    </div>
  )
}

function ActivityList({ requests }: { requests: ChangeRequest[] }) {
  if (requests.length === 0) return <p className="text-muted-foreground">Nothing here.</p>
  return (
    <ul className="divide-y rounded-lg border bg-white">
      {requests.map((request) => (
        <li key={request.id} className="flex flex-wrap gap-x-2 p-3">
          <span className="font-medium first-letter:uppercase">
            {REQUEST_KIND_LABELS[request.kind]}
          </span>
          <span>{STATUS_WORDS[request.status]}</span>
          <span className="min-w-0 flex-1 truncate">{request.summary}</span>
          <span className="text-muted-foreground">
            {formatInstantET(instantOf(request.decidedAt ?? request.createdAt))}
          </span>
          <Link href={`/admin/changes/review?id=${request.id}`} className="underline">
            View
          </Link>
        </li>
      ))}
    </ul>
  )
}
