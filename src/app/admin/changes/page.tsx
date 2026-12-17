import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { PatientSnapshotCard } from '@/components/admin/PatientSnapshotCard'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { loadPatientSnapshot, type PatientSnapshot } from '@/db/patient-snapshot'
import { findSupportCase, listChangeRequests, listDecidedChangeRequests } from '@/db/support-cases'
import { notesFor } from '@/components/admin/inbox/notes'
import type { ChangeRequest, Submission } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'

export const dynamic = 'force-dynamic'

const ACTIVITY_LIMIT = 50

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
  const undecided = [...pending, ...needsInfo]
  const decisions = undecided.filter((request) => request.kind !== 'REVIEW')
  const handOffs = undecided.filter((request) => request.kind === 'REVIEW')
  const [snapshots, notes] =
    tab === 'decisions'
      ? await Promise.all([snapshotsByCase(decisions), notesFor(decisions)])
      : [new Map(), new Map()]

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Changes for Review</h1>
      <p className="text-muted-foreground mb-4 text-sm">
        Changes only you can decide. Approve, Decline and Needs info record your decision; nothing
        is reissued or refunded yet.
      </p>
      <nav aria-label="Changes tabs" className="mb-4 flex gap-1 border-b">
        <TabLink href="/admin/changes" current={tab === 'decisions'}>
          Decisions ({decisions.length})
        </TabLink>
        <TabLink href="/admin/changes?tab=activity" current={tab === 'activity'}>
          Activity
        </TabLink>
      </nav>
      {tab === 'decisions' ? (
        <Decisions requests={decisions} snapshots={snapshots} notes={notes} />
      ) : (
        <Activity handOffs={handOffs} decided={decided} />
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

function Decisions({
  requests,
  snapshots,
  notes,
}: {
  requests: ChangeRequest[]
  snapshots: Map<string, PatientSnapshot>
  notes: Map<string, Submission>
}) {
  if (requests.length === 0) {
    return <p className="text-muted-foreground text-sm">Nothing to decide.</p>
  }
  return (
    <ul className="flex flex-col gap-4">
      {requests.map((request) => {
        const snapshot = snapshots.get(request.caseId)
        return (
          <li key={request.id} className="flex flex-col gap-2">
            <ChangeRequestCallout
              request={request}
              note={notes.get(request.submissionId ?? '') ?? null}
              showCaseLink
            />
            {snapshot && (
              <details>
                <summary className="cursor-pointer text-xs">Patient state</summary>
                <PatientSnapshotCard snapshot={snapshot} />
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Activity({ handOffs, decided }: { handOffs: ChangeRequest[]; decided: ChangeRequest[] }) {
  return (
    <div className="flex flex-col gap-6 text-sm">
      <section>
        <h2 className="mb-2 font-semibold">Handed off for a look ({handOffs.length})</h2>
        <p className="text-muted-foreground mb-2 text-xs">
          Not a change to decide; open the case from the Inbox to answer the patient.
        </p>
        <ActivityList requests={handOffs} />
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
          <span className="font-medium">{request.kind}</span>
          <span>{request.status}</span>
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

async function snapshotsByCase(requests: ChangeRequest[]): Promise<Map<string, PatientSnapshot>> {
  const caseIds = [...new Set(requests.map((request) => request.caseId))]
  const cases = await Promise.all(caseIds.map((caseId) => findSupportCase(caseId)))
  const emails = [...new Set(cases.flatMap((found) => (found ? [found.patientEmail] : [])))]
  const snapshots = new Map(
    await Promise.all(
      emails.map(async (email) => [email, await loadPatientSnapshot(email)] as const)
    )
  )
  return new Map(
    cases.flatMap((found) => {
      const snapshot = found && snapshots.get(found.patientEmail)
      return snapshot ? [[found.id, snapshot] as const] : []
    })
  )
}
