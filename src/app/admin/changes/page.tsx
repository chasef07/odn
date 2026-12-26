import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { flagText } from '@/components/admin/inbox/agent-flags'
import { FLAG_LABELS } from '@/components/admin/inbox/flag-labels'
import { Button } from '@/components/ui/button'
import { listFlaggedCases, type FlaggedCase } from '@/db/agent-reply-flags'
import { listChangeRequests, listDecidedChangeRequests } from '@/db/support-cases'
import {
  isEmergency,
  listCaseIssues,
  notesFor,
  writersFor,
  type CaseIssues,
  type IssueWriter,
} from '@/components/admin/inbox/notes'
import { listActiveCases, type InboxCase } from '@/db/support-inbox'
import type { ChangeRequest, Submission } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { isDoctorDecision } from '@/lib/email-agent/decisions'
import { guessedOrder, handOffLabel, holdsUnsentDecision } from '@/lib/email-agent/inbox'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const ACTIVITY_LIMIT = 50

const TABS = ['decisions', 'activity', 'flagged'] as const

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
  const asked = (await searchParams).tab
  const tab = TABS.find((name) => name === asked) ?? 'decisions'
  const [cases, needsInfo, decided, active] = await Promise.all([
    listCaseIssues(),
    listChangeRequests('NEEDS_INFO'),
    listDecidedChangeRequests(ACTIVITY_LIMIT),
    listActiveCases(),
  ])
  const waiting = needsInfo.filter((request) => isDoctorDecision(request.kind))
  const [notes, writers] =
    tab === 'decisions'
      ? await Promise.all([notesFor(cases.flatMap((found) => found.requests)), writersFor(cases)])
      : [new Map<string, Submission>(), new Map<string, IssueWriter>()]
  const flagged = tab === 'flagged' ? await listFlaggedCases() : []

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-blue-600 sm:text-3xl">Customer support issues</h1>
          <p className="text-muted-foreground mt-1">
            {cases.length} {cases.length === 1 ? 'case' : 'cases'} waiting on the doctor
          </p>
        </div>
        {cases.length > 0 && (
          <Link href="/admin/changes/review">
            <Button>Review one at a time</Button>
          </Link>
        )}
      </div>
      <nav aria-label="Customer support issues tabs" className="mb-4 flex gap-1 border-b">
        <TabLink href="/admin/changes" current={tab === 'decisions'}>
          To decide ({cases.length})
        </TabLink>
        <TabLink href="/admin/changes?tab=activity" current={tab === 'activity'}>
          Activity
        </TabLink>
        <TabLink href="/admin/changes?tab=flagged" current={tab === 'flagged'}>
          Flagged
        </TabLink>
      </nav>
      <UnsentReplies cases={active.filter(holdsUnsentDecision)} />
      {tab === 'decisions' ? (
        <IssueTable cases={cases} notes={notes} writers={writers} />
      ) : tab === 'activity' ? (
        <Activity
          waiting={waiting}
          decided={decided.filter((request) => isDoctorDecision(request.kind))}
        />
      ) : (
        <Flagged flags={flagged} />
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

function IssueTable({
  cases,
  notes,
  writers,
}: {
  cases: CaseIssues[]
  notes: Map<string, Submission>
  writers: Map<string, IssueWriter>
}) {
  if (cases.length === 0) {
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
          {cases.map(({ caseId, requests }) => {
            const writer = writers.get(caseId)
            const emergency = requests.some(isEmergency)
            return (
              <tr key={caseId} className={emergency ? 'bg-red-50' : 'hover:bg-blue-50'}>
                <td className="max-w-md px-4 py-4 text-sm">
                  {emergency && (
                    <span
                      data-emergency
                      className="mb-1 inline-block rounded bg-red-600 px-2 py-0.5 text-xs font-semibold text-white"
                    >
                      Emergency
                    </span>
                  )}
                  {requests.map((request) => (
                    <p key={request.id} className="font-medium first-letter:uppercase">
                      {request.kind === 'REVIEW'
                        ? `Needs a look: ${handOffLabel(request.reason)}`
                        : REQUEST_KIND_LABELS[request.kind]}
                    </p>
                  ))}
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
                  {orderNames(requests, notes).map((name) => (
                    <p key={name}>{name}</p>
                  ))}
                  {writer?.patientEmail && (
                    <p className="text-muted-foreground text-xs">{writer.patientEmail}</p>
                  )}
                </td>
                <td className="px-4 py-4 text-sm whitespace-nowrap text-blue-600">
                  {formatInstantET(instantOf(waitingFrom(requests)))}
                </td>
                <td className="px-4 py-4 text-right">
                  <Link href={`/admin/changes/review?id=${requests[0].id}`}>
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

function waitingFrom(requests: ChangeRequest[]): Date {
  return requests.reduce(
    (oldest, { createdAt }) => (createdAt < oldest ? createdAt : oldest),
    requests[0].createdAt
  )
}

function orderNames(requests: ChangeRequest[], notes: Map<string, Submission>): string[] {
  const names = requests.map((request) => {
    const order = notes.get(request.submissionId ?? '')
    if (!order) return 'No order linked'
    const guess = guessedOrder(request.proposed) ? ' (best-guess order)' : ''
    return `${order.patientFirstName} ${order.patientLastName}${guess}`
  })
  return [...new Set(names)]
}

function UnsentReplies({ cases }: { cases: InboxCase[] }) {
  if (cases.length === 0) return null
  return (
    <section
      role="alert"
      aria-label="Emails not sent"
      className="mb-4 rounded-md border-2 border-red-300 bg-red-50 p-3 text-sm"
    >
      <p className="font-medium text-red-900">
        Your decision is saved, but the email to the patient was not sent
      </p>
      <ul className="mt-1 list-disc pl-5">
        {cases.map((found) => (
          <li key={found.id}>
            <Link href={`/admin/cases/${found.id}`} className="break-all underline">
              {found.patientEmail}
            </Link>
          </li>
        ))}
      </ul>
    </section>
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

function Flagged({ flags }: { flags: FlaggedCase[] }) {
  return (
    <section className="text-sm">
      <p className="text-muted-foreground mb-2 text-xs">
        Where the team said the agent got it wrong, newest first. Use the flag link on a case or an
        agent reply to add one.
      </p>
      {flags.length === 0 ? (
        <p className="text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-white">
          {flags.map((flag) => (
            <li key={flag.id} data-flag className="flex flex-col gap-1 p-3">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{FLAG_LABELS[flag.reason]}</span>
                <Link href={`/admin/cases/${flag.caseId}`} className="underline">
                  Open case
                </Link>
              </p>
              <p className="text-muted-foreground text-xs wrap-break-word">
                {flag.patientEmail} · flagged by {flag.flaggedBy},{' '}
                {formatInstantET(instantOf(flag.createdAt))}
              </p>
              {flag.replyBody && (
                <p className="text-muted-foreground line-clamp-2">Agent: {flag.replyBody}</p>
              )}
              {flagText(flag) && <p className="whitespace-pre-wrap">{flagText(flag)}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
