import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ChangeRequestButtons } from '@/components/admin/ChangeRequestButtons'
import { PatientSnapshotCard } from '@/components/admin/PatientSnapshotCard'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import { loadPatientSnapshot, type PatientSnapshot } from '@/db/patient-snapshot'
import { findSupportCase, listChangeRequests } from '@/db/support-cases'
import type { ChangeRequest, KnowledgeGap } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'

export const dynamic = 'force-dynamic'

export default async function ChangesForReviewPage() {
  const admin = await requireAdminSession()
  const [pending, needsInfo, gaps] = await Promise.all([
    listChangeRequests('PENDING'),
    listChangeRequests('NEEDS_INFO'),
    listKnowledgeGaps(),
  ])
  const snapshots = await snapshotsByCase([...pending, ...needsInfo])

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Changes for Review</h1>
      <p className="text-muted-foreground mb-6 text-sm">
        Requests the email agent handed off. Approve, Decline and Needs info only record your
        decision; nothing is reissued or refunded yet.
      </p>
      <RequestList title="Pending" requests={pending} snapshots={snapshots} canAskForInfo />
      <RequestList
        title="Waiting for more info"
        requests={needsInfo}
        snapshots={snapshots}
        canAskForInfo={false}
      />
      <KnowledgeGapList gaps={gaps} />
    </AdminPageShell>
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

function RequestList({
  title,
  requests,
  snapshots,
  canAskForInfo,
}: {
  title: string
  requests: ChangeRequest[]
  snapshots: Map<string, PatientSnapshot>
  canAskForInfo: boolean
}) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-lg font-semibold">
        {title} ({requests.length})
      </h2>
      {requests.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {requests.map((request) => (
            <li key={request.id} className="rounded-lg border bg-white p-4 shadow-sm">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="bg-primary/10 text-primary rounded px-2 py-0.5 font-medium">
                  {request.kind}
                </span>
                <span className="text-muted-foreground">
                  {formatInstantET(instantOf(request.createdAt))}
                </span>
              </div>
              <p className="font-medium">{request.summary}</p>
              <p className="text-muted-foreground mb-2 text-sm">Reason: {request.reason}</p>
              <pre className="mb-3 overflow-x-auto rounded bg-gray-50 p-2 text-xs">
                {JSON.stringify(request.proposed, null, 2)}
              </pre>
              {snapshots.has(request.caseId) && (
                <div className="mb-3">
                  <PatientSnapshotCard snapshot={snapshots.get(request.caseId)!} />
                </div>
              )}
              <div className="mb-3 flex flex-wrap gap-4 text-sm">
                {request.submissionId && (
                  <Link href={`/admin/search/${request.submissionId}`} className="underline">
                    Submission
                  </Link>
                )}
                <Link href={`/admin/cases/${request.caseId}`} className="underline">
                  Case transcript
                </Link>
              </div>
              <ChangeRequestButtons requestId={request.id} canAskForInfo={canAskForInfo} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function KnowledgeGapList({ gaps }: { gaps: KnowledgeGap[] }) {
  return (
    <section className="mb-8">
      <h2 className="mb-1 text-lg font-semibold">Knowledge gaps ({gaps.length})</h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Questions the knowledge base could not answer, so the agent handed them off. Add an answer
        to the knowledge base to let the agent answer them next time.
      </p>
      {gaps.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {gaps.map((gap) => (
            <li key={gap.id} className="rounded-lg border bg-white p-4 shadow-sm">
              <p className="text-muted-foreground mb-1 text-sm">
                {formatInstantET(instantOf(gap.createdAt))}
              </p>
              <p className="mb-2 whitespace-pre-wrap">{gap.question}</p>
              <Link href={`/admin/cases/${gap.caseId}`} className="text-sm underline">
                Case transcript
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
