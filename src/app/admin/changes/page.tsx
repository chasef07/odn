import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { listCaseMessages, listChangeRequests, listDecidedChangeRequests } from '@/db/support-cases'
import { notesFor } from '@/components/admin/inbox/notes'
import type { ChangeRequest, Submission } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const ACTIVITY_LIMIT = 50

const STATUS_WORDS: Record<ChangeRequest['status'], string> = {
  PENDING: 'waiting',
  NEEDS_INFO: 'asked the patient',
  APPROVED: 'approved',
  DECLINED: 'declined',
}

type Tab = 'decisions' | 'activity'

export default async function ChangesForReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const admin = await requireAdminSession()
  const tab: Tab = (await searchParams).tab === 'activity' ? 'activity' : 'decisions'
  const [pending, needsInfo, decided] = await Promise.all([
    listChangeRequests('PENDING'),
    listChangeRequests('NEEDS_INFO'),
    listDecidedChangeRequests(ACTIVITY_LIMIT),
  ])
  const decisions = pending.filter((request) => request.kind !== 'REVIEW')
  const waiting = needsInfo.filter((request) => request.kind !== 'REVIEW')
  const [notes, messages] =
    tab === 'decisions'
      ? await Promise.all([notesFor(decisions), patientMessages(decisions)])
      : [new Map<string, Submission>(), new Map<string, string>()]

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Customer support issues</h1>
      <p className="text-muted-foreground mb-4 text-sm">
        Patient requests only the doctor can decide. Each button does what it says and emails the
        patient at once. When you ask the patient for more information, their answer comes back
        here.
      </p>
      <nav aria-label="Changes tabs" className="mb-4 flex gap-1 border-b">
        <TabLink href="/admin/changes" current={tab === 'decisions'}>
          To decide ({decisions.length})
        </TabLink>
        <TabLink href="/admin/changes?tab=activity" current={tab === 'activity'}>
          Activity
        </TabLink>
      </nav>
      {tab === 'decisions' ? (
        <Decisions requests={decisions} notes={notes} messages={messages} />
      ) : (
        <Activity waiting={waiting} decided={decided} />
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

async function patientMessages(requests: ChangeRequest[]): Promise<Map<string, string>> {
  const caseIds = [...new Set(requests.map((request) => request.caseId))]
  const found = await Promise.all(
    caseIds.map(async (caseId) => {
      const last = (await listCaseMessages(caseId)).findLast(
        (message) => message.direction === 'INBOUND'
      )
      return last ? [[caseId, last.body] as const] : []
    })
  )
  return new Map(found.flat())
}

function Decisions({
  requests,
  notes,
  messages,
}: {
  requests: ChangeRequest[]
  notes: Map<string, Submission>
  messages: Map<string, string>
}) {
  if (requests.length === 0) {
    return <p className="text-muted-foreground text-sm">Nothing to decide.</p>
  }
  return (
    <ul className="flex flex-col gap-4">
      {requests.map((request) => (
        <li key={request.id}>
          <ChangeRequestCallout
            request={request}
            note={notes.get(request.submissionId ?? '') ?? null}
            patientMessage={messages.get(request.caseId) ?? null}
            showCaseLink
          />
        </li>
      ))}
    </ul>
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
          <Link href={`/admin/cases/${request.caseId}`} className="underline">
            Case
          </Link>
        </li>
      ))}
    </ul>
  )
}
